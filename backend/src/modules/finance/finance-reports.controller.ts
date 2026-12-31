// =========================================================================
// PHÂN HỆ BÁO CÁO TÀI CHÍNH & TUỔI NỢ (FINANCE SUMMARY & DEBT AGING)
// Mounted at: /api/finance
// =========================================================================

import { Request, Response, Router } from 'express';
import {
  ExpenseVoucherStatus,
  InvoiceStatus,
  InvoiceWorkflowStatus,
  Prisma,
} from '@prisma/client';
import prisma from '../../database/prisma';
import {
  extractUser,
  hasRequestPermission,
  requireAuth,
  requirePermissions,
} from '../../common/middleware/auth';
import { invoicesRateLimiter } from '../../common/middleware/rate-limit';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { isValidPeriod } from './finance.policy';

const router = Router();
router.use(extractUser);
router.use(requireAuth);
router.use(invoicesRateLimiter);

// GET /api/finance/summary?period=YYYY-MM
router.get('/summary', requirePermissions('invoices.view_all'), async (req: Request, res: Response) => {
  try {
    const period = typeof req.query.period === 'string' && isValidPeriod(req.query.period)
      ? req.query.period.trim()
      : null;

    const invoiceWhere: Prisma.InvoiceWhereInput = {
      workflowStatus: InvoiceWorkflowStatus.ISSUED,
      ...(period ? { month: period } : {}),
    };
    const expenseWhere: Prisma.ExpenseVoucherWhereInput = {
      ...(period ? { period } : {}),
    };

    const [
      issuedAgg,
      unpaidCount,
      draftInvoiceCount,
      pendingApprovalInvoiceCount,
      paidExpenseAgg,
      approvedExpenseAgg,
      pendingExpenseCount,
      pendingAdjustmentCount,
      pendingReversalCount,
      pendingReadingCount,
    ] = await Promise.all([
      prisma.invoice.aggregate({
        where: invoiceWhere,
        _sum: { totalAmount: true, paidAmount: true },
        _count: { id: true },
      }),
      prisma.invoice.count({
        where: {
          ...invoiceWhere,
          status: { in: [InvoiceStatus.UNPAID, InvoiceStatus.PARTIALLY_PAID] },
        },
      }),
      prisma.invoice.count({
        where: { workflowStatus: InvoiceWorkflowStatus.DRAFT, ...(period ? { month: period } : {}) },
      }),
      prisma.invoice.count({
        where: { workflowStatus: InvoiceWorkflowStatus.PENDING_APPROVAL, ...(period ? { month: period } : {}) },
      }),
      prisma.expenseVoucher.aggregate({
        where: { ...expenseWhere, status: ExpenseVoucherStatus.PAID },
        _sum: { amount: true },
      }),
      prisma.expenseVoucher.aggregate({
        where: { ...expenseWhere, status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID] } },
        _sum: { amount: true },
      }),
      prisma.expenseVoucher.count({
        where: {
          ...expenseWhere,
          status: {
            in: [
              ExpenseVoucherStatus.PENDING_APPROVAL,
              ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL,
              ExpenseVoucherStatus.PENDING_BQT_APPROVAL,
            ],
          },
        },
      }),
      prisma.invoiceAdjustment.count({ where: { status: 'PENDING_APPROVAL' } }),
      prisma.paymentReversal.count({ where: { status: 'PENDING_APPROVAL' } }),
      prisma.utilityReading.count({ where: { status: 'PENDING_APPROVAL' } }),
    ]);

    const totalReceivable = new Prisma.Decimal(issuedAgg._sum.totalAmount || 0);
    const totalCollected = new Prisma.Decimal(issuedAgg._sum.paidAmount || 0);
    const totalOutstanding = Prisma.Decimal.max(new Prisma.Decimal(0), totalReceivable.minus(totalCollected));
    const totalPaidExpense = new Prisma.Decimal(paidExpenseAgg._sum.amount || 0);
    const totalCommittedExpense = new Prisma.Decimal(approvedExpenseAgg._sum.amount || 0);
    const netCashflow = totalCollected.minus(totalPaidExpense);

    return res.json({
      success: true,
      data: {
        period,
        issuedInvoiceCount: issuedAgg._count.id,
        unpaidInvoiceCount: unpaidCount,
        draftInvoiceCount,
        pendingApprovalInvoiceCount,
        totalReceivable: totalReceivable.toFixed(2),
        totalCollected: totalCollected.toFixed(2),
        totalOutstanding: totalOutstanding.toFixed(2),
        totalPaidExpense: totalPaidExpense.toFixed(2),
        totalCommittedExpense: totalCommittedExpense.toFixed(2),
        netCashflow: netCashflow.toFixed(2),
        pendingQueues: {
          invoices: pendingApprovalInvoiceCount,
          expenses: pendingExpenseCount,
          adjustments: pendingAdjustmentCount,
          reversals: pendingReversalCount,
          utilityReadings: pendingReadingCount,
        },
      },
      message: 'Lấy báo cáo tổng quan tài chính thành công.',
    });
  } catch (err: any) {
    console.error('[Finance Summary Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tổng hợp báo cáo tài chính.' });
  }
});

