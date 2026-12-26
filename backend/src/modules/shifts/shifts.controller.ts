// =========================================================================
// CONTROLLER QUẢN LÝ LỊCH CA TRỰC, ĐIỂM DANH & BÀN GIAO CA (PROMPT 7/10)
// Mounted at /api/operations/shifts
//   - Lock order: User (sorted id ASC) -> ShiftSchedule FOR UPDATE
//   - Không cho xếp trùng ca chồng thời gian (bao gồm ca qua đêm)
//   - Chỉ STAFF active & đúng phòng ban được phân ca
//   - Handover tạo bản ghi SecurityLog SHIFT_HANDOVER bất biến + AuditLog
// =========================================================================

import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import {
  AuditSeverity,
  Role,
  SecurityLogEventType,
  SecurityLogSeverity,
  ShiftAssignmentStatus,
  ShiftScheduleStatus,
  StaffDepartment,
} from '@prisma/client';
import prisma from '../../database/prisma';
import { hasRequestPermission, requireAuth, requirePermissions } from '../../common/middleware/auth';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { parsePaginationParams, parsePositiveInt } from '../../common/utils/validation';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import {
  canCheckInAssignment,
  canCheckOutAssignment,
  doShiftsOverlap,
  isShiftEditable,
  validateAssignStaffInput,
  validateCreateShiftInput,
  validateHandoverInput,
} from './shifts.validator';

const router = Router();
router.use(requireAuth);

function denyResident(req: Request, res: Response): boolean {
  if (req.user?.role === Role.RESIDENT) {
    res.status(403).json({ success: false, data: null, message: 'Cư dân không có quyền truy cập quản lý ca trực nội bộ.' });
    return true;
  }
  return false;
}

