// =========================================================================
// PHÂN HỆ KỲ KẾ TOÁN (ACCOUNTING PERIODS)
// Mounted at: /api/finance/periods
// Lifecycle: OPEN -> LOCKED -> CLOSED | reopen (LOCKED|CLOSED -> OPEN)
// Mở lại kỳ kế toán bắt buộc accounting_periods.reopen + reason >= 5 + Maker-Checker vs lockedById + CRITICAL AuditLog.
// =========================================================================

import { Request, Response, Router } from 'express';
import { AccountingPeriodStatus, AuditSeverity } from '@prisma/client';
import prisma from '../../database/prisma';
import {
  extractUser,
  requireAuth,
  requirePermissions,
} from '../../common/middleware/auth';
import { invoicesRateLimiter } from '../../common/middleware/rate-limit';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { assertMakerChecker, isValidPeriod, lockAccountingPeriodTx } from './finance.policy';

export interface PeriodTransitionOptions {
  period: string;
  user: NonNullable<Express.Request['user']>;
  reason: string | null;
  auditCtx: Record<string, any>;
  prismaClient?: any;
  /** Internal hook for deterministic concurrency tests (invoked while holding advisory lock). */
  onLockAcquired?: (tx: any, period: string) => Promise<void>;
}

export async function lockAccountingPeriod(opts: PeriodTransitionOptions) {
  const { period, user, reason, auditCtx, prismaClient = prisma, onLockAcquired } = opts;
  return prismaClient.$transaction(async (tx: any) => {
    await lockAccountingPeriodTx(tx, period);
    if (onLockAcquired) await onLockAcquired(tx, period);

    const existing = await tx.accountingPeriod.findUnique({ where: { period } });
    if (existing && existing.status === AccountingPeriodStatus.CLOSED) {
      throw new Error(`INVALID_STATE: Kỳ kế toán ${period} đã CLOSED, không thể chuyển về LOCKED.`);
    }
    if (existing && existing.status === AccountingPeriodStatus.LOCKED) {
      return existing;
    }

    const row = existing
      ? await tx.accountingPeriod.update({
          where: { period },
          data: {
            status: AccountingPeriodStatus.LOCKED,
            lockedById: user.id,
            lockedAt: new Date(),
            reason: reason ?? existing.reason,
          },
        })
      : await tx.accountingPeriod.create({
          data: {
            period,
            status: AccountingPeriodStatus.LOCKED,
            lockedById: user.id,
            lockedAt: new Date(),
            reason,
          },
        });

    await writeAuditLog(
      {
        ...auditCtx,
        action: 'ACCOUNTING_PERIOD_LOCKED',
        entityType: 'AccountingPeriod',
        entityId: period,
        severity: AuditSeverity.WARNING,
        reason,
        beforeData: { status: existing?.status ?? AccountingPeriodStatus.OPEN },
        afterData: { status: row.status, lockedById: row.lockedById },
      },
      tx
    );
    return row;
  });
}

export async function closeAccountingPeriod(opts: PeriodTransitionOptions) {
  const { period, user, reason, auditCtx, prismaClient = prisma, onLockAcquired } = opts;
  return prismaClient.$transaction(async (tx: any) => {
    await lockAccountingPeriodTx(tx, period);
    if (onLockAcquired) await onLockAcquired(tx, period);

    const existing = await tx.accountingPeriod.findUnique({ where: { period } });
    if (existing && existing.status === AccountingPeriodStatus.CLOSED) {
      return existing;
    }

    const row = existing
      ? await tx.accountingPeriod.update({
          where: { period },
          data: {
            status: AccountingPeriodStatus.CLOSED,
            lockedById: user.id,
            lockedAt: new Date(),
            reason: reason ?? existing.reason,
          },
        })
      : await tx.accountingPeriod.create({
          data: {
            period,
            status: AccountingPeriodStatus.CLOSED,
            lockedById: user.id,
            lockedAt: new Date(),
            reason,
          },
        });

    await writeAuditLog(
      {
        ...auditCtx,
        action: 'ACCOUNTING_PERIOD_CLOSED',
        entityType: 'AccountingPeriod',
        entityId: period,
        severity: AuditSeverity.CRITICAL,
        reason,
        beforeData: { status: existing?.status ?? AccountingPeriodStatus.OPEN },
        afterData: { status: row.status, lockedById: row.lockedById },
      },
      tx
    );
    return row;
  });
}

