// =========================================================================
// CONTROLLER MẪU & LƯỢT THỰC HIỆN CHECKLIST VẬN HÀNH (PROMPT 7/10)
// Mounted at /api/operations/checklists
//   - Sửa template PUBLISHED luôn tạo version mới (bảo toàn lịch sử Run cũ)
//   - Run snapshot từng mục từ template lúc generate
//   - Idempotent generate via FOR UPDATE + @@unique([templateId, scheduleKey])
//   - Submit chặn khi còn required item PENDING hoặc FAIL thiếu ghi chú/evidence
//   - Review khóa sửa; Reopen bắt buộc quyền checklists.reopen + lý do >= 5 ký tự
// =========================================================================

import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import {
  AuditSeverity,
  ChecklistRunStatus,
  ChecklistTemplateStatus,
  Role,
} from '@prisma/client';
import prisma from '../../database/prisma';
import { hasRequestPermission, requireAuth, requirePermissions } from '../../common/middleware/auth';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { parsePaginationParams, parsePositiveInt } from '../../common/utils/validation';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { verifyChecklistEvidenceMedia } from '../media/services/media-permission.service';
import {
  evaluateRunSubmitEligibility,
  validateChecklistRunItemUpdate,
  validateChecklistTemplateInput,
} from './checklists.validator';

const router = Router();
router.use(requireAuth);

function denyResident(req: Request, res: Response): boolean {
  if (req.user?.role === Role.RESIDENT) {
    res.status(403).json({ success: false, data: null, message: 'Cư dân không có quyền truy cập checklist nội bộ.' });
    return true;
  }
  return false;
}