function buildHandoverLogNumber(): string {
  const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `SEC-HO-${ymd}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

// GET /api/operations/shifts
router.get('/', requirePermissions('shifts.view'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  try {
    const { page, limit, skip } = parsePaginationParams(req.query, { defaultLimit: 20, maxLimit: 100 });
    const where: any = {};
    if (typeof req.query.department === 'string' && req.query.department.trim()) {
      where.department = req.query.department.trim().toUpperCase();
    }
    if (typeof req.query.status === 'string' && req.query.status.trim()) {
      where.status = req.query.status.trim().toUpperCase();
    }
    if (typeof req.query.from === 'string' && req.query.from.trim()) {
      const fromDt = new Date(req.query.from.trim());
      if (!Number.isNaN(fromDt.getTime())) where.endsAt = { gte: fromDt };
    }
    if (typeof req.query.to === 'string' && req.query.to.trim()) {
      const toDt = new Date(req.query.to.trim());
      if (!Number.isNaN(toDt.getTime())) where.startsAt = { lte: toDt };
    }

    const [total, shifts, cfg] = await Promise.all([
      prisma.shiftSchedule.count({ where }),
      prisma.shiftSchedule.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        include: {
          assignments: {
            include: { user: { select: { id: true, fullName: true, username: true, department: true, isActive: true } } },
            orderBy: { id: 'asc' },
          },
        },
      }),
      prisma.buildingConfig.findUnique({ where: { id: 1 }, select: { timezone: true } }),
    ]);

    return res.json({
      success: true,
      data: shifts,
      meta: { timezone: cfg?.timezone || 'Asia/Ho_Chi_Minh' },
      pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
      message: 'Lấy danh sách lịch ca trực thành công.',
    });
  } catch (err: any) {
    console.error('[Shifts List Error]:', sanitizeForLog(String(err?.message || err)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải lịch ca trực.' });
  }
});

// GET /api/operations/shifts/handovers
router.get('/handovers', requirePermissions('shifts.view'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  try {
    const { page, limit, skip } = parsePaginationParams(req.query, { defaultLimit: 20, maxLimit: 100 });
    const where: any = { eventType: SecurityLogEventType.SHIFT_HANDOVER };
    if (req.query.shiftAssignmentId) {
      const saId = parsePositiveInt(req.query.shiftAssignmentId);
      if (saId) where.shiftAssignmentId = saId;
    }

    const [total, rows] = await Promise.all([
      prisma.securityLog.count({ where }),
      prisma.securityLog.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        include: {
          recordedBy: { select: { id: true, fullName: true, department: true } },
          handoverRecipient: { select: { id: true, fullName: true, department: true } },
          shiftAssignment: {
            select: {
              id: true,
              shiftSchedule: { select: { id: true, shiftCode: true, title: true, department: true, startsAt: true, endsAt: true } },
            },
          },
        },
      }),
    ]);

    return res.json({
      success: true,
      data: rows,
      pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
      message: 'Lấy lịch sử bàn giao ca thành công.',
    });
  } catch (err: any) {
    console.error('[Shifts Handovers Error]:', sanitizeForLog(String(err?.message || err)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải lịch sử bàn giao ca.' });
  }
});

// GET /api/operations/shifts/:id
router.get('/:id', requirePermissions('shifts.view'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã ca trực không hợp lệ.' });
  const shift = await prisma.shiftSchedule.findUnique({
    where: { id },
    include: {
      assignments: {
        include: {
          user: { select: { id: true, fullName: true, username: true, department: true, isActive: true } },
          securityLogs: {
            where: { eventType: SecurityLogEventType.SHIFT_HANDOVER },
            orderBy: { occurredAt: 'desc' },
          },
        },
        orderBy: { id: 'asc' },
      },
    },
  });
  if (!shift) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy ca trực.' });
  return res.json({ success: true, data: shift, message: 'Lấy chi tiết ca trực thành công.' });
});

// POST /api/operations/shifts
router.post('/', requirePermissions('shifts.manage'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const v = validateCreateShiftInput(req.body);
  if (!v.isValid || !v.parsed) {
    return res.status(400).json({ success: false, data: null, message: v.errors[0], errors: v.errors });
  }

  try {
    const shift = await prisma.$transaction(async (tx) => {
      const created = await tx.shiftSchedule.create({
        data: {
          ...v.parsed!,
          status: ShiftScheduleStatus.PLANNED,
          createdById: req.user!.id,
        },
      });
      await writeAuditLog(
        {
          ...buildAuditContextFromRequest(req),
          action: 'SHIFT_SCHEDULE_CREATED',
          entityType: 'ShiftSchedule',
          entityId: created.id,
          severity: AuditSeverity.INFO,
          afterData: { shiftCode: created.shiftCode, department: created.department, startsAt: created.startsAt, endsAt: created.endsAt },
        },
        tx
      );
      return created;
    });
    return res.status(201).json({ success: true, data: shift, message: 'Tạo lịch ca trực thành công.' });
  } catch (err: any) {
    if (err?.code === 'P2002') {
      return res.status(409).json({ success: false, data: null, message: 'Mã ca trực (shiftCode) đã tồn tại.' });
    }
    console.error('[Shift Create Error]:', sanitizeForLog(String(err?.message || err)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tạo ca trực.' });
  }
});

// PUT /api/operations/shifts/:id (chỉ PLANNED)
router.put('/:id', requirePermissions('shifts.manage'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã ca trực không hợp lệ.' });

  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ShiftSchedule" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.shiftSchedule.findUnique({ where: { id }, include: { assignments: true } });
      if (!existing) throw new Error('NOT_FOUND');
      if (!isShiftEditable(existing.status)) throw new Error('NOT_EDITABLE');

      const merged = {
        shiftCode: existing.shiftCode,
        title: req.body?.title ?? existing.title,
        department: req.body?.department ?? existing.department,
        shiftDate: req.body?.shiftDate ?? existing.shiftDate,
        startsAt: req.body?.startsAt ?? existing.startsAt,
        endsAt: req.body?.endsAt ?? existing.endsAt,
        notes: req.body?.notes !== undefined ? req.body.notes : existing.notes,
      };
      const v = validateCreateShiftInput(merged);
      if (!v.isValid || !v.parsed) throw new Error(`VALIDATION:${v.errors[0]}`);

      // Nếu đổi thời gian và đã có người phân công, khóa userId tăng dần và kiểm tra overlap
      const assignedIds = existing.assignments
        .filter((a) => a.status !== ShiftAssignmentStatus.REPLACED && a.status !== ShiftAssignmentStatus.ABSENT)
        .map((a) => a.userId)
        .sort((a, b) => a - b);

      if (assignedIds.length > 0 && v.parsed.department !== existing.department) {
        throw new Error('DEPT_CHANGE_HAS_ASSIGNMENTS');
      }
      for (const uid of assignedIds) {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${uid} FOR UPDATE`;
        const others = await tx.shiftAssignment.findMany({
          where: {
            userId: uid,
            shiftScheduleId: { not: id },
            status: { notIn: [ShiftAssignmentStatus.REPLACED, ShiftAssignmentStatus.ABSENT] },
            shiftSchedule: { status: { not: ShiftScheduleStatus.CANCELLED } },
          },
          include: { shiftSchedule: { select: { id: true, shiftCode: true, startsAt: true, endsAt: true } } },
        });
        const conflict = others.find((o) =>
          doShiftsOverlap(v.parsed!.startsAt, v.parsed!.endsAt, o.shiftSchedule.startsAt, o.shiftSchedule.endsAt)
        );
        if (conflict) throw new Error(`OVERLAP:${conflict.shiftSchedule.shiftCode}`);
      }

      const next = await tx.shiftSchedule.update({
        where: { id },
        data: {
          title: v.parsed.title,
          department: v.parsed.department,
          shiftDate: v.parsed.shiftDate,
          startsAt: v.parsed.startsAt,
          endsAt: v.parsed.endsAt,
          notes: v.parsed.notes,
          updatedById: req.user!.id,
        },
      });
      await writeAuditLog(
        {
          ...buildAuditContextFromRequest(req),
          action: 'SHIFT_SCHEDULE_UPDATED',
          entityType: 'ShiftSchedule',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { title: existing.title, startsAt: existing.startsAt, endsAt: existing.endsAt },
          afterData: { title: next.title, startsAt: next.startsAt, endsAt: next.endsAt },
        },
        tx
      );
      return next;
    });
    return res.json({ success: true, data: updated, message: 'Cập nhật lịch ca trực thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy ca trực.' });
    if (msg === 'NOT_EDITABLE') return res.status(409).json({ success: false, data: null, message: 'Chỉ được chỉnh sửa ca ở trạng thái PLANNED.' });
    if (msg === 'DEPT_CHANGE_HAS_ASSIGNMENTS') return res.status(409).json({ success: false, data: null, message: 'Không thể đổi phòng ban khi ca đã có nhân viên phân công.' });
    if (msg.startsWith('VALIDATION:')) return res.status(400).json({ success: false, data: null, message: msg.slice(11) });
    if (msg.startsWith('OVERLAP:')) return res.status(409).json({ success: false, data: null, message: `Xung đột lịch trực với ca ${msg.slice(8)}.` });
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi cập nhật ca trực.' });
  }
});

