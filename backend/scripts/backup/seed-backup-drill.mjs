// =========================================================================
// SYNTHETIC SEED FOR NON-EMPTY BACKUP/RESTORE DRILL (FINAL LOGIC HARDENING)
// Strictly synthetic data ONLY. Refuses to run against non-test databases
// or NODE_ENV=production.
// Usage:
//   DATABASE_URL=postgresql://.../apartment_test node backend/scripts/backup/seed-backup-drill.mjs
// =========================================================================

import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const {
  PrismaClient,
  Prisma,
  Role,
  StaffDepartment,
  RoomStatus,
  RoomType,
  InvoiceKind,
  InvoiceStatus,
  InvoiceWorkflowStatus,
  InvoiceLineCategory,
  PaymentMethod,
  PaymentReversalStatus,
  ExpenseVoucherStatus,
  TicketPriority,
  TicketStatus,
  TicketType,
  EmergencyAlertType,
  EmergencyAlertStatus,
  AuditSeverity,
  AssetStatus,
  AssetCategory,
  AssetLocationType,
  InventoryItemStatus,
  StockTransactionType,
  NotificationTargetScope,
  NotificationPriority,
  SecurityLogEventType,
  SecurityLogSeverity,
} = require(path.resolve(__dirname, '../../node_modules/@prisma/client'));
const bcrypt = require(path.resolve(__dirname, '../../node_modules/bcryptjs'));

const dbUrl = process.env.DATABASE_URL || '';
if (!dbUrl) {
  console.error('ERROR: DATABASE_URL is required.');
  process.exit(1);
}
const parsed = new URL(dbUrl);
if (parsed.pathname !== '/apartment_test' || !['127.0.0.1', 'localhost'].includes(parsed.hostname)) {
  console.error(`ERROR: Safety guard rejected non-test DB target: ${parsed.hostname}${parsed.pathname}`);
  process.exit(1);
}
if ((process.env.NODE_ENV || '').toLowerCase() === 'production') {
  console.error('ERROR: Backup drill seed refuses to run in NODE_ENV=production.');
  process.exit(1);
}

const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });

async function main() {
  const pwHash = await bcrypt.hash('DrillOnly!Synthetic2026', 8);

  await prisma.buildingConfig.upsert({
    where: { id: 1 },
    update: { buildingName: 'Backup Drill Synthetic Tower' },
    create: {
      id: 1,
      buildingName: 'Backup Drill Synthetic Tower',
      address: '100 Synthetic Drill Street',
      workingHours: '08:00 - 17:30',
      allowPartialPayment: true,
      allowBillingNonOccupiedRooms: false,
    },
  });

  const room1 = await prisma.room.upsert({
    where: { roomNumber: 'DRILL-101' },
    update: { status: RoomStatus.OCCUPIED },
    create: { roomNumber: 'DRILL-101', floor: 1, area: 75.5, type: RoomType.TWO_BEDROOM, status: RoomStatus.OCCUPIED },
  });
  const room2 = await prisma.room.upsert({
    where: { roomNumber: 'DRILL-102' },
    update: { status: RoomStatus.OCCUPIED },
    create: { roomNumber: 'DRILL-102', floor: 1, area: 60.0, type: RoomType.ONE_BEDROOM, status: RoomStatus.OCCUPIED },
  });

  const admin = await prisma.user.upsert({
    where: { username: 'drill_admin' },
    update: {},
    create: { username: 'drill_admin', password: pwHash, fullName: 'Drill Admin', role: Role.ADMIN, isActive: true, isApproved: true },
  });
  const accounting = await prisma.user.upsert({
    where: { username: 'drill_accounting' },
    update: {},
    create: {
      username: 'drill_accounting',
      password: pwHash,
      fullName: 'Drill Accounting',
      role: Role.STAFF,
      department: StaffDepartment.ACCOUNTING,
      isActive: true,
      isApproved: true,
    },
  });
  const resident = await prisma.user.upsert({
    where: { username: 'drill_resident' },
    update: {},
    create: {
      username: 'drill_resident',
      password: pwHash,
      fullName: 'Drill Resident',
      role: Role.RESIDENT,
      roomId: room1.id,
      isActive: true,
      isApproved: true,
    },
  });

  // Invoices (sum = 2,350,000.00) + InvoiceLineItems
  const inv1 = await prisma.invoice.upsert({
    where: { billingCycleKey: 'DRILL-2026-12-101' },
    update: {},
    create: {
      roomId: room1.id,
      month: '2026-12',
      invoiceKind: InvoiceKind.MONTHLY,
      workflowStatus: InvoiceWorkflowStatus.ISSUED,
      billingCycleKey: 'DRILL-2026-12-101',
      managementFee: new Prisma.Decimal('900000.00'),
      parkingFee: new Prisma.Decimal('200000.00'),
      waterFee: new Prisma.Decimal('250000.00'),
      electricFee: new Prisma.Decimal('0.00'),
      repairFee: new Prisma.Decimal('0.00'),
      otherFee: new Prisma.Decimal('0.00'),
      adjustmentTotal: new Prisma.Decimal('0.00'),
      totalAmount: new Prisma.Decimal('1350000.00'),
      paidAmount: new Prisma.Decimal('1350000.00'),
      status: InvoiceStatus.PAID,
      dueDate: new Date('2026-12-25T23:59:59.000Z'),
      issuedAt: new Date('2026-12-01T00:00:00.000Z'),
      createdById: accounting.id,
      approvedById: admin.id,
      approvedAt: new Date('2026-12-01T00:00:00.000Z'),
    },
  });
  const inv2 = await prisma.invoice.upsert({
    where: { billingCycleKey: 'DRILL-2026-12-102' },
    update: {},
    create: {
      roomId: room2.id,
      month: '2026-12',
      invoiceKind: InvoiceKind.MONTHLY,
      workflowStatus: InvoiceWorkflowStatus.ISSUED,
      billingCycleKey: 'DRILL-2026-12-102',
      managementFee: new Prisma.Decimal('1000000.00'),
      parkingFee: new Prisma.Decimal('0.00'),
      waterFee: new Prisma.Decimal('0.00'),
      electricFee: new Prisma.Decimal('0.00'),
      repairFee: new Prisma.Decimal('0.00'),
      otherFee: new Prisma.Decimal('0.00'),
      adjustmentTotal: new Prisma.Decimal('0.00'),
      totalAmount: new Prisma.Decimal('1000000.00'),
      paidAmount: new Prisma.Decimal('150000.00'),
      status: InvoiceStatus.PARTIALLY_PAID,
      dueDate: new Date('2026-12-25T23:59:59.000Z'),
      issuedAt: new Date('2026-12-01T00:00:00.000Z'),
      createdById: accounting.id,
      approvedById: admin.id,
      approvedAt: new Date('2026-12-01T00:00:00.000Z'),
    },
  });

  if ((await prisma.invoiceLineItem.count()) === 0) {
    await prisma.invoiceLineItem.createMany({
      data: [
        { invoiceId: inv1.id, category: InvoiceLineCategory.MANAGEMENT, description: 'Phi quan ly 2026-12', quantity: new Prisma.Decimal('1.00'), unit: 'thang', unitPrice: new Prisma.Decimal('900000.00'), lineTotal: new Prisma.Decimal('900000.00') },
        { invoiceId: inv1.id, category: InvoiceLineCategory.PARKING, description: 'Phi gui xe 2026-12', quantity: new Prisma.Decimal('1.00'), unit: 'xe', unitPrice: new Prisma.Decimal('200000.00'), lineTotal: new Prisma.Decimal('200000.00') },
        { invoiceId: inv1.id, category: InvoiceLineCategory.WATER, description: 'Tien nuoc 2026-12', quantity: new Prisma.Decimal('1.00'), unit: 'm3', unitPrice: new Prisma.Decimal('250000.00'), lineTotal: new Prisma.Decimal('250000.00') },
        { invoiceId: inv2.id, category: InvoiceLineCategory.MANAGEMENT, description: 'Phi quan ly 2026-12', quantity: new Prisma.Decimal('1.00'), unit: 'thang', unitPrice: new Prisma.Decimal('1000000.00'), lineTotal: new Prisma.Decimal('1000000.00') },
      ],
    });
  }

  // Payments (sum = 1,750,000.00) & PaymentReversal (POSTED, sum = 250,000.00)
  const pay1 = await prisma.payment.upsert({
    where: { transactionCode: 'DRILL-TX-001' },
    update: {},
    create: { invoiceId: inv1.id, amount: new Prisma.Decimal('1350000.00'), paymentMethod: PaymentMethod.VIETQR, transactionCode: 'DRILL-TX-001', recordedById: accounting.id },
  });
  const pay2 = await prisma.payment.upsert({
    where: { transactionCode: 'DRILL-TX-002' },
    update: {},
    create: { invoiceId: inv2.id, amount: new Prisma.Decimal('400000.00'), paymentMethod: PaymentMethod.BANK_TRANSFER, transactionCode: 'DRILL-TX-002', recordedById: accounting.id },
  });
  if ((await prisma.paymentReversal.count()) === 0) {
    await prisma.paymentReversal.create({
      data: {
        paymentId: pay2.id,
        amount: new Prisma.Decimal('250000.00'),
        reason: 'Synthetic backup drill reversal check',
        status: PaymentReversalStatus.POSTED,
        createdById: accounting.id,
        approvedById: admin.id,
        postedAt: new Date('2026-12-05T00:00:00.000Z'),
      },
    });
  }

  // ExpenseVoucher
  await prisma.expenseVoucher.upsert({
    where: { voucherNumber: 'DRILL-PC-001' },
    update: {},
    create: {
      voucherNumber: 'DRILL-PC-001',
      expenseDate: new Date('2026-12-05T00:00:00.000Z'),
      period: '2026-12',
      category: 'MAINTENANCE',
      description: 'Synthetic pump maintenance expense',
      amount: new Prisma.Decimal('500000.00'),
      status: ExpenseVoucherStatus.APPROVED,
      createdById: accounting.id,
      approvedById: admin.id,
      approvedAt: new Date('2026-12-06T00:00:00.000Z'),
    },
  });

  // Tickets & EmergencyAlert
  if ((await prisma.ticket.count()) === 0) {
    await prisma.ticket.createMany({
      data: [
        { roomId: room1.id, residentId: resident.id, title: 'Drill ticket A', description: 'Synthetic maintenance ticket', category: 'Dien', ticketType: TicketType.BUILDING_MAINTENANCE, priority: TicketPriority.MEDIUM, status: TicketStatus.PENDING },
        { roomId: room1.id, residentId: resident.id, title: 'Drill ticket B', description: 'Synthetic paid repair ticket', category: 'Nuoc', ticketType: TicketType.PAID_REPAIR, priority: TicketPriority.HIGH, status: TicketStatus.PENDING },
      ],
    });
  }
  if ((await prisma.emergencyAlert.count()) === 0) {
    await prisma.emergencyAlert.create({
      data: {
        type: EmergencyAlertType.SOS,
        status: EmergencyAlertStatus.ACTIVE,
        triggeredById: resident.id,
        roomId: room1.id,
        locationNote: 'DRILL-101 living room',
        message: 'Synthetic SOS backup drill record',
      },
    });
  }

  // Asset, InventoryItem & append-only StockTransaction
  const asset = await prisma.asset.upsert({
    where: { assetCode: 'DRILL-AST-001' },
    update: {},
    create: {
      assetCode: 'DRILL-AST-001',
      name: 'Synthetic Water Pump',
      category: AssetCategory.PLUMBING,
      locationType: AssetLocationType.COMMON_AREA,
      locationDescription: 'Basement B1',
      status: AssetStatus.ACTIVE,
      createdById: admin.id,
    },
  });
  const invItem = await prisma.inventoryItem.upsert({
    where: { sku: 'DRILL-SKU-001' },
    update: {},
    create: { sku: 'DRILL-SKU-001', name: 'Synthetic Valve', category: 'PLUMBING', unit: 'pcs', quantityOnHand: new Prisma.Decimal('10.000'), minimumStock: new Prisma.Decimal('2.000'), status: InventoryItemStatus.ACTIVE, createdById: admin.id },
  });
  if ((await prisma.stockTransaction.count()) === 0) {
    await prisma.stockTransaction.create({
      data: {
        inventoryItemId: invItem.id,
        transactionType: StockTransactionType.RECEIPT,
        quantity: new Prisma.Decimal('10.000'),
        quantityBefore: new Prisma.Decimal('0.000'),
        quantityAfter: new Prisma.Decimal('10.000'),
        reason: 'Synthetic initial receipt for backup drill',
        performedById: admin.id,
      },
    });
  }

  // Notifications
  if ((await prisma.notification.count()) === 0) {
    await prisma.notification.createMany({
      data: [
        { title: 'Drill building announcement', content: 'Synthetic notification 1', targetScope: NotificationTargetScope.BUILDING, priority: NotificationPriority.NORMAL, authorId: admin.id },
        { title: 'Drill room notice', content: 'Synthetic notification 2', targetScope: NotificationTargetScope.ROOM, targetRoomId: room1.id, priority: NotificationPriority.HIGH, authorId: admin.id },
      ],
    });
  }

  // Confirmed MediaAsset
  await prisma.mediaAsset.upsert({
    where: { publicId: 'apartment/test/drill_asset_001' },
    update: {},
    create: {
      publicId: 'apartment/test/drill_asset_001',
      url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg',
      resourceType: 'image',
      format: 'jpg',
      bytes: 1234,
      purpose: 'assets',
      deliveryType: 'authenticated',
      uploaderId: admin.id,
      assetId: asset.id,
      isConfirmed: true,
    },
  });

  // Append-only AuditLog & SecurityLog
  if ((await prisma.auditLog.count()) === 0) {
    await prisma.auditLog.createMany({
      data: [
        { actorUserId: admin.id, actorRole: Role.ADMIN, action: 'DRILL_SEED_INIT', entityType: 'System', severity: AuditSeverity.INFO, reason: 'Synthetic backup drill audit 1' },
        { actorUserId: accounting.id, actorRole: Role.STAFF, actorDepartment: StaffDepartment.ACCOUNTING, action: 'DRILL_PAYMENT_RECORDED', entityType: 'Payment', entityId: String(pay1.id), severity: AuditSeverity.WARNING, reason: 'Synthetic backup drill audit 2' },
      ],
    });
  }
  if ((await prisma.securityLog.count()) === 0) {
    await prisma.securityLog.create({
      data: {
        logNumber: 'SL-DRILL-0001',
        eventType: SecurityLogEventType.PATROL_CHECKPOINT,
        severity: SecurityLogSeverity.INFO,
        location: 'Lobby A (Synthetic)',
        description: 'Synthetic security patrol entry for backup drill',
        recordedById: admin.id,
      },
    });
  }

  console.log(JSON.stringify({ status: 'ok', seeded: 'backup-restore-drill-synthetic', invSum: '2350000.00', paySum: '1750000.00', revSum: '250000.00' }));
}

main()
  .catch((err) => {
    console.error('BACKUP DRILL SEED ERROR:', err?.message || err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