function buildRunNumber(templateId: number, scheduleKey: string): string {
  const cleanKey = scheduleKey.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12).toUpperCase();
  return `CHK-${templateId}-${cleanKey}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

// ---------- TEMPLATES ----------

router.get('/templates', requirePermissions('checklists.view'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const { page, limit, skip } = parsePaginationParams(req.query, { defaultLimit: 20, maxLimit: 100 });
  const where: any = {};
  if (typeof req.query.department === 'string' && req.query.department.trim()) where.department = req.query.department.trim().toUpperCase();
  if (typeof req.query.status === 'string' && req.query.status.trim()) where.status = req.query.status.trim().toUpperCase();
  if (typeof req.query.category === 'string' && req.query.category.trim()) where.category = req.query.category.trim().toUpperCase();

  const [total, items] = await Promise.all([
    prisma.checklistTemplate.count({ where }),
    prisma.checklistTemplate.findMany({
      where,
      skip,
      take: limit,
      orderBy: [{ templateCode: 'asc' }, { version: 'desc' }],
      include: {
        items: { orderBy: { orderIndex: 'asc' } },
        _count: { select: { runs: true } },
      },
    }),
  ]);
  return res.json({
    success: true,
    data: items,
    pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    message: 'Lấy danh sách mẫu checklist thành công.',
  });
});

router.get('/templates/:id', requirePermissions('checklists.view'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã mẫu checklist không hợp lệ.' });
  const tpl = await prisma.checklistTemplate.findUnique({
    where: { id },
    include: { items: { orderBy: { orderIndex: 'asc' } }, _count: { select: { runs: true } } },
  });
  if (!tpl) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy mẫu checklist.' });
  return res.json({ success: true, data: tpl, message: 'Lấy chi tiết mẫu checklist thành công.' });
});

router.post('/templates', requirePermissions('checklists.manage_templates'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const v = validateChecklistTemplateInput(req.body);
  if (!v.isValid || !v.parsed) return res.status(400).json({ success: false, data: null, message: v.errors[0], errors: v.errors });

  try {
    const created = await prisma.$transaction(async (tx) => {
      const tpl = await tx.checklistTemplate.create({
        data: {
          templateCode: v.parsed!.templateCode,
          version: 1,
          name: v.parsed!.name,
          description: v.parsed!.description,
          category: v.parsed!.category,
          department: v.parsed!.department,
          location: v.parsed!.location,
          frequency: v.parsed!.frequency,
          status: ChecklistTemplateStatus.DRAFT,
          createdById: req.user!.id,
          items: { create: v.parsed!.items },
        },
        include: { items: { orderBy: { orderIndex: 'asc' } } },
      });
      await writeAuditLog(
        { ...buildAuditContextFromRequest(req), action: 'CHECKLIST_TEMPLATE_CREATED', entityType: 'ChecklistTemplate', entityId: tpl.id, severity: AuditSeverity.INFO, afterData: { templateCode: tpl.templateCode, version: tpl.version } },
        tx
      );
      return tpl;
    });
    return res.status(201).json({ success: true, data: created, message: 'Tạo bản nháp mẫu checklist thành công.' });
  } catch (err: any) {
    if (err?.code === 'P2002') return res.status(409).json({ success: false, data: null, message: 'Mã mẫu checklist đã tồn tại.' });
    console.error('[Checklist Template Create Error]:', sanitizeForLog(String(err?.message || err)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tạo mẫu checklist.' });
  }
});

// PUT /templates/:id — DRAFT sửa tại chỗ; PUBLISHED tạo version mới (bảo toàn lịch sử)
router.put('/templates/:id', requirePermissions('checklists.manage_templates'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã mẫu checklist không hợp lệ.' });

  try {
    const out = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ChecklistTemplate" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.checklistTemplate.findUnique({ where: { id }, include: { items: { orderBy: { orderIndex: 'asc' } } } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status === ChecklistTemplateStatus.ARCHIVED) throw new Error('ARCHIVED');

      const merged = {
        templateCode: existing.templateCode,
        name: req.body?.name ?? existing.name,
        description: req.body?.description !== undefined ? req.body.description : existing.description,
        category: req.body?.category ?? existing.category,
        department: req.body?.department ?? existing.department,
        location: req.body?.location !== undefined ? req.body.location : existing.location,
        frequency: req.body?.frequency ?? existing.frequency,
        items: req.body?.items ?? existing.items,
      };
      const v = validateChecklistTemplateInput(merged);
      if (!v.isValid || !v.parsed) throw new Error(`VALIDATION:${v.errors[0]}`);

      if (existing.status === ChecklistTemplateStatus.DRAFT) {
        await tx.checklistTemplateItem.deleteMany({ where: { templateId: id } });
        const updated = await tx.checklistTemplate.update({
          where: { id },
          data: {
            name: v.parsed.name,
            description: v.parsed.description,
            category: v.parsed.category,
            department: v.parsed.department,
            location: v.parsed.location,
            frequency: v.parsed.frequency,
            updatedById: req.user!.id,
            items: { create: v.parsed.items },
          },
          include: { items: { orderBy: { orderIndex: 'asc' } } },
        });
        await writeAuditLog(
          { ...buildAuditContextFromRequest(req), action: 'CHECKLIST_TEMPLATE_UPDATED', entityType: 'ChecklistTemplate', entityId: id, severity: AuditSeverity.INFO },
          tx
        );
        return { template: updated, newVersionCreated: false };
      }

      // PUBLISHED -> tạo version mới (DRAFT), KHÔNG sửa template/run cũ
      const maxRow = await tx.checklistTemplate.aggregate({
        where: { templateCode: existing.templateCode },
        _max: { version: true },
      });
      const nextVersion = (maxRow._max.version || existing.version) + 1;
      const cloned = await tx.checklistTemplate.create({
        data: {
          templateCode: existing.templateCode,
          version: nextVersion,
          previousTemplateId: existing.id,
          name: v.parsed.name,
          description: v.parsed.description,
          category: v.parsed.category,
          department: v.parsed.department,
          location: v.parsed.location,
          frequency: v.parsed.frequency,
          status: ChecklistTemplateStatus.DRAFT,
          createdById: req.user!.id,
          items: { create: v.parsed.items },
        },
        include: { items: { orderBy: { orderIndex: 'asc' } } },
      });
      await writeAuditLog(
        { ...buildAuditContextFromRequest(req), action: 'CHECKLIST_TEMPLATE_VERSION_CREATED', entityType: 'ChecklistTemplate', entityId: cloned.id, severity: AuditSeverity.INFO, afterData: { previousTemplateId: existing.id, version: nextVersion } },
        tx
      );
      return { template: cloned, newVersionCreated: true };
    });

    return res.status(out.newVersionCreated ? 201 : 200).json({
      success: true,
      newVersionCreated: out.newVersionCreated,
      data: out.template,
      message: out.newVersionCreated ? 'Mẫu đã phát hành: đã tạo phiên bản DRAFT mới để bảo toàn lịch sử.' : 'Cập nhật bản nháp thành công.',
    });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy mẫu checklist.' });
    if (msg === 'ARCHIVED') return res.status(409).json({ success: false, data: null, message: 'Không thể chỉnh sửa mẫu checklist đã lưu trữ.' });
    if (msg.startsWith('VALIDATION:')) return res.status(400).json({ success: false, data: null, message: msg.slice(11) });
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi cập nhật mẫu checklist.' });
  }
});

router.post('/templates/:id/publish', requirePermissions('checklists.manage_templates'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã mẫu checklist không hợp lệ.' });
  try {
    const tpl = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ChecklistTemplate" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.checklistTemplate.findUnique({ where: { id }, include: { items: true } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status !== ChecklistTemplateStatus.DRAFT) throw new Error('INVALID_STATE');
      if (existing.items.length === 0) throw new Error('NO_ITEMS');
      const next = await tx.checklistTemplate.update({
        where: { id },
        data: { status: ChecklistTemplateStatus.PUBLISHED, publishedAt: new Date(), updatedById: req.user!.id },
      });
      await writeAuditLog(
        { ...buildAuditContextFromRequest(req), action: 'CHECKLIST_TEMPLATE_PUBLISHED', entityType: 'ChecklistTemplate', entityId: id, severity: AuditSeverity.INFO, afterData: { version: next.version } },
        tx
      );
      return next;
    });
    return res.json({ success: true, data: tpl, message: 'Đã phát hành mẫu checklist.' });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy mẫu checklist.' });
    if (err?.message === 'INVALID_STATE') return res.status(409).json({ success: false, data: null, message: 'Chỉ phát hành được mẫu ở trạng thái DRAFT.' });
    if (err?.message === 'NO_ITEMS') return res.status(400).json({ success: false, data: null, message: 'Mẫu checklist không có mục kiểm tra.' });
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi phát hành.' });
  }
});

router.post('/templates/:id/archive', requirePermissions('checklists.manage_templates'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã mẫu checklist không hợp lệ.' });
  const existing = await prisma.checklistTemplate.findUnique({ where: { id } });
  if (!existing) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy mẫu checklist.' });
  const next = await prisma.checklistTemplate.update({ where: { id }, data: { status: ChecklistTemplateStatus.ARCHIVED, updatedById: req.user!.id } });
  await writeAuditLog({ ...buildAuditContextFromRequest(req), action: 'CHECKLIST_TEMPLATE_ARCHIVED', entityType: 'ChecklistTemplate', entityId: id, severity: AuditSeverity.WARNING });
  return res.json({ success: true, data: next, message: 'Đã lưu trữ mẫu checklist (giữ nguyên lịch sử Run).' });
});

// ---------- RUNS ----------

router.get('/runs', requirePermissions('checklists.view'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const { page, limit, skip } = parsePaginationParams(req.query, { defaultLimit: 20, maxLimit: 100 });
  const where: any = {};
  if (typeof req.query.status === 'string' && req.query.status.trim()) where.status = req.query.status.trim().toUpperCase();
  if (typeof req.query.department === 'string' && req.query.department.trim()) where.assignedDepartment = req.query.department.trim().toUpperCase();
  if (typeof req.query.location === 'string' && req.query.location.trim()) where.location = { contains: req.query.location.trim(), mode: 'insensitive' };
  if (req.query.templateId) {
    const tid = parsePositiveInt(req.query.templateId);
    if (tid) where.templateId = tid;
  }

  const [total, runs] = await Promise.all([
    prisma.checklistRun.count({ where }),
    prisma.checklistRun.findMany({
      where,
      skip,
      take: limit,
      orderBy: [{ scheduledFor: 'desc' }, { id: 'desc' }],
      include: {
        template: { select: { id: true, templateCode: true, name: true, category: true, version: true } },
        assignedUser: { select: { id: true, fullName: true, department: true } },
        reviewedBy: { select: { id: true, fullName: true } },
        items: { orderBy: { orderIndex: 'asc' } },
      },
    }),
  ]);
  return res.json({
    success: true,
    data: runs,
    pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    message: 'Lấy danh sách lượt thực hiện checklist thành công.',
  });
});

router.get('/runs/:id', requirePermissions('checklists.view'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã lượt checklist không hợp lệ.' });
  const run = await prisma.checklistRun.findUnique({
    where: { id },
    include: {
      template: { select: { id: true, templateCode: true, name: true, category: true, version: true } },
      assignedUser: { select: { id: true, fullName: true, department: true } },
      reviewedBy: { select: { id: true, fullName: true } },
      items: {
        orderBy: { orderIndex: 'asc' },
        include: { evidenceMediaAsset: { select: { id: true, publicId: true, url: true, resourceType: true } } },
      },
    },
  });
  if (!run) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy lượt checklist.' });
  return res.json({ success: true, data: run, message: 'Lấy chi tiết lượt checklist thành công.' });
});

// POST /runs/generate (idempotent via FOR UPDATE + @@unique([templateId, scheduleKey]))
router.post('/runs/generate', requirePermissions('checklists.execute'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const templateId = parsePositiveInt(req.body?.templateId);
  if (!templateId) return res.status(400).json({ success: false, data: null, message: 'templateId là bắt buộc.' });
  const scheduleKey = typeof req.body?.scheduleKey === 'string' ? req.body.scheduleKey.trim() : '';
  if (scheduleKey.length < 1 || scheduleKey.length > 100) {
    return res.status(400).json({ success: false, data: null, message: 'scheduleKey là bắt buộc (1–100 ký tự).' });
  }
  const scheduledFor = req.body?.scheduledFor ? new Date(req.body.scheduledFor) : new Date();
  if (Number.isNaN(scheduledFor.getTime())) return res.status(400).json({ success: false, data: null, message: 'scheduledFor không hợp lệ.' });

  try {
    const out = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ChecklistTemplate" WHERE id = ${templateId} FOR UPDATE`;
      const tpl = await tx.checklistTemplate.findUnique({ where: { id: templateId }, include: { items: { orderBy: { orderIndex: 'asc' } } } });
      if (!tpl) throw new Error('TEMPLATE_NOT_FOUND');
      if (tpl.status !== ChecklistTemplateStatus.PUBLISHED) throw new Error('TEMPLATE_NOT_PUBLISHED');

      const existing = await tx.checklistRun.findUnique({
        where: { templateId_scheduleKey: { templateId, scheduleKey } },
        include: { items: { orderBy: { orderIndex: 'asc' } } },
      });
      if (existing) return { run: existing, replayed: true };

      const assignedUserId = req.body?.assignedUserId ? parsePositiveInt(req.body.assignedUserId) : req.user!.id;
      const shiftAssignmentId = req.body?.shiftAssignmentId ? parsePositiveInt(req.body.shiftAssignmentId) : null;
      const location = typeof req.body?.location === 'string' && req.body.location.trim() ? req.body.location.trim().slice(0, 150) : tpl.location;

      const created = await tx.checklistRun.create({
        data: {
          runNumber: buildRunNumber(templateId, scheduleKey),
          templateId,
          templateVersion: tpl.version,
          scheduleKey,
          location,
          scheduledFor,
          assignedDepartment: tpl.department,
          assignedUserId,
          shiftAssignmentId,
          status: ChecklistRunStatus.SCHEDULED,
          items: {
            create: tpl.items.map((it) => ({
              templateItemId: it.id,
              orderIndex: it.orderIndex,
              titleSnapshot: it.title,
              instructionSnapshot: it.instruction,
              isRequiredSnapshot: it.isRequired,
              requiresNoteOnFailure: it.requiresNoteOnFailure,
              requiresEvidenceOnFailure: it.requiresEvidenceOnFailure,
              result: 'PENDING',
            })),
          },
        },
        include: { items: { orderBy: { orderIndex: 'asc' } } },
      });
      await writeAuditLog(
        { ...buildAuditContextFromRequest(req), action: 'CHECKLIST_RUN_GENERATED', entityType: 'ChecklistRun', entityId: created.id, severity: AuditSeverity.INFO, afterData: { templateId, templateVersion: tpl.version, scheduleKey } },
        tx
      );
      return { run: created, replayed: false };
    });
    return res.status(out.replayed ? 200 : 201).json({
      success: true,
      idempotentReplay: out.replayed,
      data: out.run,
      message: out.replayed ? 'Lượt checklist cho lịch này đã tồn tại (idempotent).' : 'Sinh lượt thực hiện checklist thành công.',
    });
  } catch (err: any) {
    if (err?.code === 'P2002') {
      const existing = await prisma.checklistRun.findUnique({
        where: { templateId_scheduleKey: { templateId, scheduleKey } },
        include: { items: { orderBy: { orderIndex: 'asc' } } },
      });
      if (existing) return res.status(200).json({ success: true, idempotentReplay: true, data: existing, message: 'Lượt checklist đã tồn tại (idempotent).' });
    }
    if (err?.message === 'TEMPLATE_NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy mẫu checklist.' });
    if (err?.message === 'TEMPLATE_NOT_PUBLISHED') return res.status(409).json({ success: false, data: null, message: 'Chỉ sinh lượt chạy từ mẫu đã phát hành (PUBLISHED).' });
    console.error('[Checklist Generate Error]:', sanitizeForLog(String(err?.message || err)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi sinh lượt checklist.' });
  }
});

