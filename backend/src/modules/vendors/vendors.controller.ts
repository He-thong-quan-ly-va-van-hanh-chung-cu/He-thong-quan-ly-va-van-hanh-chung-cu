// =========================================================================
// PHÂN HỆ QUẢN LÝ NHÀ CUNG CẤP (VENDORS MODULE — /api/vendors)
// Prompt 6/10:
//   - Không hard-delete Vendor để bảo toàn lịch sử Contract/StockTransaction/ExpenseVoucher
//   - Che giấu contactPerson/phone/email/address khi thiếu vendors.view_contact
//   - Chặn tuyệt đối RESIDENT
// =========================================================================

import { Router, Request, Response } from 'express';
import { AuditSeverity, Role, VendorStatus } from '@prisma/client';
import prisma from '../../database/prisma';
import {
  extractUser,
  hasRequestPermission,
  requireAuth,
  requirePermissions,
} from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { parsePaginationParams, parsePositiveInt } from '../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import {
  VALID_VENDOR_STATUSES,
  validateCreateVendorInput,
  validateUpdateVendorInput,
} from './vendors.validator';

const router = Router();
router.use(extractUser);
router.use(requireAuth);

router.use((req: Request, res: Response, next) => {
  if (req.user?.role === Role.RESIDENT) {
    return res.status(403).json({
      success: false,
      data: null,
      message: 'Cư dân không có quyền truy cập danh mục nhà cung cấp nội bộ.',
    });
  }
  return next();
});

function maskVendorForViewer(vendor: any, reqUser: NonNullable<Request['user']>) {
  if (hasRequestPermission(reqUser, 'vendors.view_contact')) {
    return vendor;
  }
  const { contactPerson: _c, phone: _p, email: _e, address: _a, ...safe } = vendor;
  return safe;
}

// GET /api/vendors
router.get('/', requirePermissions('vendors.view'), async (req: Request, res: Response) => {
  try {
    const pag = parsePaginationParams(req.query.page, req.query.limit);
    if (!pag.isValid) return res.status(400).json({ success: false, data: null, message: pag.error });

    const where: any = {};
    if (req.query.status) {
      const s = String(req.query.status).trim().toUpperCase();
      if (!VALID_VENDOR_STATUSES.includes(s as VendorStatus)) {
        return res.status(400).json({ success: false, data: null, message: 'Trạng thái không hợp lệ.' });
      }
      where.status = s;
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const term = req.query.search.trim().slice(0, 100);
      where.OR = [
        { vendorCode: { contains: term, mode: 'insensitive' } },
        { legalName: { contains: term, mode: 'insensitive' } },
        { taxCode: { contains: term, mode: 'insensitive' } },
      ];
    }

    const [total, items] = await Promise.all([
      prisma.vendor.count({ where }),
      prisma.vendor.findMany({
        where,
        skip: pag.skip,
        take: pag.limit,
        orderBy: [{ legalName: 'asc' }, { id: 'asc' }],
        include: {
          _count: { select: { contracts: true, assets: true, stockTransactions: true, expenseVouchers: true } },
        },
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: items.map((v) => maskVendorForViewer(v, req.user!)),
      pagination: { page: pag.page, limit: pag.limit, total, totalPages: Math.ceil(total / pag.limit) || 1 },
      message: 'Lấy danh sách nhà cung cấp thành công.',
    });
  } catch (error: any) {
    console.error('[Vendors Error - GET /]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// GET /api/vendors/:id
router.get('/:id', requirePermissions('vendors.view'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const vendor = await prisma.vendor.findUnique({
      where: { id },
      include: {
        contracts: { orderBy: { endDate: 'desc' }, take: 20, select: { id: true, contractNumber: true, name: true, status: true, startDate: true, endDate: true, contractValue: true } },
        assets: { orderBy: { id: 'desc' }, take: 20, select: { id: true, assetCode: true, name: true, status: true } },
        _count: { select: { contracts: true, assets: true, stockTransactions: true, expenseVouchers: true } },
      },
    });
    if (!vendor) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy nhà cung cấp.' });
    return res.status(200).json({
      success: true,
      data: maskVendorForViewer(vendor, req.user!),
      message: 'Lấy chi tiết nhà cung cấp thành công.',
    });
  } catch (error: any) {
    console.error('[Vendors Error - GET /:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/vendors
router.post('/', requirePermissions('vendors.manage'), async (req: Request, res: Response) => {
  try {
    const val = validateCreateVendorInput(req.body);
    if (!val.isValid || !val.parsed) return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    const auditCtx = buildAuditContextFromRequest(req);

    const created = await prisma.$transaction(async (tx) => {
      const vendor = await tx.vendor.create({
        data: { ...val.parsed!, status: VendorStatus.ACTIVE, createdById: req.user!.id },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'VENDOR_CREATED',
          entityType: 'Vendor',
          entityId: vendor.id,
          severity: AuditSeverity.INFO,
          afterData: { vendorCode: vendor.vendorCode, legalName: vendor.legalName, status: vendor.status },
        },
        tx
      );
      return vendor;
    });

    return res.status(201).json({ success: true, data: maskVendorForViewer(created, req.user!), message: 'Tạo nhà cung cấp thành công.' });
  } catch (error: any) {
    if (error?.code === 'P2002') {
      return res.status(409).json({ success: false, data: null, message: 'Mã nhà cung cấp hoặc mã số thuế đã tồn tại.' });
    }
    console.error('[Vendors Error - POST /]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// PUT /api/vendors/:id
router.put('/:id', requirePermissions('vendors.manage'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const val = validateUpdateVendorInput(req.body);
    if (!val.isValid || !val.parsed) return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Vendor" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.vendor.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');

      const saved = await tx.vendor.update({
        where: { id },
        data: { ...val.parsed!, updatedById: req.user!.id },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'VENDOR_UPDATED',
          entityType: 'Vendor',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { legalName: existing.legalName, status: existing.status },
          afterData: { legalName: saved.legalName, status: saved.status },
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: maskVendorForViewer(updated, req.user!), message: 'Cập nhật nhà cung cấp thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy nhà cung cấp.' });
    if (error?.code === 'P2002') return res.status(409).json({ success: false, data: null, message: 'Mã số thuế đã thuộc về nhà cung cấp khác.' });
    console.error('[Vendors Error - PUT /:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/vendors/:id/deactivate (soft deactivate, giữ nguyên lịch sử)
router.post('/:id/deactivate', requirePermissions('vendors.manage'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim().slice(0, 500) : null;
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Vendor" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.vendor.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      const saved = await tx.vendor.update({
        where: { id },
        data: { status: VendorStatus.INACTIVE, updatedById: req.user!.id },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'VENDOR_DEACTIVATED',
          entityType: 'Vendor',
          entityId: id,
          severity: AuditSeverity.WARNING,
          beforeData: { status: existing.status },
          afterData: { status: saved.status },
          reason,
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: maskVendorForViewer(updated, req.user!), message: 'Ngừng hợp tác nhà cung cấp thành công (đã giữ nguyên lịch sử).' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy nhà cung cấp.' });
    console.error('[Vendors Error - POST /:id/deactivate]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

export default router;