// GET /api/finance/debt (Aging buckets: 0-30, 31-60, 61-90, >90 days)
router.get('/debt', requirePermissions('invoices.view_all'), async (req: Request, res: Response) => {
  try {
    const canViewContact = hasRequestPermission(req.user, 'residents.view_contact');
    const now = new Date();

    const unpaidInvoices = await prisma.invoice.findMany({
      where: {
        workflowStatus: InvoiceWorkflowStatus.ISSUED,
        status: { in: [InvoiceStatus.UNPAID, InvoiceStatus.PARTIALLY_PAID] },
      },
      include: {
        room: {
          select: {
            id: true,
            roomNumber: true,
            floor: true,
            users: {
              where: { role: 'RESIDENT', isActive: true, isApproved: true },
              select: {
                id: true,
                fullName: true,
                ...(canViewContact ? { phone: true, email: true } : {}),
              },
              take: 1,
            },
          },
        },
      },
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
    });

    const buckets = {
      current: new Prisma.Decimal(0),
      d0_30: new Prisma.Decimal(0),
      d31_60: new Prisma.Decimal(0),
      d61_90: new Prisma.Decimal(0),
      over90: new Prisma.Decimal(0),
    };

    const items = unpaidInvoices.map((inv) => {
      const remaining = Prisma.Decimal.max(
        new Prisma.Decimal(0),
        new Prisma.Decimal(inv.totalAmount).minus(new Prisma.Decimal(inv.paidAmount))
      );
      const due = inv.dueDate ? new Date(inv.dueDate) : null;
      const daysOverdue = due ? Math.max(0, Math.floor((now.getTime() - due.getTime()) / (1000 * 60 * 60 * 24))) : 0;

      let bucket: 'CURRENT' | '0_30' | '31_60' | '61_90' | 'OVER_90' = 'CURRENT';
      if (!due || due.getTime() >= now.getTime()) {
        bucket = 'CURRENT';
        buckets.current = buckets.current.plus(remaining);
      } else if (daysOverdue <= 30) {
        bucket = '0_30';
        buckets.d0_30 = buckets.d0_30.plus(remaining);
      } else if (daysOverdue <= 60) {
        bucket = '31_60';
        buckets.d31_60 = buckets.d31_60.plus(remaining);
      } else if (daysOverdue <= 90) {
        bucket = '61_90';
        buckets.d61_90 = buckets.d61_90.plus(remaining);
      } else {
        bucket = 'OVER_90';
        buckets.over90 = buckets.over90.plus(remaining);
      }

      const primaryResident = inv.room.users[0] || null;
      return {
        invoiceId: inv.id,
        roomId: inv.roomId,
        roomNumber: inv.room.roomNumber,
        floor: inv.room.floor,
        month: inv.month,
        invoiceKind: inv.invoiceKind,
        status: inv.status,
        totalAmount: new Prisma.Decimal(inv.totalAmount).toFixed(2),
        paidAmount: new Prisma.Decimal(inv.paidAmount).toFixed(2),
        remainingAmount: remaining.toFixed(2),
        dueDate: inv.dueDate,
        daysOverdue,
        bucket,
        resident: primaryResident
          ? {
              id: primaryResident.id,
              fullName: primaryResident.fullName,
              ...(canViewContact
                ? { phone: (primaryResident as any).phone ?? null, email: (primaryResident as any).email ?? null }
                : {}),
            }
          : null,
      };
    });

    const totalOutstanding = buckets.current
      .plus(buckets.d0_30)
      .plus(buckets.d31_60)
      .plus(buckets.d61_90)
      .plus(buckets.over90);

    return res.json({
      success: true,
      data: {
        canViewContact,
        totalOutstanding: totalOutstanding.toFixed(2),
        buckets: {
          current: buckets.current.toFixed(2),
          d0_30: buckets.d0_30.toFixed(2),
          d31_60: buckets.d31_60.toFixed(2),
          d61_90: buckets.d61_90.toFixed(2),
          over90: buckets.over90.toFixed(2),
        },
        items,
      },
      message: 'Lấy báo cáo công nợ & tuổi nợ thành công.',
    });
  } catch (err: any) {
    console.error('[Finance Debt Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải báo cáo công nợ.' });
  }
});

export default router;