router.post('/runs/:id/start', requirePermissions('checklists.execute'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã lượt checklist không hợp lệ.' });
  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ChecklistRun" WHERE id = ${id} FOR UPDATE`;
      const run = await tx.checklistRun.findUnique({ where: { id } });
      if (!run) throw new Error('NOT_FOUND');
      if (run.status !== ChecklistRunStatus.SCHEDULED) throw new Error('INVALID_STATE');
      return tx.checklistRun.update({ where: { id }, data: { status: ChecklistRunStatus.IN_PROGRESS, startedAt: new Date() } });
    });
    return res.json({ success: true, data: updated, message: 'Đã bắt đầu thực hiện checklist.' });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy lượt checklist.' });
    return res.status(409).json({ success: false, data: null, message: 'Không thể bắt đầu lượt checklist ở trạng thái hiện tại.' });
  }
});

// PUT /runs/:id/items/:itemId
router.put('/runs/:id/items/:itemId', requirePermissions('checklists.execute'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const runId = parsePositiveInt(req.params.id);
  const itemId = parsePositiveInt(req.params.itemId);
  if (!runId || !itemId) return res.status(400).json({ success: false, data: null, message: 'Mã lượt hoặc mục checklist không hợp lệ.' });

  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ChecklistRun" WHERE id = ${runId} FOR UPDATE`;
      const run = await tx.checklistRun.findUnique({ where: { id: runId } });
      if (!run) throw new Error('NOT_FOUND');
      if (run.status === ChecklistRunStatus.REVIEWED || run.status === ChecklistRunStatus.SUBMITTED || run.status === ChecklistRunStatus.CANCELLED) {
        throw new Error(`LOCKED:${run.status}`);
      }
      const isSupervisor = hasRequestPermission(req.user!, 'checklists.review') || hasRequestPermission(req.user!, 'checklists.reopen');
      if (run.assignedUserId && run.assignedUserId !== req.user!.id && !isSupervisor) {
        throw new Error('FORBIDDEN_ASSIGNEE');
      }

      const item = await tx.checklistRunItem.findUnique({ where: { id: itemId } });
      if (!item || item.checklistRunId !== runId) throw new Error('ITEM_NOT_FOUND');

      const v = validateChecklistRunItemUpdate(item, req.body);
      if (!v.isValid || !v.parsed) throw new Error(`VALIDATION:${v.errors[0]}`);

      if (v.parsed.evidenceMediaAssetId) {
        const mediaCheck = await verifyChecklistEvidenceMedia({
          mediaAssetId: v.parsed.evidenceMediaAssetId,
          userId: req.user!.id,
          allowExistingSharedByPermission: hasRequestPermission(req.user!, 'media.view_all'),
          dbClient: tx,
        });
        if (!mediaCheck.isValid) throw new Error(`MEDIA:${mediaCheck.error}`);
      }

      if (run.status === ChecklistRunStatus.SCHEDULED) {
        await tx.checklistRun.update({ where: { id: runId }, data: { status: ChecklistRunStatus.IN_PROGRESS, startedAt: new Date() } });
      }

      return tx.checklistRunItem.update({
        where: { id: itemId },
        data: {
          result: v.parsed.result,
          notes: v.parsed.notes,
          evidenceMediaAssetId: v.parsed.evidenceMediaAssetId,
          checkedById: req.user!.id,
          checkedAt: new Date(),
        },
      });
    });
    return res.json({ success: true, data: updated, message: 'Cập nhật kết quả mục checklist thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg === 'NOT_FOUND' || msg === 'ITEM_NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy lượt hoặc mục checklist.' });
    if (msg === 'FORBIDDEN_ASSIGNEE') return res.status(403).json({ success: false, data: null, message: 'Chỉ nhân viên được phân công hoặc giám sát mới được cập nhật.' });
    if (msg.startsWith('LOCKED:')) return res.status(409).json({ success: false, data: null, message: `Checklist đã khóa ở trạng thái ${msg.slice(7)}.` });
    if (msg.startsWith('VALIDATION:') || msg.startsWith('MEDIA:')) return res.status(400).json({ success: false, data: null, message: msg.replace(/^[A-Z]+:/, '') });
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi cập nhật mục checklist.' });
  }
});

