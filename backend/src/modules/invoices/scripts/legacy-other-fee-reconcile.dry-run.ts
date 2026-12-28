// =========================================================================
// READ-ONLY DRY-RUN SCRIPT: ĐỐI SOÁT HÓA ĐƠN LỊCH SỬ (otherFee & SỐ LẺ VND)
// Chạy thủ công: npx ts-node src/modules/invoices/scripts/legacy-other-fee-reconcile.dry-run.ts
// TUYỆT ĐỐI KHÔNG GHI HOẶC SỬA DỮ LIỆU TRONG DATABASE.
// =========================================================================
import { Prisma } from '@prisma/client';
import prisma from '../../../database/prisma';

async function main() {
  const invoices = await prisma.invoice.findMany({
    orderBy: [{ month: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      roomId: true,
      month: true,
      invoiceKind: true,
      workflowStatus: true,
      status: true,
      managementFee: true,
      parkingFee: true,
      waterFee: true,
      electricFee: true,
      repairFee: true,
      otherFee: true,
      adjustmentTotal: true,
      totalAmount: true,
      paidAmount: true,
      room: { select: { roomNumber: true } },
    },
  });

  const legacyOtherFeeRows = invoices.filter((inv) => new Prisma.Decimal(inv.otherFee).gt(0));
  const fractionalRows = invoices.filter((inv) => {
    const rem = Prisma.Decimal.max(
      new Prisma.Decimal(0),
      new Prisma.Decimal(inv.totalAmount).minus(new Prisma.Decimal(inv.paidAmount))
    );
    return !new Prisma.Decimal(inv.totalAmount).isInteger() || !rem.isInteger();
  });

  let sumOtherFee = new Prisma.Decimal(0);
  let sumTotal = new Prisma.Decimal(0);
  let sumPaid = new Prisma.Decimal(0);
  for (const inv of invoices) {
    sumOtherFee = sumOtherFee.plus(inv.otherFee);
    sumTotal = sumTotal.plus(inv.totalAmount);
    sumPaid = sumPaid.plus(inv.paidAmount);
  }

  console.log(
    JSON.stringify(
      {
        mode: 'DRY_RUN_READ_ONLY',
        totalInvoices: invoices.length,
        sumTotalAmount: sumTotal.toFixed(2),
        sumPaidAmount: sumPaid.toFixed(2),
        legacyOtherFeeCount: legacyOtherFeeRows.length,
        legacyOtherFeeSum: sumOtherFee.toFixed(2),
        fractionalVndInvoiceCount: fractionalRows.length,
        sampleLegacyOtherFee: legacyOtherFeeRows.slice(0, 20).map((inv) => ({
          id: inv.id,
          roomNumber: inv.room?.roomNumber ?? null,
          month: inv.month,
          otherFee: new Prisma.Decimal(inv.otherFee).toFixed(2),
          electricFee: new Prisma.Decimal(inv.electricFee).toFixed(2),
          status: inv.status,
          note: 'LEGACY_UNCLASSIFIED — Cần kế toán đối chiếu trước khi phân loại lại.',
        })),
        sampleFractionalVnd: fractionalRows.slice(0, 20).map((inv) => ({
          id: inv.id,
          roomNumber: inv.room?.roomNumber ?? null,
          month: inv.month,
          totalAmount: new Prisma.Decimal(inv.totalAmount).toFixed(2),
          paidAmount: new Prisma.Decimal(inv.paidAmount).toFixed(2),
        })),
      },
      null,
      2
    )
  );
}

main()
  .catch((err) => {
    console.error('[Legacy Dry-Run Failed]:', err?.message || err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
