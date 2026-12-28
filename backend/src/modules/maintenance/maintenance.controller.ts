// =========================================================================
// PHÂN HỆ BẢO TRÌ ĐỊNH KỲ & WORK ORDER (MAINTENANCE MODULE — /api/maintenance)
// Prompt 6/10:
//   - Plans: /plans (CRUD, pause, resume, archive)
//   - Runs:  /runs (list, detail, generate, update, start, complete, fail, cancel, work-order)
//   - WorkOrders: /work-orders (list, detail, assign, status) — tách biệt hoàn toàn khỏi Ticket cư dân
// =========================================================================

import { Router, Request, Response } from 'express';
import {
  AssetStatus,
  AuditSeverity,
  MaintenancePlanStatus,
  MaintenanceRunStatus,
  Role,
  StaffDepartment,
  WorkOrderStatus,
} from '@prisma/client';
import prisma from '../../database/prisma';
import {
  extractUser,
  hasRequestPermission,
  requireAnyPermissions,
  requireAuth,
  requirePermissions,
} from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { parsePaginationParams, parsePositiveInt } from '../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { generateDueRunsForPlans } from './maintenance.scheduler';
import {
  assertTechnicalAssignee,
  canTransitionMaintenanceRunStatus,
  canTransitionWorkOrderStatus,
  VALID_PM_PLAN_STATUSES,
  VALID_PM_RUN_STATUSES,
  VALID_WORK_ORDER_STATUSES,
  validateCreatePlanInput,
  validateUpdatePlanInput,
} from './maintenance.validator';

const router = Router();
router.use(extractUser);
router.use(requireAuth);

router.use((req: Request, res: Response, next) => {
  if (req.user?.role === Role.RESIDENT) {
    return res.status(403).json({
      success: false,
      data: null,
      message: 'Cư dân không có quyền truy cập phân hệ bảo trì định kỳ nội bộ.',
    });
  }
  return next();
});

const PLAN_INCLUDE = {
  asset: { select: { id: true, assetCode: true, name: true, category: true, status: true, locationType: true, locationDescription: true, roomId: true } },
  assignedUser: { select: { id: true, fullName: true, username: true, department: true } },
  _count: { select: { runs: true } },
};

const RUN_INCLUDE = {
  plan: { select: { id: true, name: true, frequency: true, intervalValue: true, status: true } },
  asset: { select: { id: true, assetCode: true, name: true, status: true } },
  assignedUser: { select: { id: true, fullName: true, username: true, department: true } },
  workOrder: {
    select: {
      id: true,
      workOrderNumber: true,
      status: true,
      priority: true,
      assignedTechnicianId: true,
      assignedTechnician: { select: { id: true, fullName: true } },
    },
  },
};

const WO_INCLUDE = {
  asset: { select: { id: true, assetCode: true, name: true, status: true, locationType: true, locationDescription: true, roomId: true } },
  assignedTechnician: { select: { id: true, fullName: true, username: true, department: true } },
  maintenanceRun: { select: { id: true, planId: true, scheduledFor: true, status: true } },
  stockTransactions: {
    include: { inventoryItem: { select: { id: true, sku: true, name: true, unit: true } } },
    orderBy: { createdAt: 'desc' as const },
  },
};

async function validateAssignableStaff(
  tx: any,
  userId: number,
  expectedDepartment?: StaffDepartment | null
) {
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, isActive: true, department: true },
  });
  return assertTechnicalAssignee(user, expectedDepartment);
}

/**
 * Thứ tự khóa thống nhất chống deadlock giữa các endpoint Run và WorkOrder:
 *   WorkOrder -> PreventiveMaintenanceRun
 */
async function lockWorkOrderAndRunTx(
  tx: any,
  ids: { runId?: number; workOrderId?: number | null }
): Promise<{ woId: number | null; runId: number | null }> {
  let woId = ids.workOrderId ?? null;
  const runId = ids.runId ?? null;
  if (!woId && runId) {
    const runRef = await tx.preventiveMaintenanceRun.findUnique({
      where: { id: runId },
      select: { workOrderId: true },
    });
    if (!runRef) return { woId: null, runId: null };
    woId = runRef.workOrderId ?? null;
  }
  if (woId) {
    await tx.$queryRaw`SELECT id FROM "WorkOrder" WHERE id = ${woId} FOR UPDATE`;
  }
  if (runId) {
    await tx.$queryRaw`SELECT id FROM "PreventiveMaintenanceRun" WHERE id = ${runId} FOR UPDATE`;
  } else if (woId) {
    await tx.$queryRaw`SELECT id FROM "PreventiveMaintenanceRun" WHERE "workOrderId" = ${woId} FOR UPDATE`;
  }
  return { woId, runId };
}