router.post('/runs/:id/submit', requirePermissions('checklists.execute'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const runId = parsePositiveInt(req.params.id);
  if (!runId) return res.status(400).json({ success: false, data: null, message: 'Mã lượt checklist không hợp lệ.' });
  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ChecklistRun" WHERE id = ${runId} FOR UPDATE`;
      const run = await tx.checklistRun.findUnique({ where: { id: runId }, include: { items: { orderBy: { orderIndex: 'asc' } } } });
      if (!run) throw new Error('NOT_FOUND');
      const check = evaluateRunSubmitEligibility(run.status, run.items);
      if (!check.eligible) throw new Error(`SUBMIT:${check.errors[0]}`);
      const out = await tx.checklistRun.update({
        where: { id: runId },
        data: {
          status: ChecklistRunStatus.SUBMITTED,
          submittedAt: new Date(),
          completionNotes: typeof req.body?.completionNotes === 'string' && req.body.completionNotes.trim() ? req.body.completionNotes.trim().slice(0, 1000) : run.completionNotes,
        },
        include: { items: { orderBy: { orderIndex: 'asc' } } },
      });
      await writeAuditLog(
        { ...buildAuditContextFromRequest(req), action: 'CHECKLIST_RUN_SUBMITTED', entityType: 'ChecklistRun', entityId: runId, severity: AuditSeverity.INFO },
        tx
      );
      return out;
    });
    return res.json({ success: true, data: updated, message: 'Đã nộp kết quả checklist chờ duyệt.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy lượt checklist.' });
    if (msg.startsWith('SUBMIT:')) return res.status(400).json({ success: false, data: null, message: msg.slice(7) });
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi nộp checklist.' });
  }
});