// POST /api/operations/shifts/:id/cancel
router.post('/:id/cancel', requirePermissions('shifts.manage'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã ca trực không hợp lệ.' });
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 3) return res.status(400).json({ success: false, data: null, message: 'Cần nhập lý do hủy ca (tối thiểu 3 ký tự).' });

  try {
    const cancelled = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ShiftSchedule" WHERE id = ${id} FOR UPDATE`;
      const shift = await tx.shiftSchedule.findUnique({ where: { id } });
      if (!shift) throw new Error('NOT_FOUND');
      if (shift.status === ShiftScheduleStatus.COMPLETED || shift.status === ShiftScheduleStatus.CANCELLED) {
        throw new Error('INVALID_STATUS');
      }
      const next = await tx.shiftSchedule.update({
        where: { id },
        data: { status: ShiftScheduleStatus.CANCELLED, notes: [shift.notes, `Hủy ca: ${reason}`].filter(Boolean).join('\n'), updatedById: req.user!.id },
      });
      await writeAuditLog(
        { ...buildAuditContextFromRequest(req), action: 'SHIFT_SCHEDULE_CANCELLED', entityType: 'ShiftSchedule', entityId: id, severity: AuditSeverity.WARNING, reason },
        tx
      );
      return next;
    });
    return res.json({ success: true, data: cancelled, message: 'Đã hủy ca trực.' });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy ca trực.' });
    if (err?.message === 'INVALID_STATUS') return res.status(409).json({ success: false, data: null, message: 'Không thể hủy ca đã hoàn thành hoặc đã hủy.' });
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi hủy ca.' });
  }
});