// =========================================================================
// 1. PLANS
// =========================================================================
router.get('/plans', requirePermissions('maintenance.view'), async (req: Request, res: Response) => {
  try {
    const pag = parsePaginationParams(req.query.page, req.query.limit);
    if (!pag.isValid) return res.status(400).json({ success: false, data: null, message: pag.error });

    const where: any = {};
    if (req.query.status) {
      const s = String(req.query.status).trim().toUpperCase();
      if (!VALID_PM_PLAN_STATUSES.includes(s as MaintenancePlanStatus)) return res.status(400).json({ success: false, data: null, message: 'status không hợp lệ.' });
      where.status = s;
    }
    if (req.query.assetId) {
      const aid = parsePositiveInt(req.query.assetId);
      if (!aid) return res.status(400).json({ success: false, data: null, message: 'assetId không hợp lệ.' });
      where.assetId = aid;
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const term = req.query.search.trim().slice(0, 100);
      where.OR = [
        { name: { contains: term, mode: 'insensitive' } },
        { asset: { assetCode: { contains: term, mode: 'insensitive' } } },
      ];
    }

    const [total, items] = await Promise.all([
      prisma.preventiveMaintenancePlan.count({ where }),
      prisma.preventiveMaintenancePlan.findMany({
        where,
        skip: pag.skip,
        take: pag.limit,
        orderBy: [{ nextRunAt: 'asc' }, { id: 'desc' }],
        include: PLAN_INCLUDE,
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: items,
      pagination: { page: pag.page, limit: pag.limit, total, totalPages: Math.ceil(total / pag.limit) || 1 },
      message: 'Lấy danh sách kế hoạch bảo trì thành công.',
    });
  } catch (error: any) {
    console.error('[Maintenance Error - GET /plans]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

router.get('/plans/:id', requirePermissions('maintenance.view'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const plan = await prisma.preventiveMaintenancePlan.findUnique({
      where: { id },
      include: { ...PLAN_INCLUDE, runs: { orderBy: { scheduledFor: 'desc' }, take: 20, include: { workOrder: { select: { id: true, workOrderNumber: true, status: true } } } } },
    });
    if (!plan) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy kế hoạch bảo trì.' });
    return res.status(200).json({ success: true, data: plan, message: 'Lấy chi tiết kế hoạch thành công.' });
  } catch (error: any) {
    console.error('[Maintenance Error - GET /plans/:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

router.post('/plans', requirePermissions('maintenance.manage'), async (req: Request, res: Response) => {
  try {
    const val = validateCreatePlanInput(req.body);
    if (!val.isValid || !val.parsed) return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    const input = val.parsed;
    const auditCtx = buildAuditContextFromRequest(req);

    const created = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${input.assetId} FOR UPDATE`;
      const asset = await tx.asset.findUnique({ where: { id: input.assetId }, select: { id: true, status: true } });
      if (!asset) throw new Error('ASSET_NOT_FOUND');
      if (asset.status === AssetStatus.RETIRED) throw new Error('ASSET_RETIRED');

      if (input.assignedUserId) {
        const assignee = await validateAssignableStaff(tx, input.assignedUserId, input.assignedDepartment);
        input.assignedDepartment = assignee.department;
      } else if (input.assignedDepartment && input.assignedDepartment !== StaffDepartment.TECHNICAL) {
        throw new Error('DEPARTMENT_MISMATCH');
      }

      const plan = await tx.preventiveMaintenancePlan.create({
        data: { ...input, status: MaintenancePlanStatus.ACTIVE, createdById: req.user!.id },
        include: PLAN_INCLUDE,
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'PM_PLAN_CREATED',
          entityType: 'PreventiveMaintenancePlan',
          entityId: plan.id,
          severity: AuditSeverity.INFO,
          afterData: { assetId: plan.assetId, name: plan.name, frequency: plan.frequency, intervalValue: plan.intervalValue, nextRunAt: plan.nextRunAt.toISOString() },
        },
        tx
      );
      return plan;
    });

    return res.status(201).json({ success: true, data: created, message: 'Tạo kế hoạch bảo trì định kỳ thành công.' });
  } catch (error: any) {
    if (error?.message === 'ASSET_NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài sản.' });
    if (error?.message === 'ASSET_RETIRED') return res.status(409).json({ success: false, data: null, message: 'Tài sản đã ngừng sử dụng, không thể tạo kế hoạch bảo trì mới.' });
    if (error?.message === 'INVALID_ASSIGNEE') return res.status(400).json({ success: false, data: null, message: 'Chỉ được phân công nhân viên STAFF thuộc phòng TECHNICAL đang hoạt động.' });
    if (error?.message === 'DEPARTMENT_MISMATCH') return res.status(400).json({ success: false, data: null, message: 'Phòng ban phụ trách công việc kỹ thuật phải là TECHNICAL và khớp với nhân viên được giao.' });
    console.error('[Maintenance Error - POST /plans]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

router.put('/plans/:id', requirePermissions('maintenance.manage'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const val = validateUpdatePlanInput(req.body);
    if (!val.isValid || !val.parsed) return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    const patch = val.parsed;
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PreventiveMaintenancePlan" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.preventiveMaintenancePlan.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status === MaintenancePlanStatus.ARCHIVED) throw new Error('ARCHIVED');
      if (patch.endDate && patch.endDate < existing.startDate) throw new Error('INVALID_DATES');
      const effectiveAssignedUserId =
        patch.assignedUserId !== undefined ? patch.assignedUserId : existing.assignedUserId;
      const effectiveDepartment =
        patch.assignedDepartment !== undefined ? patch.assignedDepartment : existing.assignedDepartment;

      if (effectiveAssignedUserId) {
        const assignee = await validateAssignableStaff(tx, effectiveAssignedUserId, effectiveDepartment);
        patch.assignedDepartment = assignee.department;
      } else if (patch.assignedDepartment && patch.assignedDepartment !== StaffDepartment.TECHNICAL) {
        throw new Error('DEPARTMENT_MISMATCH');
      }

      const saved = await tx.preventiveMaintenancePlan.update({
        where: { id },
        data: { ...patch, updatedById: req.user!.id },
        include: PLAN_INCLUDE,
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'PM_PLAN_UPDATED',
          entityType: 'PreventiveMaintenancePlan',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { name: existing.name, frequency: existing.frequency, nextRunAt: existing.nextRunAt.toISOString() },
          afterData: { name: saved.name, frequency: saved.frequency, nextRunAt: saved.nextRunAt.toISOString() },
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: updated, message: 'Cập nhật kế hoạch bảo trì thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy kế hoạch.' });
    if (error?.message === 'ARCHIVED') return res.status(409).json({ success: false, data: null, message: 'Kế hoạch đã lưu trữ.' });
    if (error?.message === 'INVALID_DATES') return res.status(400).json({ success: false, data: null, message: 'endDate không được trước startDate.' });
    if (error?.message === 'INVALID_ASSIGNEE') return res.status(400).json({ success: false, data: null, message: 'Chỉ được phân công nhân viên STAFF thuộc phòng TECHNICAL đang hoạt động.' });
    if (error?.message === 'DEPARTMENT_MISMATCH') return res.status(400).json({ success: false, data: null, message: 'Phòng ban phụ trách công việc kỹ thuật phải là TECHNICAL và khớp với nhân viên được giao.' });
    console.error('[Maintenance Error - PUT /plans/:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

async function transitionPlanStatus(req: Request, res: Response, target: MaintenancePlanStatus, actionName: string) {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const auditCtx = buildAuditContextFromRequest(req);

    const saved = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PreventiveMaintenancePlan" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.preventiveMaintenancePlan.findUnique({ where: { id }, include: { asset: { select: { status: true } } } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status === MaintenancePlanStatus.ARCHIVED && target !== MaintenancePlanStatus.ARCHIVED) throw new Error('ARCHIVED');
      if (target === MaintenancePlanStatus.ACTIVE && existing.asset.status === AssetStatus.RETIRED) throw new Error('ASSET_RETIRED');
      if (existing.status === target) return existing;

      const upd = await tx.preventiveMaintenancePlan.update({
        where: { id },
        data: { status: target, updatedById: req.user!.id },
        include: PLAN_INCLUDE,
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: actionName,
          entityType: 'PreventiveMaintenancePlan',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { status: existing.status },
          afterData: { status: upd.status },
        },
        tx
      );
      return upd;
    });

    return res.status(200).json({ success: true, data: saved, message: 'Cập nhật trạng thái kế hoạch thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy kế hoạch.' });
    if (error?.message === 'ARCHIVED') return res.status(409).json({ success: false, data: null, message: 'Kế hoạch đã lưu trữ, không thể khôi phục.' });
    if (error?.message === 'ASSET_RETIRED') return res.status(409).json({ success: false, data: null, message: 'Tài sản đã ngừng sử dụng, không thể kích hoạt lại kế hoạch.' });
    console.error(`[Maintenance Error - ${actionName}]:`, sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
}

router.post('/plans/:id/pause', requirePermissions('maintenance.manage'), (req, res) => transitionPlanStatus(req, res, MaintenancePlanStatus.PAUSED, 'PM_PLAN_PAUSED'));
router.post('/plans/:id/resume', requirePermissions('maintenance.manage'), (req, res) => transitionPlanStatus(req, res, MaintenancePlanStatus.ACTIVE, 'PM_PLAN_RESUMED'));
router.post('/plans/:id/archive', requirePermissions('maintenance.manage'), (req, res) => transitionPlanStatus(req, res, MaintenancePlanStatus.ARCHIVED, 'PM_PLAN_ARCHIVED'));

// =========================================================================
// 2. RUNS
// =========================================================================
router.get('/runs', requirePermissions('maintenance.view'), async (req: Request, res: Response) => {
  try {
    const pag = parsePaginationParams(req.query.page, req.query.limit);
    if (!pag.isValid) return res.status(400).json({ success: false, data: null, message: pag.error });

    const where: any = {};
    if (req.query.planId) {
      const pid = parsePositiveInt(req.query.planId);
      if (!pid) return res.status(400).json({ success: false, data: null, message: 'planId không hợp lệ.' });
      where.planId = pid;
    }
    if (req.query.assetId) {
      const aid = parsePositiveInt(req.query.assetId);
      if (!aid) return res.status(400).json({ success: false, data: null, message: 'assetId không hợp lệ.' });
      where.assetId = aid;
    }
    if (req.query.status) {
      const s = String(req.query.status).trim().toUpperCase();
      if (!VALID_PM_RUN_STATUSES.includes(s as MaintenanceRunStatus)) return res.status(400).json({ success: false, data: null, message: 'status không hợp lệ.' });
      where.status = s;
    }

    const [total, items] = await Promise.all([
      prisma.preventiveMaintenanceRun.count({ where }),
      prisma.preventiveMaintenanceRun.findMany({
        where,
        skip: pag.skip,
        take: pag.limit,
        orderBy: [{ scheduledFor: 'desc' }, { id: 'desc' }],
        include: RUN_INCLUDE,
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: items,
      pagination: { page: pag.page, limit: pag.limit, total, totalPages: Math.ceil(total / pag.limit) || 1 },
      message: 'Lấy danh sách đợt bảo trì thành công.',
    });
  } catch (error: any) {
    console.error('[Maintenance Error - GET /runs]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

router.post('/runs/generate', requirePermissions('maintenance.assign'), async (req: Request, res: Response) => {
  try {
    const planId = req.body?.planId ? (parsePositiveInt(req.body.planId) ?? undefined) : undefined;
    if (req.body?.planId && !planId) return res.status(400).json({ success: false, data: null, message: 'planId không hợp lệ.' });
    const now = req.body?.asOf ? new Date(req.body.asOf) : new Date();
    if (Number.isNaN(now.getTime())) return res.status(400).json({ success: false, data: null, message: 'asOf không hợp lệ.' });

    const auditCtx = buildAuditContextFromRequest(req);
    const out = await generateDueRunsForPlans(prisma, {
      planId,
      now,
      actorUserId: req.user!.id,
      auditCtx,
    });
    return res.status(200).json({
      success: true,
      data: out,
      message: `Sinh đợt bảo trì thành công: ${out.createdRuns} run / ${out.createdWorkOrders} WorkOrder (bỏ qua ${out.skippedDuplicates} trùng).`,
    });
  } catch (error: any) {
    console.error('[Maintenance Error - POST /runs/generate]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

router.get('/runs/:id', requirePermissions('maintenance.view'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const run = await prisma.preventiveMaintenanceRun.findUnique({ where: { id }, include: RUN_INCLUDE });
    if (!run) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy đợt bảo trì.' });
    return res.status(200).json({ success: true, data: run, message: 'Lấy chi tiết đợt bảo trì thành công.' });
  } catch (error: any) {
    console.error('[Maintenance Error - GET /runs/:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

router.get('/runs/:id/work-order', requirePermissions('maintenance.view'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const run = await prisma.preventiveMaintenanceRun.findUnique({
      where: { id },
      select: { id: true, workOrderId: true, workOrder: { include: WO_INCLUDE } },
    });
    if (!run) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy đợt bảo trì.' });
    if (!run.workOrder) return res.status(404).json({ success: false, data: null, message: 'Đợt bảo trì này chưa có WorkOrder liên kết.' });
    return res.status(200).json({ success: true, data: run.workOrder, message: 'Lấy WorkOrder liên quan thành công.' });
  } catch (error: any) {
    console.error('[Maintenance Error - GET /runs/:id/work-order]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/maintenance/runs/:id/claim — Kỹ thuật viên tự nhận đợt bảo trì chưa phân công (nguyên tử + AuditLog)
router.post('/runs/:id/claim', requirePermissions('maintenance.execute'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      try {
        await validateAssignableStaff(tx, req.user!.id);
      } catch {
        throw new Error('FORBIDDEN_NOT_TECHNICAL');
      }

      await lockWorkOrderAndRunTx(tx, { runId: id });
      const existing = await tx.preventiveMaintenanceRun.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');

      if (
        [MaintenanceRunStatus.COMPLETED, MaintenanceRunStatus.FAILED, MaintenanceRunStatus.CANCELLED].includes(existing.status as any)
      ) {
        throw new Error('INVALID_STATE');
      }
      if (existing.assignedUserId !== null) {
        throw new Error('ALREADY_ASSIGNED');
      }

      const saved = await tx.preventiveMaintenanceRun.update({
        where: { id },
        data: { assignedUserId: req.user!.id },
        include: RUN_INCLUDE,
      });

      if (existing.workOrderId) {
        const wo = await tx.workOrder.findUnique({ where: { id: existing.workOrderId } });
        if (wo && (wo.status === WorkOrderStatus.OPEN || wo.status === WorkOrderStatus.ASSIGNED)) {
          await tx.workOrder.update({
            where: { id: wo.id },
            data: {
              assignedTechnicianId: req.user!.id,
              assignedDepartment: StaffDepartment.TECHNICAL,
              status: WorkOrderStatus.ASSIGNED,
            },
          });
        }
      }

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'PM_RUN_CLAIMED',
          entityType: 'PreventiveMaintenanceRun',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { assignedUserId: null, status: existing.status },
          afterData: { assignedUserId: req.user!.id, workOrderId: existing.workOrderId },
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: updated, message: 'Nhận đợt bảo trì thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy đợt bảo trì.' });
    if (error?.message === 'FORBIDDEN_NOT_TECHNICAL') return res.status(403).json({ success: false, data: null, message: 'Chỉ nhân viên STAFF thuộc phòng TECHNICAL đang hoạt động mới được nhận đợt bảo trì.' });
    if (error?.message === 'ALREADY_ASSIGNED') return res.status(409).json({ success: false, data: null, message: 'Đợt bảo trì đã được phân công cho nhân viên khác.' });
    if (error?.message === 'INVALID_STATE') return res.status(409).json({ success: false, data: null, message: 'Đợt bảo trì đã kết thúc, không thể nhận việc.' });
    console.error('[Maintenance Error - POST /runs/:id/claim]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

router.put('/runs/:id', requireAnyPermissions('maintenance.execute', 'maintenance.assign'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await lockWorkOrderAndRunTx(tx, { runId: id });
      const existing = await tx.preventiveMaintenanceRun.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (
        !hasRequestPermission(req.user, 'maintenance.assign') &&
        existing.assignedUserId !== req.user!.id
      ) {
        throw new Error('FORBIDDEN_OWNER');
      }
      const data: any = {};
      if (Object.prototype.hasOwnProperty.call(req.body, 'notes')) {
        data.notes = typeof req.body.notes === 'string' ? req.body.notes.trim().slice(0, 1000) : null;
      }
      if (Object.prototype.hasOwnProperty.call(req.body, 'result')) {
        data.result = typeof req.body.result === 'string' ? req.body.result.trim().slice(0, 500) : null;
      }
      if (Object.keys(data).length === 0) throw new Error('EMPTY_PATCH');

      const saved = await tx.preventiveMaintenanceRun.update({ where: { id }, data, include: RUN_INCLUDE });
      await writeAuditLog(
        { ...auditCtx, action: 'PM_RUN_UPDATED', entityType: 'PreventiveMaintenanceRun', entityId: id, severity: AuditSeverity.INFO, afterData: data },
        tx
      );
      return saved;
    });
    return res.status(200).json({ success: true, data: updated, message: 'Cập nhật ghi chú đợt bảo trì thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy đợt bảo trì.' });
    if (error?.message === 'FORBIDDEN_OWNER') return res.status(403).json({ success: false, data: null, message: 'Bạn không được phân công đợt bảo trì này.' });
    if (error?.message === 'EMPTY_PATCH') return res.status(400).json({ success: false, data: null, message: 'Không có dữ liệu cần cập nhật.' });
    console.error('[Maintenance Error - PUT /runs/:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

async function transitionRun(
  req: Request,
  res: Response,
  nextStatus: MaintenanceRunStatus,
  woStatus: WorkOrderStatus,
  actionName: string
) {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const note = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 1000) : typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : undefined;
    const resultText = typeof req.body?.result === 'string' ? req.body.result.trim().slice(0, 500) : undefined;
    const failureText = resultText || note || '';
    if (nextStatus === MaintenanceRunStatus.CANCELLED && (!note || note.length < 3)) {
      return res.status(400).json({ success: false, data: null, message: 'Hủy đợt bảo trì bắt buộc nhập lý do (>= 3 ký tự).' });
    }
    if (nextStatus === MaintenanceRunStatus.FAILED && failureText.length < 3) {
      return res.status(400).json({ success: false, data: null, message: 'Báo thất bại đợt bảo trì bắt buộc nhập lý do hoặc kết quả (>= 3 ký tự).' });
    }
    const auditCtx = buildAuditContextFromRequest(req);
    const canAssign = hasRequestPermission(req.user, 'maintenance.assign');

    const updated = await prisma.$transaction(async (tx) => {
      await lockWorkOrderAndRunTx(tx, { runId: id });
      const existing = await tx.preventiveMaintenanceRun.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');

      if (!canAssign && existing.assignedUserId !== req.user!.id) {
        throw new Error('FORBIDDEN_OWNER');
      }

      if (!canTransitionMaintenanceRunStatus(existing.status, nextStatus)) {
        throw new Error('INVALID_STATE');
      }

      let linkedWo: any = null;
      if (existing.workOrderId) {
        linkedWo = await tx.workOrder.findUnique({ where: { id: existing.workOrderId } });
        if (linkedWo) {
          const woCheck = canTransitionWorkOrderStatus(linkedWo.status, woStatus, {
            hasAssignee: Boolean(linkedWo.assignedTechnicianId || existing.assignedUserId),
            canAssign,
          });
          if (!woCheck.allowed) {
            throw new Error(woCheck.code === 'FORBIDDEN' ? `FORBIDDEN_OWNER:${woCheck.reason}` : `INVALID_STATE:${woCheck.reason}`);
          }
        }
      }

      const now = new Date();
      const data: any = { status: nextStatus };
      if (nextStatus === MaintenanceRunStatus.IN_PROGRESS && !existing.startedAt) data.startedAt = now;
      if ([MaintenanceRunStatus.COMPLETED, MaintenanceRunStatus.FAILED, MaintenanceRunStatus.CANCELLED].includes(nextStatus as any)) {
        data.completedAt = now;
      }
      if (nextStatus === MaintenanceRunStatus.FAILED) {
        data.result = failureText;
        data.notes = note ?? failureText;
      } else {
        if (note !== undefined) data.notes = note;
        if (resultText !== undefined) data.result = resultText;
      }

      if (linkedWo) {
        const woData: any = { status: woStatus };
        if (woStatus === WorkOrderStatus.IN_PROGRESS && !linkedWo.startedAt) woData.startedAt = now;
        if (woStatus === WorkOrderStatus.COMPLETED) {
          woData.completedAt = now;
          if (resultText || note) woData.completionNotes = resultText || note;
        }
        if (woStatus === WorkOrderStatus.FAILED) {
          woData.completedAt = null;
          woData.completionNotes = failureText;
        }
        if (woStatus === WorkOrderStatus.CANCELLED) {
          woData.cancelledAt = now;
          woData.cancellationReason = note || 'Hủy từ đợt bảo trì';
        }
        await tx.workOrder.update({ where: { id: linkedWo.id }, data: woData });
      }

      const saved = await tx.preventiveMaintenanceRun.update({ where: { id }, data, include: RUN_INCLUDE });

      await writeAuditLog(
        {
          ...auditCtx,
          action: actionName,
          entityType: 'PreventiveMaintenanceRun',
          entityId: id,
          severity: nextStatus === MaintenanceRunStatus.FAILED || nextStatus === MaintenanceRunStatus.CANCELLED ? AuditSeverity.WARNING : AuditSeverity.INFO,
          beforeData: { status: existing.status, workOrderStatus: linkedWo?.status ?? null },
          afterData: { status: nextStatus, workOrderId: existing.workOrderId, workOrderStatus: linkedWo ? woStatus : null },
          reason: nextStatus === MaintenanceRunStatus.FAILED ? failureText : note,
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: updated, message: 'Cập nhật trạng thái đợt bảo trì thành công.' });
  } catch (error: any) {
    const msg = String(error?.message || '');
    if (msg === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy đợt bảo trì.' });
    if (msg === 'FORBIDDEN_OWNER' || msg.startsWith('FORBIDDEN_OWNER:')) return res.status(403).json({ success: false, data: null, message: msg.includes(':') ? msg.split(':').slice(1).join(':') : 'Bạn không được phân công đợt bảo trì này.' });
    if (msg === 'INVALID_STATE' || msg.startsWith('INVALID_STATE:')) return res.status(409).json({ success: false, data: null, message: msg.includes(':') ? msg.split(':').slice(1).join(':') : 'Đợt bảo trì đã kết thúc hoặc chuyển trạng thái không hợp lệ.' });
    console.error(`[Maintenance Error - ${actionName}]:`, sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
}

router.post('/runs/:id/start', requireAnyPermissions('maintenance.execute', 'maintenance.assign'), (req, res) =>
  transitionRun(req, res, MaintenanceRunStatus.IN_PROGRESS, WorkOrderStatus.IN_PROGRESS, 'PM_RUN_STARTED')
);
router.post('/runs/:id/complete', requireAnyPermissions('maintenance.execute', 'maintenance.assign'), (req, res) =>
  transitionRun(req, res, MaintenanceRunStatus.COMPLETED, WorkOrderStatus.COMPLETED, 'PM_RUN_COMPLETED')
);
router.post('/runs/:id/fail', requireAnyPermissions('maintenance.execute', 'maintenance.assign'), (req, res) =>
  transitionRun(req, res, MaintenanceRunStatus.FAILED, WorkOrderStatus.FAILED, 'PM_RUN_FAILED')
);
router.post('/runs/:id/cancel', requirePermissions('maintenance.assign'), (req, res) =>
  transitionRun(req, res, MaintenanceRunStatus.CANCELLED, WorkOrderStatus.CANCELLED, 'PM_RUN_CANCELLED')
);

// =========================================================================
// 3. WORK ORDERS
// =========================================================================
router.get('/work-orders', requirePermissions('maintenance.view'), async (req: Request, res: Response) => {
  try {
    const pag = parsePaginationParams(req.query.page, req.query.limit);
    if (!pag.isValid) return res.status(400).json({ success: false, data: null, message: pag.error });

    const where: any = {};
    if (req.query.assetId) {
      const aid = parsePositiveInt(req.query.assetId);
      if (!aid) return res.status(400).json({ success: false, data: null, message: 'assetId không hợp lệ.' });
      where.assetId = aid;
    }
    if (req.query.status) {
      const s = String(req.query.status).trim().toUpperCase();
      if (!VALID_WORK_ORDER_STATUSES.includes(s as WorkOrderStatus)) return res.status(400).json({ success: false, data: null, message: 'status không hợp lệ.' });
      where.status = s;
    }
    if (req.query.assignedTechnicianId) {
      const uid = parsePositiveInt(req.query.assignedTechnicianId);
      if (!uid) return res.status(400).json({ success: false, data: null, message: 'assignedTechnicianId không hợp lệ.' });
      where.assignedTechnicianId = uid;
    }

    const [total, items] = await Promise.all([
      prisma.workOrder.count({ where }),
      prisma.workOrder.findMany({
        where,
        skip: pag.skip,
        take: pag.limit,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: WO_INCLUDE,
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: items,
      pagination: { page: pag.page, limit: pag.limit, total, totalPages: Math.ceil(total / pag.limit) || 1 },
      message: 'Lấy danh sách WorkOrder thành công.',
    });
  } catch (error: any) {
    console.error('[Maintenance Error - GET /work-orders]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

router.get('/work-orders/:id', requirePermissions('maintenance.view'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const wo = await prisma.workOrder.findUnique({ where: { id }, include: WO_INCLUDE });
    if (!wo) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy WorkOrder.' });
    return res.status(200).json({ success: true, data: wo, message: 'Lấy chi tiết WorkOrder thành công.' });
  } catch (error: any) {
    console.error('[Maintenance Error - GET /work-orders/:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

router.post('/work-orders/:id/assign', requirePermissions('maintenance.assign'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    const technicianId = parsePositiveInt(req.body?.technicianId);
    const requestedDepartment = req.body?.assignedDepartment
      ? (String(req.body.assignedDepartment).trim().toUpperCase() as StaffDepartment)
      : undefined;
    if (!id || !technicianId) return res.status(400).json({ success: false, data: null, message: 'ID WorkOrder và technicianId là bắt buộc.' });
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await lockWorkOrderAndRunTx(tx, { workOrderId: id });
      const wo = await tx.workOrder.findUnique({ where: { id } });
      if (!wo) throw new Error('NOT_FOUND');
      if (wo.status === WorkOrderStatus.COMPLETED || wo.status === WorkOrderStatus.CANCELLED) throw new Error('INVALID_STATE');
      const assignee = await validateAssignableStaff(tx, technicianId, requestedDepartment);

      const isRetryFromFailed = wo.status === WorkOrderStatus.FAILED;
      const nextWoStatus =
        wo.status === WorkOrderStatus.OPEN || isRetryFromFailed
          ? WorkOrderStatus.ASSIGNED
          : wo.status;

      const saved = await tx.workOrder.update({
        where: { id },
        data: {
          assignedTechnicianId: assignee.id,
          assignedDepartment: assignee.department,
          status: nextWoStatus,
          ...(isRetryFromFailed ? { startedAt: null, completedAt: null } : {}),
        },
        include: WO_INCLUDE,
      });

      await tx.preventiveMaintenanceRun.updateMany({
        where: { workOrderId: id },
        data: {
          assignedUserId: assignee.id,
          ...(isRetryFromFailed
            ? { status: MaintenanceRunStatus.PENDING, startedAt: null, completedAt: null }
            : {}),
        },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: isRetryFromFailed ? 'WORK_ORDER_REASSIGNED_FROM_FAILED' : 'WORK_ORDER_ASSIGNED',
          entityType: 'WorkOrder',
          entityId: id,
          severity: isRetryFromFailed ? AuditSeverity.WARNING : AuditSeverity.INFO,
          beforeData: { status: wo.status, assignedTechnicianId: wo.assignedTechnicianId, assignedDepartment: wo.assignedDepartment },
          afterData: { status: nextWoStatus, assignedTechnicianId: assignee.id, assignedDepartment: assignee.department },
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: updated, message: 'Phân công kỹ thuật viên thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy WorkOrder.' });
    if (error?.message === 'INVALID_STATE') return res.status(409).json({ success: false, data: null, message: 'Không thể phân công WorkOrder đã đóng.' });
    if (error?.message === 'INVALID_ASSIGNEE') return res.status(400).json({ success: false, data: null, message: 'Chỉ được phân công nhân viên STAFF thuộc phòng TECHNICAL đang hoạt động.' });
    if (error?.message === 'DEPARTMENT_MISMATCH') return res.status(400).json({ success: false, data: null, message: 'Phòng ban phân công phải là TECHNICAL và khớp với nhân viên được giao.' });
    console.error('[Maintenance Error - POST /work-orders/:id/assign]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

router.put('/work-orders/:id/status', requireAnyPermissions('maintenance.execute', 'maintenance.assign'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    const nextStatus = req.body?.status ? String(req.body.status).trim().toUpperCase() : '';
    if (!id || !VALID_WORK_ORDER_STATUSES.includes(nextStatus as WorkOrderStatus)) {
      return res.status(400).json({ success: false, data: null, message: 'ID hoặc trạng thái không hợp lệ.' });
    }
    const reason =
      typeof req.body?.reason === 'string'
        ? req.body.reason.trim().slice(0, 500)
        : typeof req.body?.completionNotes === 'string'
          ? req.body.completionNotes.trim().slice(0, 1000)
          : typeof req.body?.result === 'string'
            ? req.body.result.trim().slice(0, 500)
            : undefined;
    if (nextStatus === WorkOrderStatus.CANCELLED && (!reason || reason.length < 3)) {
      return res.status(400).json({ success: false, data: null, message: 'Hủy WorkOrder bắt buộc nhập lý do (>= 3 ký tự).' });
    }
    if (nextStatus === WorkOrderStatus.FAILED && (!reason || reason.length < 3)) {
      return res.status(400).json({ success: false, data: null, message: 'Đánh dấu WorkOrder FAILED bắt buộc nhập lý do hoặc kết quả thất bại (>= 3 ký tự).' });
    }
    const auditCtx = buildAuditContextFromRequest(req);
    const canAssign = hasRequestPermission(req.user, 'maintenance.assign');

    const updated = await prisma.$transaction(async (tx) => {
      await lockWorkOrderAndRunTx(tx, { workOrderId: id });
      const wo = await tx.workOrder.findUnique({ where: { id } });
      if (!wo) throw new Error('NOT_FOUND');
      if (!canAssign && wo.assignedTechnicianId !== req.user!.id) {
        throw new Error('FORBIDDEN_OWNER');
      }

      const check = canTransitionWorkOrderStatus(wo.status, nextStatus as WorkOrderStatus, {
        hasAssignee: Boolean(wo.assignedTechnicianId),
        canAssign,
      });
      if (!check.allowed) {
        throw new Error(`${check.code === 'FORBIDDEN' ? 'FORBIDDEN_OWNER' : 'INVALID_STATE'}:${check.reason}`);
      }

      const now = new Date();
      const data: any = { status: nextStatus };
      if (nextStatus === WorkOrderStatus.IN_PROGRESS && !wo.startedAt) data.startedAt = now;
      if (nextStatus === WorkOrderStatus.COMPLETED) {
        data.completedAt = now;
        if (reason) data.completionNotes = reason;
      }
      if (nextStatus === WorkOrderStatus.FAILED) {
        data.completedAt = null;
        data.completionNotes = reason;
      }
      if (nextStatus === WorkOrderStatus.CANCELLED) {
        data.cancelledAt = now;
        data.cancellationReason = reason;
      }
      if (wo.status === WorkOrderStatus.FAILED && nextStatus === WorkOrderStatus.ASSIGNED) {
        data.startedAt = null;
        data.completedAt = null;
      }
      if (wo.status === WorkOrderStatus.FAILED && nextStatus === WorkOrderStatus.OPEN) {
        data.assignedTechnicianId = null;
        data.assignedDepartment = null;
        data.startedAt = null;
        data.completedAt = null;
      }

      const saved = await tx.workOrder.update({ where: { id }, data, include: WO_INCLUDE });
      if (nextStatus === WorkOrderStatus.IN_PROGRESS) {
        await tx.preventiveMaintenanceRun.updateMany({ where: { workOrderId: id }, data: { status: MaintenanceRunStatus.IN_PROGRESS, startedAt: now } });
      } else if (nextStatus === WorkOrderStatus.COMPLETED) {
        await tx.preventiveMaintenanceRun.updateMany({ where: { workOrderId: id }, data: { status: MaintenanceRunStatus.COMPLETED, completedAt: now, ...(reason ? { result: reason } : {}) } });
      } else if (nextStatus === WorkOrderStatus.FAILED) {
        await tx.preventiveMaintenanceRun.updateMany({ where: { workOrderId: id }, data: { status: MaintenanceRunStatus.FAILED, completedAt: now, result: reason, notes: reason } });
      } else if (nextStatus === WorkOrderStatus.CANCELLED) {
        await tx.preventiveMaintenanceRun.updateMany({ where: { workOrderId: id }, data: { status: MaintenanceRunStatus.CANCELLED, completedAt: now, notes: reason } });
      } else if (wo.status === WorkOrderStatus.FAILED && nextStatus === WorkOrderStatus.ASSIGNED) {
        await tx.preventiveMaintenanceRun.updateMany({ where: { workOrderId: id }, data: { status: MaintenanceRunStatus.PENDING, startedAt: null, completedAt: null } });
      } else if (wo.status === WorkOrderStatus.FAILED && nextStatus === WorkOrderStatus.OPEN) {
        await tx.preventiveMaintenanceRun.updateMany({ where: { workOrderId: id }, data: { status: MaintenanceRunStatus.PENDING, assignedUserId: null, startedAt: null, completedAt: null } });
      }

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'WORK_ORDER_STATUS_UPDATED',
          entityType: 'WorkOrder',
          entityId: id,
          severity: nextStatus === WorkOrderStatus.CANCELLED || nextStatus === WorkOrderStatus.FAILED ? AuditSeverity.WARNING : AuditSeverity.INFO,
          beforeData: { status: wo.status },
          afterData: { status: nextStatus },
          reason,
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: updated, message: 'Cập nhật trạng thái WorkOrder thành công.' });
  } catch (error: any) {
    const msg = String(error?.message || '');
    if (msg === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy WorkOrder.' });
    if (msg === 'FORBIDDEN_OWNER' || msg.startsWith('FORBIDDEN_OWNER:')) return res.status(403).json({ success: false, data: null, message: msg.includes(':') ? msg.split(':').slice(1).join(':') : 'Bạn không được phân công WorkOrder này.' });
    if (msg === 'INVALID_STATE' || msg.startsWith('INVALID_STATE:')) return res.status(409).json({ success: false, data: null, message: msg.includes(':') ? msg.split(':').slice(1).join(':') : 'Chuyển trạng thái WorkOrder không hợp lệ.' });
    console.error('[Maintenance Error - PUT /work-orders/:id/status]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

export default router;
