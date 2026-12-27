// =========================================================================
// PHÂN HỆ QUẢN LÝ TÀI SẢN TÒA NHÀ (ASSETS MODULE — /api/assets)
// Prompt 6/10:
//   - Không hard-delete tài sản; ngừng sử dụng qua POST /:id/retire (chặn khi có WorkOrder mở/Plan ACTIVE)
//   - Kiểm tra chặt chẽ vị trí APARTMENT vs COMMON_AREA (không cho khai báo mâu thuẫn)
//   - Không cấp quyền truy cập cho RESIDENT; AuditLog đầy đủ
// =========================================================================

import { Router, Request, Response } from 'express';
import {
  AssetCategory,
  AssetCriticality,
  AssetLocationType,
  AssetStatus,
  AuditSeverity,
  MaintenancePlanStatus,
  Role,
  WorkOrderStatus,
} from '@prisma/client';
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
import { verifyAssetMediaOwnership } from '../media/services/media-permission.service';
import {
  VALID_ASSET_CATEGORIES,
  VALID_ASSET_CRITICALITIES,
  VALID_ASSET_LOCATION_TYPES,
  VALID_ASSET_STATUSES,
  validateCreateAssetInput,
  validateUpdateAssetInput,
} from './assets.validator';

const router = Router();
router.use(extractUser);
router.use(requireAuth);

// Chặn tuyệt đối RESIDENT khỏi toàn bộ API tài sản nội bộ
router.use((req: Request, res: Response, next) => {
  if (req.user?.role === Role.RESIDENT) {
    return res.status(403).json({
      success: false,
      data: null,
      message: 'Cư dân không có quyền truy cập hệ thống quản lý tài sản nội bộ.',
    });
  }
  return next();
});

const ASSET_LIST_INCLUDE = {
  room: { select: { id: true, roomNumber: true, floor: true, isArchived: true } },
  vendor: { select: { id: true, vendorCode: true, legalName: true, status: true } },
  _count: { select: { maintenancePlans: true, workOrders: true, maintenanceRuns: true } },
};