// POST /api/operations/shifts/:id/assignments
// Lock order: User (sorted ASC) -> ShiftSchedule FOR UPDATE (chống deadlock & chống xếp trùng đồng thời)
router.post('/:id/assignments', requirePermissions('shifts.assign'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const shiftId = parsePositiveInt(req.params.id);
  if (!shiftId) return res.status(400).json({ success: false, data: null, message: 'Mã ca trực không hợp lệ.' });
  const v = validateAssignStaffInput(req.body);
  if (!v.isValid || !v.parsed) return res.status(400).json({ success: false, data: null, message: v.errors[0], errors: v.errors });

  try {
    const created = await prisma.$transaction(async (tx) => {
      // 1. Lock ALL candidate users in strictly ascending id order
      for (const uid of v.parsed!.userIds) {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${uid} FOR UPDATE`;
      }
      // 2. Lock target ShiftSchedule
      await tx.$queryRaw`SELECT id FROM "ShiftSchedule" WHERE id = ${shiftId} FOR UPDATE`;

      const shift = await tx.shiftSchedule.findUnique({ where: { id: shiftId } });
      if (!shift) throw new Error('SHIFT_NOT_FOUND');
      if (shift.status === ShiftScheduleStatus.COMPLETED || shift.status === ShiftScheduleStatus.CANCELLED) {
        throw new Error('SHIFT_CLOSED');
      }

      const users = await tx.user.findMany({
        where: { id: { in: v.parsed!.userIds } },
        select: { id: true, fullName: true, role: true, department: true, isActive: true },
      });
      if (users.length !== v.parsed!.userIds.length) throw new Error('USER_NOT_FOUND');

      const results = [];
      for (const u of users) {
        if (!u.isActive) throw new Error(`USER_INACTIVE:${u.id}`);
        if (u.role !== Role.STAFF || !u.department || u.department === StaffDepartment.UNASSIGNED) {
          throw new Error(`USER_NOT_STAFF:${u.id}`);
        }
        if (u.department !== shift.department) {
          throw new Error(`DEPT_MISMATCH:${u.department}!=${shift.department}`);
        }

        const existingSame = await tx.shiftAssignment.findUnique({
          where: { shiftScheduleId_userId: { shiftScheduleId: shiftId, userId: u.id } },
        });
        if (existingSame) throw new Error(`ALREADY_ASSIGNED:${u.id}`);

        const existingOthers = await tx.shiftAssignment.findMany({
          where: {
            userId: u.id,
            status: { notIn: [ShiftAssignmentStatus.REPLACED, ShiftAssignmentStatus.ABSENT] },
            shiftSchedule: { status: { not: ShiftScheduleStatus.CANCELLED } },
          },
          include: { shiftSchedule: { select: { id: true, shiftCode: true, startsAt: true, endsAt: true } } },
        });
        const conflict = existingOthers.find((o) =>
          doShiftsOverlap(shift.startsAt, shift.endsAt, o.shiftSchedule.startsAt, o.shiftSchedule.endsAt)
        );
        if (conflict) throw new Error(`SHIFT_OVERLAP:${u.id}:${conflict.shiftSchedule.shiftCode}`);

        const assignment = await tx.shiftAssignment.create({
          data: {
            shiftScheduleId: shiftId,
            userId: u.id,
            assignedRole: v.parsed!.assignedRole,
            status: ShiftAssignmentStatus.ASSIGNED,
            notes: v.parsed!.notes,
          },
          include: { user: { select: { id: true, fullName: true, username: true, department: true } } },
        });
        await writeAuditLog(
          {
            ...buildAuditContextFromRequest(req),
            action: 'SHIFT_STAFF_ASSIGNED',
            entityType: 'ShiftAssignment',
            entityId: assignment.id,
            severity: AuditSeverity.INFO,
            afterData: { shiftScheduleId: shiftId, shiftCode: shift.shiftCode, userId: u.id, assignedRole: assignment.assignedRole },
          },
          tx
        );
        results.push(assignment);
      }
      return results;
    });

    return res.status(201).json({ success: true, data: created, message: 'Phân công nhân sự ca trực thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg === 'SHIFT_NOT_FOUND' || msg === 'USER_NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy ca trực hoặc nhân viên.' });
    if (msg === 'SHIFT_CLOSED') return res.status(409).json({ success: false, data: null, message: 'Không thể phân công vào ca đã hoàn thành hoặc đã hủy.' });
    if (msg.startsWith('USER_INACTIVE:')) return res.status(400).json({ success: false, data: null, message: 'Không thể phân ca cho nhân viên đã bị vô hiệu hóa.' });
    if (msg.startsWith('USER_NOT_STAFF:')) return res.status(400).json({ success: false, data: null, message: 'Chỉ tài khoản STAFF đã phân phòng ban mới được xếp ca trực.' });
    if (msg.startsWith('DEPT_MISMATCH:')) return res.status(400).json({ success: false, data: null, message: 'Phòng ban nhân viên không khớp với phòng ban của ca trực.' });
    if (msg.startsWith('ALREADY_ASSIGNED:') || err?.code === 'P2002') return res.status(409).json({ success: false, data: null, message: 'Nhân viên đã được phân công vào ca trực này.' });
    if (msg.startsWith('SHIFT_OVERLAP:')) return res.status(409).json({ success: false, data: null, message: `Nhân viên bị trùng thời gian với ca ${msg.split(':')[2]}.` });
    console.error('[Shift Assign Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi phân công ca trực.' });
  }
});

// DELETE /api/operations/shifts/:id/assignments/:assignmentId
router.delete('/:id/assignments/:assignmentId', requirePermissions('shifts.assign'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const shiftId = parsePositiveInt(req.params.id);
  const assignmentId = parsePositiveInt(req.params.assignmentId);
  if (!shiftId || !assignmentId) return res.status(400).json({ success: false, data: null, message: 'Mã ca hoặc phân công không hợp lệ.' });

  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ShiftSchedule" WHERE id = ${shiftId} FOR UPDATE`;
      const shift = await tx.shiftSchedule.findUnique({ where: { id: shiftId } });
      if (!shift) throw new Error('NOT_FOUND');
      if (shift.status !== ShiftScheduleStatus.PLANNED) throw new Error('SHIFT_STARTED');
      const assignment = await tx.shiftAssignment.findUnique({ where: { id: assignmentId } });
      if (!assignment || assignment.shiftScheduleId !== shiftId) throw new Error('NOT_FOUND');
      if (assignment.status !== ShiftAssignmentStatus.ASSIGNED || assignment.checkedInAt) throw new Error('ALREADY_ATTENDED');
      await tx.shiftAssignment.delete({ where: { id: assignmentId } });
      await writeAuditLog(
        { ...buildAuditContextFromRequest(req), action: 'SHIFT_ASSIGNMENT_REMOVED', entityType: 'ShiftAssignment', entityId: assignmentId, severity: AuditSeverity.WARNING, beforeData: { shiftScheduleId: shiftId, userId: assignment.userId } },
        tx
      );
    });
    return res.json({ success: true, data: null, message: 'Đã gỡ phân công nhân viên khỏi ca trực.' });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy phân công.' });
    if (err?.message === 'SHIFT_STARTED' || err?.message === 'ALREADY_ATTENDED') {
      return res.status(409).json({ success: false, data: null, message: 'Không thể xóa phân công khi ca đã bắt đầu hoặc đã điểm danh.' });
    }
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi gỡ phân công.' });
  }
});

// POST /api/operations/shifts/:id/check-in
router.post('/:id/check-in', requirePermissions('shifts.check_in'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const shiftId = parsePositiveInt(req.params.id);
  if (!shiftId) return res.status(400).json({ success: false, data: null, message: 'Mã ca trực không hợp lệ.' });

  const requestedUserId = req.body?.userId !== undefined ? parsePositiveInt(req.body.userId) : req.user!.id;
  if (!requestedUserId) return res.status(400).json({ success: false, data: null, message: 'userId không hợp lệ.' });
  const isOverride = requestedUserId !== req.user!.id;
  const overrideReason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (isOverride) {
    if (!hasRequestPermission(req.user!, 'shifts.override_attendance')) {
      return res.status(403).json({ success: false, data: null, message: 'Bạn không có quyền điểm danh hộ nhân viên khác.' });
    }
    if (overrideReason.length < 3) {
      return res.status(400).json({ success: false, data: null, message: 'Điểm danh hộ (override) bắt buộc nhập lý do tối thiểu 3 ký tự.' });
    }
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ShiftSchedule" WHERE id = ${shiftId} FOR UPDATE`;
      const shift = await tx.shiftSchedule.findUnique({ where: { id: shiftId } });
      if (!shift) throw new Error('NOT_FOUND');
      const assignment = await tx.shiftAssignment.findUnique({
        where: { shiftScheduleId_userId: { shiftScheduleId: shiftId, userId: requestedUserId } },
      });
      if (!assignment) throw new Error('NOT_ASSIGNED');
      if (assignment.status === ShiftAssignmentStatus.CHECKED_IN && assignment.checkedInAt) {
        if (typeof req.headers['idempotency-key'] === 'string' && req.headers['idempotency-key'].trim()) {
          return { assignment, replayed: true };
        }
        throw new Error('ALREADY_CHECKED_IN');
      }
      if (!canCheckInAssignment(shift.status, assignment.status)) throw new Error('INVALID_STATE');

      const now = new Date();
      const updated = await tx.shiftAssignment.update({
        where: { id: assignment.id },
        data: {
          status: ShiftAssignmentStatus.CHECKED_IN,
          checkedInAt: now,
          checkInById: req.user!.id,
          overrideReason: isOverride ? overrideReason : assignment.overrideReason,
          notes: typeof req.body?.notes === 'string' && req.body.notes.trim() ? req.body.notes.trim().slice(0, 500) : assignment.notes,
        },
      });
      if (shift.status === ShiftScheduleStatus.PLANNED) {
        await tx.shiftSchedule.update({ where: { id: shiftId }, data: { status: ShiftScheduleStatus.IN_PROGRESS } });
      }
      await writeAuditLog(
        {
          ...buildAuditContextFromRequest(req),
          action: isOverride ? 'SHIFT_CHECK_IN_OVERRIDE' : 'SHIFT_CHECK_IN',
          entityType: 'ShiftAssignment',
          entityId: assignment.id,
          severity: isOverride ? AuditSeverity.WARNING : AuditSeverity.INFO,
          reason: isOverride ? overrideReason : null,
          afterData: { shiftScheduleId: shiftId, userId: requestedUserId, checkedInAt: now.toISOString() },
        },
        tx
      );
      return { assignment: updated, replayed: false };
    });

    return res.status(result.replayed ? 200 : 200).json({
      success: true,
      idempotentReplay: result.replayed,
      data: result.assignment,
      message: result.replayed ? 'Đã điểm danh vào ca trước đó (idempotent).' : 'Điểm danh vào ca thành công.',
    });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg === 'NOT_FOUND' || msg === 'NOT_ASSIGNED') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy ca trực hoặc phân công của nhân viên.' });
    if (msg === 'ALREADY_CHECKED_IN') return res.status(409).json({ success: false, data: null, message: 'Nhân viên đã điểm danh vào ca này rồi.' });
    if (msg === 'INVALID_STATE') return res.status(409).json({ success: false, data: null, message: 'Trạng thái ca trực không cho phép check-in.' });
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi check-in ca trực.' });
  }
});