router.post('/runs/:id/review', requirePermissions('checklists.review'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const runId = parsePositiveInt(req.params.id);
  if (!runId) return res.status(400).json({ success: false, data: null, message: 'Mã lượt checklist không hợp lệ.' });
  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ChecklistRun" WHERE id = ${runId} FOR UPDATE`;
      const run = await tx.checklistRun.findUnique({ where: { id: runId } });
      if (!run) throw new Error('NOT_FOUND');
      if (run.status !== ChecklistRunStatus.SUBMITTED) throw new Error('INVALID_STATE');
      const out = await tx.checklistRun.update({
        where: { id: runId },
        data: { status: ChecklistRunStatus.REVIEWED, reviewedAt: new Date(), reviewedById: req.user!.id },
      });
      await writeAuditLog(
        { ...buildAuditContextFromRequest(req), action: 'CHECKLIST_RUN_REVIEWED', entityType: 'ChecklistRun', entityId: runId, severity: AuditSeverity.INFO },
        tx
      );
      return out;
    });
    return res.json({ success: true, data: updated, message: 'Đã duyệt hoàn tất checklist.' });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy lượt checklist.' });
    return res.status(409).json({ success: false, data: null, message: 'Chỉ duyệt được checklist ở trạng thái SUBMITTED.' });
  }
});

