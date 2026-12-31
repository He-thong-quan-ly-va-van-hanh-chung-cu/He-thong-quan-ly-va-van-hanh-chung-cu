// Deterministic E2E seed/reset script for isolated PostgreSQL 16 (apartment_test ONLY).
// Usage:
//   E2E_DATABASE_URL=postgresql://... E2E_TEST_PASSWORD=... node e2e/scripts/seed-e2e.mjs
// Never runs against production or any database outside apartment_test.

import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { PrismaClient, Role, StaffDepartment, RoomStatus, RoomType, DocumentCategory, DocumentStatus, DocumentVisibility } = require(path.resolve(__dirname, '../../backend/node_modules/@prisma/client'));
const bcrypt = require(path.resolve(__dirname, '../../backend/node_modules/bcryptjs'));

const dbUrl = process.env.E2E_DATABASE_URL || process.env.DATABASE_URL || '';
if (!dbUrl) {
  console.error('ERROR: E2E_DATABASE_URL or DATABASE_URL is required.');
  process.exit(1);
}
const parsed = new URL(dbUrl);
if (parsed.pathname !== '/apartment_test' || !['127.0.0.1', 'localhost'].includes(parsed.hostname)) {
  console.error(`ERROR: Safety guard rejected non-test DB target: ${parsed.hostname}${parsed.pathname}`);
  process.exit(1);
}
if ((process.env.NODE_ENV || '').toLowerCase() === 'production') {
  console.error('ERROR: E2E seed refuses to run in NODE_ENV=production.');
  process.exit(1);
}

const e2ePass = process.env.E2E_TEST_PASSWORD;
if (!e2ePass || e2ePass.length < 8) {
  console.error('ERROR: E2E_TEST_PASSWORD (>= 8 chars) must be provided via environment variable.');
  process.exit(1);
}

const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });

async function main() {
  const hash = await bcrypt.hash(e2ePass, 8);

  // Ensure BuildingConfig singleton exists with deterministic approval thresholds
  await prisma.buildingConfig.upsert({
    where: { id: 1 },
    update: {
      buildingName: 'E2E Residence Tower',
      address: '100 E2E Test Blvd',
      allowPartialPayment: true,
      allowBillingNonOccupiedRooms: false,
      bankId: 'VCB',
      bankAccountNo: '0123456789',
      bankAccountName: 'E2E BUILDING TEST',
      approvalThresholds: {
        expenseAdminMax: 5000000,
        requireBqtAbove: 5000000,
        invoiceBqtAbove: 20000000,
        adjustmentBqtAbove: 5000000,
        reversalBqtAbove: 5000000,
      },
    },
    create: {
      id: 1,
      buildingName: 'E2E Residence Tower',
      address: '100 E2E Test Blvd',
      allowPartialPayment: true,
      allowBillingNonOccupiedRooms: false,
      bankId: 'VCB',
      bankAccountNo: '0123456789',
      bankAccountName: 'E2E BUILDING TEST',
      defaultSlaHours: { LOW: 72, MEDIUM: 48, HIGH: 24, URGENT: 4 },
      approvalThresholds: {
        expenseAdminMax: 5000000,
        requireBqtAbove: 5000000,
        invoiceBqtAbove: 20000000,
        adjustmentBqtAbove: 5000000,
        reversalBqtAbove: 5000000,
      },
    },
  });

  // Rooms
  const roomA101 = await prisma.room.upsert({
    where: { roomNumber: 'E2E-A101' },
    update: { status: RoomStatus.OCCUPIED, isArchived: false },
    create: { roomNumber: 'E2E-A101', floor: 1, area: 75, type: RoomType.TWO_BEDROOM, status: RoomStatus.OCCUPIED },
  });
  const roomA102 = await prisma.room.upsert({
    where: { roomNumber: 'E2E-A102' },
    update: { status: RoomStatus.VACANT, isArchived: false },
    create: { roomNumber: 'E2E-A102', floor: 1, area: 60, type: RoomType.ONE_BEDROOM, status: RoomStatus.VACANT },
  });
  const roomA201 = await prisma.room.upsert({
    where: { roomNumber: 'E2E-A201' },
    update: { status: RoomStatus.OCCUPIED, isArchived: false },
    create: { roomNumber: 'E2E-A201', floor: 2, area: 90, type: RoomType.THREE_BEDROOM, status: RoomStatus.OCCUPIED },
  });

  // Accounts for all 8 actors + inactive + unapproved
  const upsertUser = (username, fullName, role, department = null, roomId = null, isActive = true, isApproved = true) =>
    prisma.user.upsert({
      where: { username },
      update: { password: hash, fullName, role, department, roomId, isActive, isApproved, mustChangePassword: false },
      create: { username, password: hash, fullName, role, department, roomId, isActive, isApproved, email: `${username}@example.invalid` },
    });

  const admin = await upsertUser('e2e_admin', 'E2E Admin', Role.ADMIN);
  await upsertUser('e2e_admin2', 'E2E Admin 2', Role.ADMIN);
  await upsertUser('e2e_reception', 'E2E Reception', Role.STAFF, StaffDepartment.RECEPTION);
  await upsertUser('e2e_tech', 'E2E Technician', Role.STAFF, StaffDepartment.TECHNICAL);
  await upsertUser('e2e_security', 'E2E Security', Role.STAFF, StaffDepartment.SECURITY);
  const accounting = await upsertUser('e2e_accounting', 'E2E Accounting', Role.STAFF, StaffDepartment.ACCOUNTING);
  const operations = await upsertUser('e2e_operations', 'E2E Operations', Role.STAFF, StaffDepartment.OPERATIONS);
  await upsertUser('e2e_bqt_legacy', 'E2E BQT Legacy', Role.BQT, null, null, false, true);
  await upsertUser('e2e_resident', 'E2E Resident A101', Role.RESIDENT, null, roomA101.id, true, true);
  await upsertUser('e2e_resident2', 'E2E Resident A201', Role.RESIDENT, null, roomA201.id, true, true);
  await upsertUser('e2e_inactive', 'E2E Inactive', Role.RESIDENT, null, roomA102.id, false, true);
  await upsertUser('e2e_unapproved', 'E2E Unapproved', Role.RESIDENT, null, null, true, false);

  // Public published building document for Resident E2E
  // Explicitly assert valid Prisma enums so undefined never silently falls back to schema defaults.
  if (
    typeof DocumentCategory?.REGULATIONS !== 'string' ||
    typeof DocumentVisibility?.RESIDENTS !== 'string' ||
    typeof DocumentStatus?.PUBLISHED !== 'string'
  ) {
    throw new Error(
      `Invalid BuildingDocument enum values: category=${DocumentCategory?.REGULATIONS}, visibility=${DocumentVisibility?.RESIDENTS}, status=${DocumentStatus?.PUBLISHED}`
    );
  }
  const e2eDocTitle = 'Noi quy toa nha E2E';
  const existingDoc = await prisma.buildingDocument.findFirst({ where: { title: e2eDocTitle } });
  if (!existingDoc) {
    await prisma.buildingDocument.create({
      data: {
        title: e2eDocTitle,
        category: DocumentCategory.REGULATIONS,
        description: 'Tai lieu noi quy danh cho kiem thu E2E.',
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.PUBLISHED,
        effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
        createdById: admin.id,
        publishedById: admin.id,
        publishedAt: new Date('2025-01-01T00:00:00.000Z'),
      },
    });
  } else if (
    existingDoc.category !== DocumentCategory.REGULATIONS ||
    existingDoc.visibility !== DocumentVisibility.RESIDENTS ||
    existingDoc.status !== DocumentStatus.PUBLISHED
  ) {
    // Idempotently repair ONLY this E2E fixture if previously seeded with legacy/invalid enum values.
    await prisma.buildingDocument.update({
      where: { id: existingDoc.id },
      data: {
        category: DocumentCategory.REGULATIONS,
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.PUBLISHED,
        effectiveFrom: existingDoc.effectiveFrom || new Date('2025-01-01T00:00:00.000Z'),
        publishedById: existingDoc.publishedById || admin.id,
        publishedAt: existingDoc.publishedAt || new Date('2025-01-01T00:00:00.000Z'),
      },
    });
  }

  // Post-seed assertion verifying persisted enum values in PostgreSQL
  const verifiedDoc = await prisma.buildingDocument.findFirst({
    where: { title: e2eDocTitle },
    select: { id: true, category: true, visibility: true, status: true },
  });
  if (
    !verifiedDoc ||
    verifiedDoc.category !== 'REGULATIONS' ||
    verifiedDoc.visibility !== 'RESIDENTS' ||
    verifiedDoc.status !== 'PUBLISHED'
  ) {
    throw new Error(
      `Post-seed BuildingDocument assertion failed for "${e2eDocTitle}": ${JSON.stringify(verifiedDoc)}`
    );
  }

  // Deterministic NOT_PROCESSED PDF fixture owned by e2e_operations for KM-ADMIN-02A E2E #11
  const e2ePdfAsset = await prisma.mediaAsset.upsert({
    where: { publicId: 'apartment/documents/e2e_unprocessed_pdf' },
    update: { isConfirmed: true, cleanupStatus: 'AVAILABLE', uploaderId: operations.id },
    create: {
      publicId: 'apartment/documents/e2e_unprocessed_pdf',
      url: 'https://res.cloudinary.com/demo/raw/authenticated/v1/apartment/documents/e2e_unprocessed_pdf.pdf',
      resourceType: 'raw',
      deliveryType: 'authenticated',
      purpose: 'documents',
      bytes: 4096,
      format: 'pdf',
      uploaderId: operations.id,
      isConfirmed: true,
      confirmedAt: new Date('2025-01-01T00:00:00.000Z'),
    },
  });
  const e2eUnprocTitle = 'E2E Unprocessed PDF Fixture';
  const existingUnprocDoc = await prisma.buildingDocument.findFirst({ where: { title: e2eUnprocTitle } });
  if (!existingUnprocDoc) {
    await prisma.buildingDocument.create({
      data: {
        title: e2eUnprocTitle,
        documentCode: 'E2E-UNPROC-PDF',
        category: DocumentCategory.UTILITY_GUIDE,
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.DRAFT,
        ownerDepartment: StaffDepartment.OPERATIONS,
        sourceAuthority: 'Phòng Vận hành E2E',
        sourceReference: 'VH-E2E-UNPROC',
        content: 'Mo ta tu do khong thay the trich xuat PDF.',
        mediaAssetId: e2ePdfAsset.id,
        ingestionStatus: 'NOT_PROCESSED',
        createdById: operations.id,
      },
    });
  }

  // Ensure an active management tariff exists for batch billing E2E
  const existingTariff = await prisma.feeTariff.findFirst({ where: { name: 'E2E Management Fee' } });
  if (!existingTariff) {
    await prisma.feeTariff.create({
      data: {
        name: 'E2E Management Fee',
        category: 'MANAGEMENT',
        unit: 'm2',
        rateBasis: 'PER_SQM',
        unitPrice: '12000.00',
        effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
        status: 'ACTIVE',
        isActive: true,
        createdById: accounting.id,
        approvedById: admin.id,
        approvedAt: new Date('2025-01-01T00:00:00.000Z'),
      },
    });
  }

  console.log(JSON.stringify({ status: 'ok', rooms: [roomA101.roomNumber, roomA102.roomNumber, roomA201.roomNumber] }));
}

main()
  .catch((err) => {
    console.error('E2E SEED ERROR:', err.message || err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