// POST /api/operations/shifts/:id/check-out
router.post('/:id/check-out', requirePermissions('shifts.check_out'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const shiftId = parsePositiveInt(req.params.id);
  if (!shiftId) return res.status(400).json({ success: false, data: null, message: 'Mã ca trực không hợp lệ.' });

  const requestedUserId = req.body?.userId !== undefined ? parsePositiveInt(req.body.userId) : req.user!.id;
  if (!requestedUserId) return res.status(400).json({ success: false, data: null, message: 'userId không hợp lệ.' });
  const isOverride = requestedUserId !== req.user!.id;
  const overrideReason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (isOverride) {
    if (!hasRequestPermission(req.user!, 'shifts.override_attendance')) {
      return res.status(403).json({ success: false, data: null, message: 'Bạn không có quyền check-out hộ nhân viên khác.' });
    }
    if (overrideReason.length < 3) {
      return res.status(400).json({ success: false, data: null, message: 'Check-out hộ (override) bắt buộc nhập lý do tối thiểu 3 ký tự.' });
    }
  }

  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ShiftSchedule" WHERE id = ${shiftId} FOR UPDATE`;
      const shift = await tx.shiftSchedule.findUnique({ where: { id: shiftId }, include: { assignments: true } });
      if (!shift) throw new Error('NOT_FOUND');
      const assignment = shift.assignments.find((a) => a.userId === requestedUserId);
      if (!assignment) throw new Error('NOT_ASSIGNED');
      if (assignment.status === ShiftAssignmentStatus.CHECKED_OUT) throw new Error('ALREADY_CHECKED_OUT');
      if (!canCheckOutAssignment(shift.status, assignment.status, assignment.checkedInAt)) {
        throw new Error('CHECK_IN_REQUIRED');
      }

      const now = new Date();
      const out = await tx.shiftAssignment.update({
        where: { id: assignment.id },
        data: {
          status: ShiftAssignmentStatus.CHECKED_OUT,
          checkedOutAt: now,
          checkOutById: req.user!.id,
          overrideReason: isOverride ? overrideReason : assignment.overrideReason,
        },
      });
      await writeAuditLog(
        {
          ...buildAuditContextFromRequest(req),
          action: isOverride ? 'SHIFT_CHECK_OUT_OVERRIDE' : 'SHIFT_CHECK_OUT',
          entityType: 'ShiftAssignment',
          entityId: assignment.id,
          severity: isOverride ? AuditSeverity.WARNING : AuditSeverity.INFO,
          reason: isOverride ? overrideReason : null,
          afterData: { shiftScheduleId: shiftId, userId: requestedUserId, checkedOutAt: now.toISOString() },
        },
        tx
      );
      return out;
    });
    return res.json({ success: true, data: updated, message: 'Điểm danh ra ca thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg === 'NOT_FOUND' || msg === 'NOT_ASSIGNED') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy ca trực hoặc phân công.' });
    if (msg === 'ALREADY_CHECKED_OUT') return res.status(409).json({ success: false, data: null, message: 'Nhân viên đã check-out ca này rồi.' });
    if (msg === 'CHECK_IN_REQUIRED') return res.status(409).json({ success: false, data: null, message: 'Không thể check-out trước khi check-in.' });
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi check-out ca trực.' });
  }
});