router.post('/runs/:id/reopen', requirePermissions('checklists.reopen'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const runId = parsePositiveInt(req.params.id);
  if (!runId) return res.status(400).json({ success: false, data: null, message: 'Mã lượt checklist không hợp lệ.' });
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 5) return res.status(400).json({ success: false, data: null, message: 'Mở lại checklist bắt buộc nhập lý do (tối thiểu 5 ký tự).' });
  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ChecklistRun" WHERE id = ${runId} FOR UPDATE`;
      const run = await tx.checklistRun.findUnique({ where: { id: runId } });
      if (!run) throw new Error('NOT_FOUND');
      if (run.status !== ChecklistRunStatus.REVIEWED && run.status !== ChecklistRunStatus.SUBMITTED) throw new Error('INVALID_STATE');
      const out = await tx.checklistRun.update({
        where: { id: runId },
        data: { status: ChecklistRunStatus.IN_PROGRESS, reopenReason: reason, reviewedAt: null, reviewedById: null },
      });
      await writeAuditLog(
        { ...buildAuditContextFromRequest(req), action: 'CHECKLIST_RUN_REOPENED', entityType: 'ChecklistRun', entityId: runId, severity: AuditSeverity.WARNING, reason },
        tx
      );
      return out;
    });
    return res.json({ success: true, data: updated, message: 'Đã mở lại checklist để cập nhật bổ sung.' });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy lượt checklist.' });
    return res.status(409).json({ success: false, data: null, message: 'Chỉ mở lại được checklist ở trạng thái SUBMITTED hoặc REVIEWED.' });
  }
});

export default router;
