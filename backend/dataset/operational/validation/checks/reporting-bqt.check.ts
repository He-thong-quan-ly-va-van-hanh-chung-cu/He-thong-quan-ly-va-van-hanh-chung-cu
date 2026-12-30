// =========================================================================
// KIỂM TRA TOÀN VẸN DATASET REPORTING, EXPORT & BQT (PROMPT 9/10)
// =========================================================================

import {
  ExpenseVoucherStatus,
  InvoiceWorkflowStatus,
  PaymentReversalStatus,
  Prisma,
  TicketStatus,
} from '@prisma/client';
import { neutralizeCsvFormula } from '../../../../src/modules/reports/export-csv';
import { ReportingBqtDataset } from '../../seed/generators/reporting-bqt.generator';

export interface ReportingBqtCheckResult {
  passed: boolean;
  errors: string[];
  summary: {
    issuedReceivable: string;
    netCashCollected: string;
    slaEvaluated: number;
    slaSkipped: number;
    pendingBqtCount: number;
  };
}

export function checkReportingBqtIntegrity(ds: ReportingBqtDataset): ReportingBqtCheckResult {
  const errors: string[] = [];
  let issuedReceivable = new Prisma.Decimal('0.00');
  let netCashCollected = new Prisma.Decimal('0.00');
  const seenInvCodes = new Set<string>();
  const seenBuckets = new Set<string>();
  const DAY_MS = 24 * 60 * 60 * 1000;
  const cutStart = Date.UTC(
    ds.cutoffDate.getUTCFullYear(),
    ds.cutoffDate.getUTCMonth(),
    ds.cutoffDate.getUTCDate()
  );

  for (const inv of ds.invoices) {
    if (seenInvCodes.has(inv.code)) {
      errors.push(`Trùng mã hóa đơn fixture: ${inv.code}`);
    }
    seenInvCodes.add(inv.code);

    if (inv.totalAmount.lt(0) || inv.paidAmount.lt(0)) {
      errors.push(`Hóa đơn ${inv.code} có số tiền âm.`);
    }

    let invNetPaid = new Prisma.Decimal('0.00');
    for (const p of inv.payments) {
      invNetPaid = invNetPaid.plus(p.amount);
      for (const rev of p.reversals) {
        if (rev.status === PaymentReversalStatus.POSTED) {
          if (!rev.postedAt) errors.push(`PaymentReversal POSTED của ${p.code} thiếu postedAt.`);
          invNetPaid = invNetPaid.minus(rev.amount);
        }
      }
    }
    if (!invNetPaid.eq(inv.paidAmount)) {
      errors.push(`Hóa đơn ${inv.code} lệch paidAmount (${inv.paidAmount.toFixed(2)}) so với Payment - POSTED Reversal (${invNetPaid.toFixed(2)}).`);
    }

    if (inv.workflowStatus === InvoiceWorkflowStatus.ISSUED) {
      issuedReceivable = issuedReceivable.plus(inv.totalAmount);
      netCashCollected = netCashCollected.plus(invNetPaid);
      const outstanding = inv.totalAmount.minus(invNetPaid);
      if (outstanding.gt(0)) {
        const dueStart = Date.UTC(inv.dueDate.getUTCFullYear(), inv.dueDate.getUTCMonth(), inv.dueDate.getUTCDate());
        const overdueDays = Math.floor((cutStart - dueStart) / DAY_MS);
        if (overdueDays <= 0) seenBuckets.add('notDue');
        else if (overdueDays <= 30) seenBuckets.add('d1_30');
        else if (overdueDays <= 60) seenBuckets.add('d31_60');
        else if (overdueDays <= 90) seenBuckets.add('d61_90');
        else seenBuckets.add('over90');
      }
    }
  }

  for (const requiredBucket of ['notDue', 'd1_30', 'd31_60', 'd61_90', 'over90']) {
    if (!seenBuckets.has(requiredBucket)) {
      errors.push(`Thiếu bucket tuổi nợ bắt buộc: ${requiredBucket}`);
    }
  }

  let slaEvaluated = 0;
  let slaSkipped = 0;
  for (const t of ds.tickets) {
    if (t.status === TicketStatus.CANCELLED && t.completedAt !== null) {
      errors.push(`Ticket CANCELLED ${t.code} không được có completedAt.`);
    }
    if (t.status === TicketStatus.CANCELLED) continue;
    if (!t.slaDueAt) slaSkipped += 1;
    else slaEvaluated += 1;
  }

  for (const item of ds.inventoryItems) {
    if (item.quantityOnHand.lt(0)) {
      errors.push(`Vật tư ${item.sku} tồn kho âm (${item.quantityOnHand.toFixed(3)}).`);
    }
    if (item.minimumStock.lt(0)) {
      errors.push(`Vật tư ${item.sku} minimumStock âm.`);
    }
  }

  let pendingBqtCount = 0;
  for (const v of ds.expenseVouchers) {
    if (v.payeePhone !== null) {
      errors.push(`Phiếu chi ${v.voucherNumber} chứa payeePhone (cấm PII thật).`);
    }
    if (!v.payeeEmail.endsWith('@example.invalid')) {
      errors.push(`Phiếu chi ${v.voucherNumber} phải dùng email @example.invalid.`);
    }
    if (v.approvedById !== null && v.approvedById === v.createdById) {
      errors.push(`Phiếu chi ${v.voucherNumber} vi phạm Maker-Checker (self-approval).`);
    }
    if (v.status === ExpenseVoucherStatus.PENDING_BQT_APPROVAL) {
      pendingBqtCount += 1;
      if (v.amount.lte(ds.expenseThreshold)) {
        errors.push(`Phiếu chi ${v.voucherNumber} ở PENDING_BQT_APPROVAL nhưng không vượt ngưỡng.`);
      }
    }
  }

  for (const sample of ds.formulaInjectionSamples) {
    const neutralized = neutralizeCsvFormula(sample, false);
    if (!neutralized.startsWith("'")) {
      errors.push(`Mẫu CSV formula injection không được trung hòa: ${JSON.stringify(sample)}`);
    }
  }

  return {
    passed: errors.length === 0,
    errors,
    summary: {
      issuedReceivable: issuedReceivable.toFixed(2),
      netCashCollected: netCashCollected.toFixed(2),
      slaEvaluated,
      slaSkipped,
      pendingBqtCount,
    },
  };
}