// POST /api/operations/shifts/:id/handover
router.post('/:id/handover', requirePermissions('shifts.handover'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const shiftId = parsePositiveInt(req.params.id);
  if (!shiftId) return res.status(400).json({ success: false, data: null, message: 'Mã ca trực không hợp lệ.' });
  const v = validateHandoverInput(req.body);
  if (!v.isValid || !v.parsed) return res.status(400).json({ success: false, data: null, message: v.errors[0], errors: v.errors });

  if (v.parsed.recipientId === req.user!.id) {
    return res.status(400).json({ success: false, data: null, message: 'Không thể tự bàn giao ca cho chính mình.' });
  }

  try {
    const log = await prisma.$transaction(async (tx) => {
      const senderAssignment = await tx.shiftAssignment.findUnique({
        where: { shiftScheduleId_userId: { shiftScheduleId: shiftId, userId: req.user!.id } },
      });
      if (!senderAssignment) throw new Error('NOT_ASSIGNED');

      const recipient = await tx.user.findUnique({
        where: { id: v.parsed!.recipientId },
        select: { id: true, role: true, isActive: true, fullName: true, department: true },
      });
      if (!recipient || !recipient.isActive || recipient.role !== Role.STAFF) {
        throw new Error('INVALID_RECIPIENT');
      }

      const fullDesc = [v.parsed!.summary, v.parsed!.pendingItems ? `Tồn đọng: ${v.parsed!.pendingItems}` : null]
        .filter(Boolean)
        .join('\n');

      const createdLog = await tx.securityLog.create({
        data: {
          logNumber: buildHandoverLogNumber(),
          eventType: SecurityLogEventType.SHIFT_HANDOVER,
          severity: SecurityLogSeverity.INFO,
          occurredAt: new Date(),
          location: v.parsed!.location,
          description: fullDesc,
          shiftAssignmentId: senderAssignment.id,
          handoverRecipientId: recipient.id,
          recordedById: req.user!.id,
        },
        include: {
          recordedBy: { select: { id: true, fullName: true, department: true } },
          handoverRecipient: { select: { id: true, fullName: true, department: true } },
        },
      });
      await writeAuditLog(
        {
          ...buildAuditContextFromRequest(req),
          action: 'SHIFT_HANDOVER_RECORDED',
          entityType: 'SecurityLog',
          entityId: createdLog.id,
          severity: AuditSeverity.INFO,
          afterData: { shiftScheduleId: shiftId, shiftAssignmentId: senderAssignment.id, recipientId: recipient.id },
        },
        tx
      );
      return createdLog;
    });
    return res.status(201).json({ success: true, data: log, message: 'Ghi nhận bàn giao ca thành công.' });
  } catch (err: any) {
    if (err?.message === 'NOT_ASSIGNED') return res.status(403).json({ success: false, data: null, message: 'Bạn không thuộc ca trực này nên không thể bàn giao.' });
    if (err?.message === 'INVALID_RECIPIENT') return res.status(400).json({ success: false, data: null, message: 'Người nhận bàn giao phải là nhân viên STAFF đang hoạt động.' });
    console.error('[Shift Handover Error]:', sanitizeForLog(String(err?.message || err)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi bàn giao ca.' });
  }
});

export default router;