export async function reopenAccountingPeriod(
  opts: PeriodTransitionOptions & { reason: string }
) {
  const { period, user, reason, auditCtx, prismaClient = prisma, onLockAcquired } = opts;
  return prismaClient.$transaction(async (tx: any) => {
    await lockAccountingPeriodTx(tx, period);
    if (onLockAcquired) await onLockAcquired(tx, period);

    const existing = await tx.accountingPeriod.findUnique({ where: { period } });
    if (!existing) {
      throw new Error(`NOT_FOUND: Kỳ kế toán ${period} chưa từng bị khóa.`);
    }
    if (existing.status === AccountingPeriodStatus.OPEN) {
      throw new Error(`INVALID_STATE: Kỳ kế toán ${period} đang ở trạng thái OPEN.`);
    }

    await assertMakerChecker({
      createdById: existing.lockedById,
      approverUser: user,
      entityLabel: `mở lại kỳ kế toán ${period}`,
      dbClient: tx,
    });

    const row = await tx.accountingPeriod.update({
      where: { period },
      data: {
        status: AccountingPeriodStatus.OPEN,
        unlockedById: user.id,
        unlockedAt: new Date(),
        reason: reason.slice(0, 500),
      },
    });

    await writeAuditLog(
      {
        ...auditCtx,
        action: 'ACCOUNTING_PERIOD_REOPENED',
        entityType: 'AccountingPeriod',
        entityId: period,
        severity: AuditSeverity.CRITICAL,
        reason,
        beforeData: { status: existing.status, lockedById: existing.lockedById },
        afterData: { status: row.status, unlockedById: row.unlockedById },
      },
      tx
    );
    return row;
  });
}

const router = Router();
router.use(extractUser);
router.use(requireAuth);
router.use(invoicesRateLimiter);

// GET /api/finance/periods
router.get('/', requirePermissions('accounting_periods.view'), async (_req: Request, res: Response) => {
  try {
    const periods = await prisma.accountingPeriod.findMany({
      include: {
        lockedBy: { select: { id: true, fullName: true, username: true } },
        unlockedBy: { select: { id: true, fullName: true, username: true } },
      },
      orderBy: [{ period: 'desc' }],
    });
    return res.json({ success: true, data: periods, message: 'Lấy danh sách kỳ kế toán thành công.' });
  } catch (err: any) {
    console.error('[List AccountingPeriods Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải kỳ kế toán.' });
  }
});

// POST /api/finance/periods/:period/lock
router.post('/:period/lock', requirePermissions('accounting_periods.manage'), async (req: Request, res: Response) => {
  try {
    const period = String(req.params.period || '').trim();
    if (!isValidPeriod(period)) {
      return res.status(400).json({ success: false, data: null, message: 'Định dạng kỳ kế toán phải là YYYY-MM.' });
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : null;

    const auditCtx = buildAuditContextFromRequest(req);
    const result = await lockAccountingPeriod({
      period,
      user: req.user!,
      reason,
      auditCtx,
      prismaClient: prisma,
    });

    return res.json({ success: true, data: result, message: `Đã khóa kỳ kế toán ${period}.` });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('INVALID_STATE:')) return res.status(409).json({ success: false, data: null, message: msg.slice(14).trim() });
    console.error('[Lock Period Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi khóa kỳ kế toán.' });
  }
});

// POST /api/finance/periods/:period/close
router.post('/:period/close', requirePermissions('accounting_periods.manage'), async (req: Request, res: Response) => {
  try {
    const period = String(req.params.period || '').trim();
    if (!isValidPeriod(period)) {
      return res.status(400).json({ success: false, data: null, message: 'Định dạng kỳ kế toán phải là YYYY-MM.' });
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : null;

    const auditCtx = buildAuditContextFromRequest(req);
    const result = await closeAccountingPeriod({
      period,
      user: req.user!,
      reason,
      auditCtx,
      prismaClient: prisma,
    });

    return res.json({ success: true, data: result, message: `Đã chốt (CLOSE) kỳ kế toán ${period}.` });
  } catch (err: any) {
    console.error('[Close Period Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi chốt kỳ kế toán.' });
  }
});

// POST /api/finance/periods/:period/reopen
router.post('/:period/reopen', requirePermissions('accounting_periods.reopen'), async (req: Request, res: Response) => {
  try {
    const period = String(req.params.period || '').trim();
    if (!isValidPeriod(period)) {
      return res.status(400).json({ success: false, data: null, message: 'Định dạng kỳ kế toán phải là YYYY-MM.' });
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 5) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Bắt buộc nhập lý do mở lại kỳ kế toán (tối thiểu 5 ký tự).',
      });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const result = await reopenAccountingPeriod({
      period,
      user: req.user!,
      reason,
      auditCtx,
      prismaClient: prisma,
    });

    return res.json({ success: true, data: result, message: `Đã mở lại kỳ kế toán ${period}.` });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('MAKER_CHECKER_VIOLATION:')) return res.status(403).json({ success: false, data: null, message: msg.slice(24).trim() });
    if (msg.startsWith('INVALID_STATE:')) return res.status(409).json({ success: false, data: null, message: msg.slice(14).trim() });
    console.error('[Reopen Period Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi mở lại kỳ kế toán.' });
  }
});

export default router;
