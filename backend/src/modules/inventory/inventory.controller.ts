// =========================================================================
// PHÂN HỆ QUẢN LÝ KHO VẬT TƯ (INVENTORY MODULE — /api/inventory)
// Prompt 6/10:
//   - Items: /items (GET list/detail, POST create, PUT update [no quantityOnHand], POST deactivate)
//   - Transactions: /transactions (GET history, POST receipt/issue/return/adjustment)
//   - KHÔNG có PUT/PATCH/DELETE cho StockTransaction (sổ cái bất biến).
// =========================================================================

import { Router, Request, Response } from 'express';
import {
  AuditSeverity,
  InventoryItemStatus,
  Prisma,
  Role,
  StockTransactionType,
} from '@prisma/client';
import prisma from '../../database/prisma';
import {
  extractUser,
  requireAuth,
  requirePermissions,
} from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { parsePaginationParams, parsePositiveInt } from '../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { recordStockTransaction } from './inventory.service';
import {
  VALID_INVENTORY_STATUSES,
  VALID_STOCK_TX_TYPES,
  parseStrictPositiveQty,
  validateCreateInventoryItemInput,
  validateUpdateInventoryItemInput,
} from './inventory.validator';

const router = Router();
router.use(extractUser);
router.use(requireAuth);

router.use((req: Request, res: Response, next) => {
  if (req.user?.role === Role.RESIDENT) {
    return res.status(403).json({
      success: false,
      data: null,
      message: 'Cư dân không có quyền truy cập hệ thống kho vật tư nội bộ.',
    });
  }
  return next();
});

function decorateItem(item: any) {
  const onHand = new Prisma.Decimal(item.quantityOnHand || 0);
  const min = new Prisma.Decimal(item.minimumStock || 0);
  return {
    ...item,
    isLowStock: onHand.lte(min),
  };
}