// GET /api/assets
router.get('/', requirePermissions('assets.view'), async (req: Request, res: Response) => {
  try {
    const pag = parsePaginationParams(req.query.page, req.query.limit);
    if (!pag.isValid) return res.status(400).json({ success: false, data: null, message: pag.error });

    const where: any = {};
    if (req.query.category) {
      const c = String(req.query.category).trim().toUpperCase();
      if (!VALID_ASSET_CATEGORIES.includes(c as AssetCategory)) {
        return res.status(400).json({ success: false, data: null, message: 'Danh mục tài sản không hợp lệ.' });
      }
      where.category = c;
    }
    if (req.query.status) {
      const s = String(req.query.status).trim().toUpperCase();
      if (!VALID_ASSET_STATUSES.includes(s as AssetStatus)) {
        return res.status(400).json({ success: false, data: null, message: 'Trạng thái tài sản không hợp lệ.' });
      }
      where.status = s;
    }
    if (req.query.locationType) {
      const lt = String(req.query.locationType).trim().toUpperCase();
      if (!VALID_ASSET_LOCATION_TYPES.includes(lt as AssetLocationType)) {
        return res.status(400).json({ success: false, data: null, message: 'Loại vị trí không hợp lệ.' });
      }
      where.locationType = lt;
    }
    if (req.query.criticality) {
      const cr = String(req.query.criticality).trim().toUpperCase();
      if (!VALID_ASSET_CRITICALITIES.includes(cr as AssetCriticality)) {
        return res.status(400).json({ success: false, data: null, message: 'Mức độ quan trọng không hợp lệ.' });
      }
      where.criticality = cr;
    }
    if (req.query.roomId) {
      const rid = parsePositiveInt(req.query.roomId);
      if (!rid) return res.status(400).json({ success: false, data: null, message: 'roomId không hợp lệ.' });
      where.roomId = rid;
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const term = req.query.search.trim().slice(0, 100);
      where.OR = [
        { assetCode: { contains: term, mode: 'insensitive' } },
        { name: { contains: term, mode: 'insensitive' } },
        { serialNumber: { contains: term, mode: 'insensitive' } },
        { locationDescription: { contains: term, mode: 'insensitive' } },
      ];
    }

    const [total, items] = await Promise.all([
      prisma.asset.count({ where }),
      prisma.asset.findMany({
        where,
        skip: pag.skip,
        take: pag.limit,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        include: ASSET_LIST_INCLUDE,
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: items,
      pagination: { page: pag.page, limit: pag.limit, total, totalPages: Math.ceil(total / pag.limit) || 1 },
      message: 'Lấy danh sách tài sản thành công.',
    });
  } catch (error: any) {
    console.error('[Assets Error - GET /]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// GET /api/assets/:id
router.get('/:id', requirePermissions('assets.view'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài sản không hợp lệ.' });

    const asset = await prisma.asset.findUnique({
      where: { id },
      include: {
        ...ASSET_LIST_INCLUDE,
        mediaAssets: {
          where: { isConfirmed: true, purpose: 'assets' },
          select: { id: true, publicId: true, url: true, format: true, bytes: true, confirmedAt: true },
        },
        maintenancePlans: { orderBy: { id: 'desc' }, take: 20 },
        workOrders: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          include: {
            assignedTechnician: { select: { id: true, fullName: true } },
            stockTransactions: {
              include: { inventoryItem: { select: { id: true, sku: true, name: true, unit: true } } },
              orderBy: { createdAt: 'desc' },
            },
          },
        },
      },
    });
    if (!asset) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài sản.' });

    return res.status(200).json({ success: true, data: asset, message: 'Lấy chi tiết tài sản thành công.' });
  } catch (error: any) {
    console.error('[Assets Error - GET /:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// GET /api/assets/:id/history
router.get('/:id/history', requirePermissions('assets.view'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài sản không hợp lệ.' });

    const exists = await prisma.asset.findUnique({ where: { id }, select: { id: true, assetCode: true, name: true } });
    if (!exists) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài sản.' });

    const [runs, workOrders, auditLogs] = await Promise.all([
      prisma.preventiveMaintenanceRun.findMany({
        where: { assetId: id },
        orderBy: { scheduledFor: 'desc' },
        take: 50,
        include: {
          plan: { select: { id: true, name: true, frequency: true } },
          assignedUser: { select: { id: true, fullName: true } },
        },
      }),
      prisma.workOrder.findMany({
        where: { assetId: id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: {
          assignedTechnician: { select: { id: true, fullName: true } },
          stockTransactions: {
            include: { inventoryItem: { select: { id: true, sku: true, name: true, unit: true } } },
            orderBy: { createdAt: 'desc' },
          },
        },
      }),
      prisma.auditLog.findMany({
        where: { entityType: 'Asset', entityId: String(id) },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: { asset: exists, maintenanceRuns: runs, workOrders, auditLogs },
      message: 'Lấy lịch sử tài sản thành công.',
    });
  } catch (error: any) {
    console.error('[Assets Error - GET /:id/history]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/assets
router.post('/', requirePermissions('assets.create'), async (req: Request, res: Response) => {
  try {
    const val = validateCreateAssetInput(req.body);
    if (!val.isValid || !val.parsed) {
      return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    }
    const { mediaAssetId, ...data } = val.parsed;
    const auditCtx = buildAuditContextFromRequest(req);

    const created = await prisma.$transaction(async (tx) => {
      if (data.roomId) {
        const room = await tx.room.findUnique({ where: { id: data.roomId }, select: { id: true, isArchived: true } });
        if (!room) throw new Error('ROOM_NOT_FOUND');
        if (room.isArchived) throw new Error('ROOM_ARCHIVED');
      }
      if (data.vendorId) {
        const vendor = await tx.vendor.findUnique({ where: { id: data.vendorId }, select: { id: true } });
        if (!vendor) throw new Error('VENDOR_NOT_FOUND');
      }
      if (mediaAssetId) {
        const allowShared = hasRequestPermission(req.user, 'media.view_all');
        const check = await verifyAssetMediaOwnership({
          mediaAssetId,
          userId: req.user!.id,
          allowExistingSharedByPermission: allowShared,
          dbClient: tx,
        });
        if (!check.isValid) throw new Error(`INVALID_MEDIA: ${check.error}`);
      }

      const asset = await tx.asset.create({
        data: { ...data, createdById: req.user!.id },
        include: ASSET_LIST_INCLUDE,
      });

      if (mediaAssetId) {
        await tx.mediaAsset.update({ where: { id: mediaAssetId }, data: { assetId: asset.id } });
      }

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'ASSET_CREATED',
          entityType: 'Asset',
          entityId: asset.id,
          severity: AuditSeverity.INFO,
          afterData: { assetCode: asset.assetCode, name: asset.name, category: asset.category, locationType: asset.locationType, roomId: asset.roomId, status: asset.status },
        },
        tx
      );
      return asset;
    });

    return res.status(201).json({ success: true, data: created, message: 'Tạo mới tài sản thành công.' });
  } catch (error: any) {
    if (error?.code === 'P2002') return res.status(409).json({ success: false, data: null, message: 'Mã tài sản (assetCode) đã tồn tại.' });
    if (error?.message === 'ROOM_NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy căn hộ.' });
    if (error?.message === 'ROOM_ARCHIVED') return res.status(409).json({ success: false, data: null, message: 'Căn hộ đã lưu trữ, không thể gắn tài sản.' });
    if (error?.message === 'VENDOR_NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy nhà cung cấp.' });
    if (String(error?.message || '').startsWith('INVALID_MEDIA:')) {
      return res.status(400).json({ success: false, data: null, message: String(error.message).replace('INVALID_MEDIA:', '').trim() });
    }
    console.error('[Assets Error - POST /]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// PUT /api/assets/:id
router.put('/:id', requirePermissions('assets.update'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài sản không hợp lệ.' });
    const val = validateUpdateAssetInput(req.body);
    if (!val.isValid || !val.parsed) {
      return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    }
    const { mediaAssetId, ...patch } = val.parsed;
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.asset.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status === AssetStatus.RETIRED) throw new Error('ALREADY_RETIRED');

      const mergedLocType = patch.locationType ?? existing.locationType;
      const mergedRoomId = Object.prototype.hasOwnProperty.call(patch, 'roomId') ? patch.roomId : existing.roomId;
      const mergedLocDesc = Object.prototype.hasOwnProperty.call(patch, 'locationDescription')
        ? patch.locationDescription
        : existing.locationDescription;

      if (mergedLocType === AssetLocationType.APARTMENT) {
        if (!mergedRoomId || (mergedLocDesc && mergedLocDesc.trim())) {
          throw new Error('INVALID_LOCATION_APARTMENT');
        }
        const room = await tx.room.findUnique({ where: { id: mergedRoomId }, select: { id: true, isArchived: true } });
        if (!room) throw new Error('ROOM_NOT_FOUND');
        if (room.isArchived) throw new Error('ROOM_ARCHIVED');
      } else {
        if (mergedRoomId || !mergedLocDesc || mergedLocDesc.trim().length < 2) {
          throw new Error('INVALID_LOCATION_COMMON');
        }
      }

      if (patch.vendorId) {
        const vendor = await tx.vendor.findUnique({ where: { id: patch.vendorId }, select: { id: true } });
        if (!vendor) throw new Error('VENDOR_NOT_FOUND');
      }

      if (mediaAssetId) {
        const check = await verifyAssetMediaOwnership({
          mediaAssetId,
          userId: req.user!.id,
          allowExistingSharedByPermission: hasRequestPermission(req.user, 'media.view_all'),
          dbClient: tx,
        });
        if (!check.isValid) throw new Error(`INVALID_MEDIA: ${check.error}`);
      }

      const saved = await tx.asset.update({
        where: { id },
        data: { ...patch, updatedById: req.user!.id },
        include: ASSET_LIST_INCLUDE,
      });

      if (mediaAssetId) {
        await tx.mediaAsset.update({ where: { id: mediaAssetId }, data: { assetId: saved.id } });
      }

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'ASSET_UPDATED',
          entityType: 'Asset',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { name: existing.name, status: existing.status, locationType: existing.locationType, roomId: existing.roomId },
          afterData: { name: saved.name, status: saved.status, locationType: saved.locationType, roomId: saved.roomId },
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: updated, message: 'Cập nhật tài sản thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài sản.' });
    if (error?.message === 'ALREADY_RETIRED') return res.status(409).json({ success: false, data: null, message: 'Tài sản đã ngừng sử dụng, không thể chỉnh sửa.' });
    if (error?.message === 'INVALID_LOCATION_APARTMENT') return res.status(400).json({ success: false, data: null, message: 'Tài sản APARTMENT bắt buộc có roomId và không được có locationDescription.' });
    if (error?.message === 'INVALID_LOCATION_COMMON') return res.status(400).json({ success: false, data: null, message: 'Tài sản COMMON_AREA bắt buộc có locationDescription và roomId=null.' });
    if (error?.message === 'ROOM_NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy căn hộ.' });
    if (error?.message === 'ROOM_ARCHIVED') return res.status(409).json({ success: false, data: null, message: 'Căn hộ đã lưu trữ.' });
    if (error?.message === 'VENDOR_NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy nhà cung cấp.' });
    if (String(error?.message || '').startsWith('INVALID_MEDIA:')) {
      return res.status(400).json({ success: false, data: null, message: String(error.message).replace('INVALID_MEDIA:', '').trim() });
    }
    console.error('[Assets Error - PUT /:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/assets/:id/retire (chặn nếu còn WorkOrder đang mở hoặc PM Plan ACTIVE)
router.post('/:id/retire', requirePermissions('assets.retire'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài sản không hợp lệ.' });
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) {
      return res.status(400).json({ success: false, data: null, message: 'Lý do ngừng sử dụng (reason) phải từ 3 đến 500 ký tự.' });
    }
    const auditCtx = buildAuditContextFromRequest(req);

    const retired = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.asset.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status === AssetStatus.RETIRED) throw new Error('ALREADY_RETIRED');

      const [openWoCount, activePlanCount] = await Promise.all([
        tx.workOrder.count({
          where: {
            assetId: id,
            status: { in: [WorkOrderStatus.OPEN, WorkOrderStatus.ASSIGNED, WorkOrderStatus.IN_PROGRESS, WorkOrderStatus.FAILED] },
          },
        }),
        tx.preventiveMaintenancePlan.count({
          where: { assetId: id, status: MaintenancePlanStatus.ACTIVE },
        }),
      ]);

      if (openWoCount > 0) {
        throw new Error(`OPEN_WORK_ORDERS:${openWoCount}`);
      }
      if (activePlanCount > 0) {
        throw new Error(`ACTIVE_PLANS:${activePlanCount}`);
      }

      const saved = await tx.asset.update({
        where: { id },
        data: {
          status: AssetStatus.RETIRED,
          retiredAt: new Date(),
          retireReason: reason,
          updatedById: req.user!.id,
        },
        include: ASSET_LIST_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'ASSET_RETIRED',
          entityType: 'Asset',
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

    return res.status(200).json({ success: true, data: retired, message: 'Ngừng sử dụng tài sản thành công.' });
  } catch (error: any) {
    const msg = String(error?.message || '');
    if (msg === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài sản.' });
    if (msg === 'ALREADY_RETIRED') return res.status(409).json({ success: false, data: null, message: 'Tài sản đã được ngừng sử dụng trước đó.' });
    if (msg.startsWith('OPEN_WORK_ORDERS:')) {
      return res.status(409).json({
        success: false,
        data: null,
        message: `Không thể ngừng sử dụng tài sản khi còn ${msg.split(':')[1]} WorkOrder đang mở.`,
      });
    }
    if (msg.startsWith('ACTIVE_PLANS:')) {
      return res.status(409).json({
        success: false,
        data: null,
        message: `Không thể ngừng sử dụng tài sản khi còn ${msg.split(':')[1]} kế hoạch bảo trì đang ACTIVE.`,
      });
    }
    console.error('[Assets Error - POST /:id/retire]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

export default router;