// GET /api/inventory/items
router.get('/items', requirePermissions('inventory.view'), async (req: Request, res: Response) => {
  try {
    const pag = parsePaginationParams(req.query.page, req.query.limit);
    if (!pag.isValid) return res.status(400).json({ success: false, data: null, message: pag.error });

    const where: any = {};
    if (req.query.status) {
      const s = String(req.query.status).trim().toUpperCase();
      if (!VALID_INVENTORY_STATUSES.includes(s as InventoryItemStatus)) {
        return res.status(400).json({ success: false, data: null, message: 'status không hợp lệ.' });
      }
      where.status = s;
    }
    if (typeof req.query.category === 'string' && req.query.category.trim()) {
      where.category = { contains: req.query.category.trim().slice(0, 80), mode: 'insensitive' };
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const term = req.query.search.trim().slice(0, 100);
      where.OR = [
        { sku: { contains: term, mode: 'insensitive' } },
        { name: { contains: term, mode: 'insensitive' } },
        { storageLocation: { contains: term, mode: 'insensitive' } },
      ];
    }

    const lowStockOnly = req.query.lowStockOnly === 'true';
    const rawItems = await prisma.inventoryItem.findMany({
      where,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      include: { preferredVendor: { select: { id: true, vendorCode: true, legalName: true } } },
    });
    const decorated = rawItems.map(decorateItem);
    const filtered = lowStockOnly ? decorated.filter((i) => i.isLowStock && i.status === InventoryItemStatus.ACTIVE) : decorated;
    const total = filtered.length;
    const pageItems = filtered.slice(pag.skip, pag.skip + pag.limit);

    return res.status(200).json({
      success: true,
      data: pageItems,
      pagination: { page: pag.page, limit: pag.limit, total, totalPages: Math.ceil(total / pag.limit) || 1 },
      message: 'Lấy danh mục vật tư thành công.',
    });
  } catch (error: any) {
    console.error('[Inventory Error - GET /items]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// GET /api/inventory/items/:id
router.get('/items/:id', requirePermissions('inventory.view'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const item = await prisma.inventoryItem.findUnique({
      where: { id },
      include: {
        preferredVendor: { select: { id: true, vendorCode: true, legalName: true } },
        transactions: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 50,
          include: {
            vendor: { select: { id: true, vendorCode: true, legalName: true } },
            workOrder: { select: { id: true, workOrderNumber: true, status: true } },
            performedBy: { select: { id: true, fullName: true } },
          },
        },
      },
    });
    if (!item) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy vật tư.' });
    return res.status(200).json({ success: true, data: decorateItem(item), message: 'Lấy chi tiết vật tư thành công.' });
  } catch (error: any) {
    console.error('[Inventory Error - GET /items/:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/inventory/items
router.post('/items', requirePermissions('inventory.manage'), async (req: Request, res: Response) => {
  try {
    const val = validateCreateInventoryItemInput(req.body);
    if (!val.isValid || !val.parsed) return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    const { initialQuantity, ...itemData } = val.parsed;
    const auditCtx = buildAuditContextFromRequest(req);

    const created = await prisma.$transaction(async (tx) => {
      if (itemData.preferredVendorId) {
        const v = await tx.vendor.findUnique({ where: { id: itemData.preferredVendorId }, select: { id: true } });
        if (!v) throw new Error('VENDOR_NOT_FOUND');
      }

      const item = await tx.inventoryItem.create({
        data: {
          ...itemData,
          quantityOnHand: initialQuantity,
          status: InventoryItemStatus.ACTIVE,
          createdById: req.user!.id,
        },
      });

      if (initialQuantity.gt(0)) {
        await tx.stockTransaction.create({
          data: {
            inventoryItemId: item.id,
            transactionType: StockTransactionType.RECEIPT,
            quantity: initialQuantity,
            quantityBefore: new Prisma.Decimal('0.000'),
            quantityAfter: initialQuantity,
            vendorId: itemData.preferredVendorId,
            performedById: req.user!.id,
            reason: 'Nhập tồn kho ban đầu khi tạo vật tư',
          },
        });
      }

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'INVENTORY_ITEM_CREATED',
          entityType: 'InventoryItem',
          entityId: item.id,
          severity: AuditSeverity.INFO,
          afterData: { sku: item.sku, name: item.name, quantityOnHand: item.quantityOnHand.toFixed(3) },
        },
        tx
      );
      return item;
    });

    return res.status(201).json({ success: true, data: decorateItem(created), message: 'Tạo vật tư kho thành công.' });
  } catch (error: any) {
    if (error?.code === 'P2002') return res.status(409).json({ success: false, data: null, message: 'Mã SKU đã tồn tại.' });
    if (error?.message === 'VENDOR_NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy nhà cung cấp.' });
    console.error('[Inventory Error - POST /items]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// PUT /api/inventory/items/:id (tuyệt đối không cho sửa quantityOnHand)
router.put('/items/:id', requirePermissions('inventory.manage'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const val = validateUpdateInventoryItemInput(req.body);
    if (!val.isValid || !val.parsed) return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "InventoryItem" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.inventoryItem.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      const saved = await tx.inventoryItem.update({
        where: { id },
        data: { ...val.parsed, updatedById: req.user!.id },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'INVENTORY_ITEM_UPDATED',
          entityType: 'InventoryItem',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { name: existing.name, minimumStock: existing.minimumStock.toFixed(3) },
          afterData: { name: saved.name, minimumStock: saved.minimumStock.toFixed(3) },
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: decorateItem(updated), message: 'Cập nhật vật tư thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy vật tư.' });
    console.error('[Inventory Error - PUT /items/:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/inventory/items/:id/deactivate
router.post('/items/:id/deactivate', requirePermissions('inventory.manage'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "InventoryItem" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.inventoryItem.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      const saved = await tx.inventoryItem.update({
        where: { id },
        data: { status: InventoryItemStatus.INACTIVE, updatedById: req.user!.id },
      });
      await writeAuditLog(
        { ...auditCtx, action: 'INVENTORY_ITEM_DEACTIVATED', entityType: 'InventoryItem', entityId: id, severity: AuditSeverity.WARNING, beforeData: { status: existing.status }, afterData: { status: saved.status } },
        tx
      );
      return saved;
    });
    return res.status(200).json({ success: true, data: decorateItem(updated), message: 'Vô hiệu hóa vật tư thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy vật tư.' });
    console.error('[Inventory Error - POST /items/:id/deactivate]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// GET /api/inventory/transactions (read-only immutable ledger)
router.get('/transactions', requirePermissions('inventory.view'), async (req: Request, res: Response) => {
  try {
    const pag = parsePaginationParams(req.query.page, req.query.limit);
    if (!pag.isValid) return res.status(400).json({ success: false, data: null, message: pag.error });

    const where: any = {};
    if (req.query.inventoryItemId) {
      const iid = parsePositiveInt(req.query.inventoryItemId);
      if (!iid) return res.status(400).json({ success: false, data: null, message: 'inventoryItemId không hợp lệ.' });
      where.inventoryItemId = iid;
    }
    if (req.query.workOrderId) {
      const wid = parsePositiveInt(req.query.workOrderId);
      if (!wid) return res.status(400).json({ success: false, data: null, message: 'workOrderId không hợp lệ.' });
      where.workOrderId = wid;
    }
    if (req.query.vendorId) {
      const vid = parsePositiveInt(req.query.vendorId);
      if (!vid) return res.status(400).json({ success: false, data: null, message: 'vendorId không hợp lệ.' });
      where.vendorId = vid;
    }
    if (req.query.transactionType) {
      const tt = String(req.query.transactionType).trim().toUpperCase();
      if (!VALID_STOCK_TX_TYPES.includes(tt as StockTransactionType)) {
        return res.status(400).json({ success: false, data: null, message: 'transactionType không hợp lệ.' });
      }
      where.transactionType = tt;
    }

    const [total, items] = await Promise.all([
      prisma.stockTransaction.count({ where }),
      prisma.stockTransaction.findMany({
        where,
        skip: pag.skip,
        take: pag.limit,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          inventoryItem: { select: { id: true, sku: true, name: true, unit: true } },
          vendor: { select: { id: true, vendorCode: true, legalName: true } },
          workOrder: { select: { id: true, workOrderNumber: true, status: true } },
          performedBy: { select: { id: true, fullName: true } },
        },
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: items,
      pagination: { page: pag.page, limit: pag.limit, total, totalPages: Math.ceil(total / pag.limit) || 1 },
      message: 'Lấy lịch sử giao dịch kho thành công.',
    });
  } catch (error: any) {
    console.error('[Inventory Error - GET /transactions]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

async function handleStockTxRoute(req: Request, res: Response, type: StockTransactionType) {
  try {
    const inventoryItemId = parsePositiveInt(req.body?.inventoryItemId);
    if (!inventoryItemId) {
      return res.status(400).json({ success: false, data: null, message: 'inventoryItemId phải là số nguyên dương.' });
    }
    const qtyRes = parseStrictPositiveQty(req.body?.quantity);
    if (!qtyRes.ok || !qtyRes.value) {
      return res.status(400).json({ success: false, data: null, message: qtyRes.error });
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) {
      return res.status(400).json({ success: false, data: null, message: 'Lý do giao dịch (reason) phải từ 3 đến 500 ký tự.' });
    }
    const vendorId = req.body?.vendorId ? parsePositiveInt(req.body.vendorId) : null;
    if (req.body?.vendorId && !vendorId) return res.status(400).json({ success: false, data: null, message: 'vendorId không hợp lệ.' });
    const workOrderId = req.body?.workOrderId ? parsePositiveInt(req.body.workOrderId) : null;
    if (req.body?.workOrderId && !workOrderId) return res.status(400).json({ success: false, data: null, message: 'workOrderId không hợp lệ.' });

    const directionRaw = req.body?.direction ? String(req.body.direction).trim().toUpperCase() : undefined;
    if (type === StockTransactionType.ADJUSTMENT && directionRaw !== 'INCREASE' && directionRaw !== 'DECREASE') {
      return res.status(400).json({ success: false, data: null, message: 'Điều chỉnh kho bắt buộc direction là INCREASE hoặc DECREASE.' });
    }

    const headerKey = typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : undefined;
    const bodyKey = typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : undefined;
    const idempotencyKey = (headerKey || bodyKey || '').trim() || null;

    const result = await recordStockTransaction(prisma, {
      inventoryItemId,
      transactionType: type,
      quantity: qtyRes.value,
      direction: directionRaw as 'INCREASE' | 'DECREASE' | undefined,
      vendorId,
      workOrderId,
      reason,
      referenceNumber: req.body?.referenceNumber,
      idempotencyKey,
      actor: req.user!,
      auditCtx: buildAuditContextFromRequest(req),
    });

    return res.status(result.idempotentReplay ? 200 : 201).json({
      success: true,
      data: result.transaction,
      idempotentReplay: result.idempotentReplay,
      message: result.idempotentReplay ? 'Trả về giao dịch kho đã ghi nhận (Idempotent replay).' : 'Ghi nhận giao dịch kho thành công.',
    });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    const msg = String(error?.message || 'Lỗi máy chủ.');
    if (status < 500) {
      return res.status(status).json({ success: false, data: null, message: msg.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error(`[Inventory Error - POST /transactions/${type}]:`, sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
}

router.post('/transactions/receipt', requirePermissions('inventory.receipt'), (req, res) =>
  handleStockTxRoute(req, res, StockTransactionType.RECEIPT)
);
router.post('/transactions/issue', requirePermissions('inventory.issue'), (req, res) =>
  handleStockTxRoute(req, res, StockTransactionType.ISSUE)
);
router.post('/transactions/return', requirePermissions('inventory.issue'), (req, res) =>
  handleStockTxRoute(req, res, StockTransactionType.RETURN)
);
router.post('/transactions/adjustment', requirePermissions('inventory.adjust'), (req, res) =>
  handleStockTxRoute(req, res, StockTransactionType.ADJUSTMENT)
);

export default router;
