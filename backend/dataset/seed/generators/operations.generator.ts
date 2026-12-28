// =========================================================================
// BỘ SINH DỮ LIỆU GIẢ LẬP PHÂN HỆ VẬN HÀNH TÒA NHÀ (PROMPT 6/10)
// Vendors, Assets, Preventive Maintenance Plans, WorkOrders,
// Preventive Maintenance Runs, Inventory Items, StockTransactions & Contracts.
// Cam kết: Đơn định (deterministic), KHÔNG PII thật, KHÔNG URL Cloudinary giả.
// =========================================================================

import {
  AssetCategory,
  AssetCriticality,
  AssetLocationType,
  AssetStatus,
  ContractStatus,
  InventoryItemStatus,
  MaintenanceFrequency,
  MaintenancePlanStatus,
  MaintenanceRunStatus,
  Prisma,
  StockTransactionType,
  TicketPriority,
  VendorStatus,
  WorkOrderSourceType,
  WorkOrderStatus,
} from '@prisma/client';

export interface GeneratedVendor {
  id: number;
  vendorCode: string;
  legalName: string;
  taxCode: string;
  normalizedTaxCode: string;
  contactPerson: string;
  phone: null;
  email: string;
  address: string;
  serviceCategories: string[];
  status: VendorStatus;
  notes: string | null;
  createdById: number;
  createdAt: Date;
}

export interface GeneratedAsset {
  id: number;
  assetCode: string;
  name: string;
  category: AssetCategory;
  locationType: AssetLocationType;
  roomId: number | null;
  locationDescription: string | null;
  vendorId: number | null;
  purchaseDate: Date;
  warrantyExpiresAt: Date;
  purchasePrice: Prisma.Decimal;
  criticality: AssetCriticality;
  status: AssetStatus;
  retiredAt: Date | null;
  retireReason: string | null;
  createdById: number;
  createdAt: Date;
}

export interface GeneratedMaintenancePlan {
  id: number;
  assetId: number;
  name: string;
  frequency: MaintenanceFrequency;
  intervalValue: number;
  startDate: Date;
  endDate: Date | null;
  nextRunAt: Date;
  assignedUserId: number | null;
  estimatedDuration: number;
  status: MaintenancePlanStatus;
  createdById: number;
  createdAt: Date;
}

export interface GeneratedWorkOrder {
  id: number;
  workOrderNumber: string;
  sourceType: WorkOrderSourceType;
  assetId: number;
  title: string;
  priority: TicketPriority;
  status: WorkOrderStatus;
  assignedTechnicianId: number | null;
  createdById: number | null;
  startedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  createdAt: Date;
}

export interface GeneratedMaintenanceRun {
  id: number;
  planId: number;
  assetId: number;
  scheduledFor: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  assignedUserId: number | null;
  status: MaintenanceRunStatus;
  result: string | null;
  workOrderId: number;
  createdAt: Date;
}

export interface GeneratedInventoryItem {
  id: number;
  sku: string;
  name: string;
  category: string;
  unit: string;
  quantityOnHand: Prisma.Decimal;
  minimumStock: Prisma.Decimal;
  storageLocation: string;
  preferredVendorId: number | null;
  status: InventoryItemStatus;
  createdById: number;
  createdAt: Date;
}

export interface GeneratedStockTransaction {
  id: number;
  inventoryItemId: number;
  transactionType: StockTransactionType;
  quantity: Prisma.Decimal;
  quantityBefore: Prisma.Decimal;
  quantityAfter: Prisma.Decimal;
  vendorId: number | null;
  workOrderId: number | null;
  performedById: number;
  reason: string;
  referenceNumber: string | null;
  idempotencyKey: string | null;
  createdAt: Date;
}

export interface GeneratedContract {
  id: number;
  contractNumber: string;
  vendorId: number;
  name: string;
  contractType: string;
  startDate: Date;
  endDate: Date;
  contractValue: Prisma.Decimal;
  status: ContractStatus;
  version: number;
  createdById: number;
  approvedById: number | null;
  approvedAt: Date | null;
  terminatedById: number | null;
  terminatedAt: Date | null;
  terminationReason: string | null;
  createdAt: Date;
}

export interface GeneratedOperationsDataset {
  vendors: GeneratedVendor[];
  assets: GeneratedAsset[];
  maintenancePlans: GeneratedMaintenancePlan[];
  workOrders: GeneratedWorkOrder[];
  maintenanceRuns: GeneratedMaintenanceRun[];
  inventoryItems: GeneratedInventoryItem[];
  stockTransactions: GeneratedStockTransaction[];
  contracts: GeneratedContract[];
}

export interface GenerateOperationsInput {
  roomIds: number[];
  adminUserId: number;
  opsUserId: number;
  techUserId: number;
  approverUserId: number;
}

export function generateOperationsDataset(input: GenerateOperationsInput): GeneratedOperationsDataset {
  const { roomIds, adminUserId, opsUserId, techUserId, approverUserId } = input;
  const baseDate = new Date('2026-06-01T02:00:00.000Z');
  const firstRoomId = roomIds[0] ?? 1;

  // 1. Vendors (fake tax codes, phone = null, @example.invalid)
  const vendors: GeneratedVendor[] = [
    {
      id: 1,
      vendorCode: 'NCC-TM-01',
      legalName: 'Cong ty Gia lap Thang may Bac Nam',
      taxCode: '0000000101',
      normalizedTaxCode: '0000000101',
      contactPerson: 'Dai dien Gia lap 01',
      phone: null,
      email: 'vendor-elevator@example.invalid',
      address: 'Dia chi gia lap 01',
      serviceCategories: ['ELEVATOR', 'MAINTENANCE'],
      status: VendorStatus.ACTIVE,
      notes: 'Du lieu gia lap kiem thu',
      createdById: opsUserId,
      createdAt: baseDate,
    },
    {
      id: 2,
      vendorCode: 'NCC-PCCC-02',
      legalName: 'Cong ty Gia lap PCCC Do thi',
      taxCode: '0000000202',
      normalizedTaxCode: '0000000202',
      contactPerson: 'Dai dien Gia lap 02',
      phone: null,
      email: 'vendor-fire@example.invalid',
      address: 'Dia chi gia lap 02',
      serviceCategories: ['FIRE_SAFETY', 'SECURITY_SYSTEM'],
      status: VendorStatus.ACTIVE,
      notes: null,
      createdById: opsUserId,
      createdAt: baseDate,
    },
    {
      id: 3,
      vendorCode: 'NCC-OLD-03',
      legalName: 'Cong ty Gia lap Cu (Ngung hop tac)',
      taxCode: '0000000303',
      normalizedTaxCode: '0000000303',
      contactPerson: 'Dai dien Gia lap 03',
      phone: null,
      email: 'vendor-legacy@example.invalid',
      address: 'Dia chi gia lap 03',
      serviceCategories: ['OTHER'],
      status: VendorStatus.INACTIVE,
      notes: 'Ngung hop tac trong bo du lieu gia lap',
      createdById: adminUserId,
      createdAt: baseDate,
    },
  ];

  // 2. Assets (strict APARTMENT vs COMMON_AREA mutual exclusion; retired has retiredAt & no active plan)
  const assets: GeneratedAsset[] = [
    {
      id: 1,
      assetCode: 'ELV-A-01',
      name: 'Thang may Block A so 01',
      category: AssetCategory.ELEVATOR,
      locationType: AssetLocationType.COMMON_AREA,
      roomId: null,
      locationDescription: 'Sanh Block A - Tang 1',
      vendorId: 1,
      purchaseDate: new Date('2025-01-15T00:00:00.000Z'),
      warrantyExpiresAt: new Date('2028-01-15T00:00:00.000Z'),
      purchasePrice: new Prisma.Decimal('850000000.00'),
      criticality: AssetCriticality.CRITICAL,
      status: AssetStatus.IN_SERVICE,
      retiredAt: null,
      retireReason: null,
      createdById: opsUserId,
      createdAt: baseDate,
    },
    {
      id: 2,
      assetCode: 'FIRE-B1-01',
      name: 'He thong bao chay trung tam B1',
      category: AssetCategory.FIRE_SAFETY,
      locationType: AssetLocationType.COMMON_AREA,
      roomId: null,
      locationDescription: 'Phong ky thuat PCCC - Tang ham B1',
      vendorId: 2,
      purchaseDate: new Date('2025-02-10T00:00:00.000Z'),
      warrantyExpiresAt: new Date('2027-02-10T00:00:00.000Z'),
      purchasePrice: new Prisma.Decimal('240000000.00'),
      criticality: AssetCriticality.CRITICAL,
      status: AssetStatus.IN_SERVICE,
      retiredAt: null,
      retireReason: null,
      createdById: opsUserId,
      createdAt: baseDate,
    },
    {
      id: 3,
      assetCode: 'HVAC-R-101',
      name: 'Dan lanh trung tam can ho mau',
      category: AssetCategory.HVAC,
      locationType: AssetLocationType.APARTMENT,
      roomId: firstRoomId,
      locationDescription: null,
      vendorId: null,
      purchaseDate: new Date('2025-03-01T00:00:00.000Z'),
      warrantyExpiresAt: new Date('2027-03-01T00:00:00.000Z'),
      purchasePrice: new Prisma.Decimal('28500000.00'),
      criticality: AssetCriticality.MEDIUM,
      status: AssetStatus.IN_SERVICE,
      retiredAt: null,
      retireReason: null,
      createdById: techUserId,
      createdAt: baseDate,
    },
    {
      id: 4,
      assetCode: 'GEN-OLD-01',
      name: 'May phat dien du phong cu',
      category: AssetCategory.GENERATOR,
      locationType: AssetLocationType.COMMON_AREA,
      roomId: null,
      locationDescription: 'Kho thiet bi cu - Tang ham B2',
      vendorId: 3,
      purchaseDate: new Date('2019-06-01T00:00:00.000Z'),
      warrantyExpiresAt: new Date('2021-06-01T00:00:00.000Z'),
      purchasePrice: new Prisma.Decimal('320000000.00'),
      criticality: AssetCriticality.LOW,
      status: AssetStatus.RETIRED,
      retiredAt: new Date('2026-08-01T00:00:00.000Z'),
      retireReason: 'Het vong doi va da thay the',
      createdById: opsUserId,
      createdAt: baseDate,
    },
  ];

  // 3. Preventive Maintenance Plans
  const maintenancePlans: GeneratedMaintenancePlan[] = [
    {
      id: 1,
      assetId: 1,
      name: 'Bao tri thang may Block A hang thang',
      frequency: MaintenanceFrequency.MONTHLY,
      intervalValue: 1,
      startDate: new Date('2026-09-01T02:00:00.000Z'),
      endDate: null,
      nextRunAt: new Date('2026-12-01T02:00:00.000Z'),
      assignedUserId: techUserId,
      estimatedDuration: 90,
      status: MaintenancePlanStatus.ACTIVE,
      createdById: opsUserId,
      createdAt: baseDate,
    },
    {
      id: 2,
      assetId: 2,
      name: 'Kiem tra he thong bao chay hang quy',
      frequency: MaintenanceFrequency.QUARTERLY,
      intervalValue: 1,
      startDate: new Date('2026-10-01T02:00:00.000Z'),
      endDate: null,
      nextRunAt: new Date('2027-01-01T02:00:00.000Z'),
      assignedUserId: techUserId,
      estimatedDuration: 120,
      status: MaintenancePlanStatus.ACTIVE,
      createdById: opsUserId,
      createdAt: baseDate,
    },
    {
      id: 3,
      assetId: 4,
      name: 'Bao tri may phat dien cu (da luu tru)',
      frequency: MaintenanceFrequency.YEARLY,
      intervalValue: 1,
      startDate: new Date('2024-01-01T02:00:00.000Z'),
      endDate: new Date('2026-07-01T02:00:00.000Z'),
      nextRunAt: new Date('2026-07-01T02:00:00.000Z'),
      assignedUserId: techUserId,
      estimatedDuration: 180,
      status: MaintenancePlanStatus.ARCHIVED,
      createdById: opsUserId,
      createdAt: baseDate,
    },
  ];

  // 4. WorkOrders (Option B: dedicated internal maintenance work orders, no fake Resident)
  const workOrders: GeneratedWorkOrder[] = [
    {
      id: 1,
      workOrderNumber: 'WO-202609-0001',
      sourceType: WorkOrderSourceType.PREVENTIVE_MAINTENANCE,
      assetId: 1,
      title: 'Bao tri thang may Block A ky 2026-09',
      priority: TicketPriority.HIGH,
      status: WorkOrderStatus.COMPLETED,
      assignedTechnicianId: techUserId,
      createdById: opsUserId,
      startedAt: new Date('2026-09-01T02:30:00.000Z'),
      completedAt: new Date('2026-09-01T04:00:00.000Z'),
      cancelledAt: null,
      cancellationReason: null,
      createdAt: new Date('2026-09-01T02:00:00.000Z'),
    },
    {
      id: 2,
      workOrderNumber: 'WO-202610-0001',
      sourceType: WorkOrderSourceType.PREVENTIVE_MAINTENANCE,
      assetId: 1,
      title: 'Bao tri thang may Block A ky 2026-10',
      priority: TicketPriority.HIGH,
      status: WorkOrderStatus.IN_PROGRESS,
      assignedTechnicianId: techUserId,
      createdById: opsUserId,
      startedAt: new Date('2026-10-01T02:30:00.000Z'),
      completedAt: null,
      cancelledAt: null,
      cancellationReason: null,
      createdAt: new Date('2026-10-01T02:00:00.000Z'),
    },
  ];

  // 5. Preventive Maintenance Runs (unique (planId, scheduledFor) & 1:1 workOrderId)
  const maintenanceRuns: GeneratedMaintenanceRun[] = [
    {
      id: 1,
      planId: 1,
      assetId: 1,
      scheduledFor: new Date('2026-09-01T02:00:00.000Z'),
      startedAt: new Date('2026-09-01T02:30:00.000Z'),
      completedAt: new Date('2026-09-01T04:00:00.000Z'),
      assignedUserId: techUserId,
      status: MaintenanceRunStatus.COMPLETED,
      result: 'Thang may hoat dong on dinh',
      workOrderId: 1,
      createdAt: new Date('2026-09-01T02:00:00.000Z'),
    },
    {
      id: 2,
      planId: 1,
      assetId: 1,
      scheduledFor: new Date('2026-10-01T02:00:00.000Z'),
      startedAt: new Date('2026-10-01T02:30:00.000Z'),
      completedAt: null,
      assignedUserId: techUserId,
      status: MaintenanceRunStatus.IN_PROGRESS,
      result: null,
      workOrderId: 2,
      createdAt: new Date('2026-10-01T02:00:00.000Z'),
    },
  ];

  // 6. Inventory Items + 7. StockTransactions (exact Decimal ledger reconciliation)
  const inventoryItems: GeneratedInventoryItem[] = [
    {
      id: 1,
      sku: 'VAT-CAP-01',
      name: 'Cap thep thang may gia lap',
      category: 'Thang may',
      unit: 'met',
      quantityOnHand: new Prisma.Decimal('17.500'),
      minimumStock: new Prisma.Decimal('10.000'),
      storageLocation: 'Kho B1 - Ke A1',
      preferredVendorId: 1,
      status: InventoryItemStatus.ACTIVE,
      createdById: opsUserId,
      createdAt: baseDate,
    },
    {
      id: 2,
      sku: 'VAT-DAU-02',
      name: 'Dau boi tron ray thang may',
      category: 'Bao tri',
      unit: 'lit',
      quantityOnHand: new Prisma.Decimal('3.000'),
      minimumStock: new Prisma.Decimal('5.000'),
      storageLocation: 'Kho B1 - Ke B2',
      preferredVendorId: 1,
      status: InventoryItemStatus.ACTIVE,
      createdById: opsUserId,
      createdAt: baseDate,
    },
  ];

  const stockTransactions: GeneratedStockTransaction[] = [
    {
      id: 1,
      inventoryItemId: 1,
      transactionType: StockTransactionType.RECEIPT,
      quantity: new Prisma.Decimal('20.000'),
      quantityBefore: new Prisma.Decimal('0.000'),
      quantityAfter: new Prisma.Decimal('20.000'),
      vendorId: 1,
      workOrderId: null,
      performedById: opsUserId,
      reason: 'Nhap ton dau ky vat tu cap thep',
      referenceNumber: 'PN-2026-001',
      idempotencyKey: 'seed-ops-tx-1',
      createdAt: new Date('2026-08-15T02:00:00.000Z'),
    },
    {
      id: 2,
      inventoryItemId: 1,
      transactionType: StockTransactionType.ISSUE,
      quantity: new Prisma.Decimal('4.000'),
      quantityBefore: new Prisma.Decimal('20.000'),
      quantityAfter: new Prisma.Decimal('16.000'),
      vendorId: null,
      workOrderId: 1,
      performedById: techUserId,
      reason: 'Xuat cap thay the dot bao tri 2026-09',
      referenceNumber: 'PX-2026-001',
      idempotencyKey: 'seed-ops-tx-2',
      createdAt: new Date('2026-09-01T02:45:00.000Z'),
    },
    {
      id: 3,
      inventoryItemId: 1,
      transactionType: StockTransactionType.RETURN,
      quantity: new Prisma.Decimal('1.500'),
      quantityBefore: new Prisma.Decimal('16.000'),
      quantityAfter: new Prisma.Decimal('17.500'),
      vendorId: null,
      workOrderId: 1,
      performedById: techUserId,
      reason: 'Hoan tra phan cap du sau bao tri',
      referenceNumber: 'PT-2026-001',
      idempotencyKey: 'seed-ops-tx-3',
      createdAt: new Date('2026-09-01T04:10:00.000Z'),
    },
    {
      id: 4,
      inventoryItemId: 2,
      transactionType: StockTransactionType.RECEIPT,
      quantity: new Prisma.Decimal('5.000'),
      quantityBefore: new Prisma.Decimal('0.000'),
      quantityAfter: new Prisma.Decimal('5.000'),
      vendorId: 1,
      workOrderId: null,
      performedById: opsUserId,
      reason: 'Nhap dau boi tron ray thang may',
      referenceNumber: 'PN-2026-002',
      idempotencyKey: 'seed-ops-tx-4',
      createdAt: new Date('2026-08-20T02:00:00.000Z'),
    },
    {
      id: 5,
      inventoryItemId: 2,
      transactionType: StockTransactionType.ADJUSTMENT,
      quantity: new Prisma.Decimal('2.000'),
      quantityBefore: new Prisma.Decimal('5.000'),
      quantityAfter: new Prisma.Decimal('3.000'),
      vendorId: null,
      workOrderId: null,
      performedById: adminUserId,
      reason: 'Dieu chinh hao hut kiem ke dinh ky',
      referenceNumber: 'DC-2026-001',
      idempotencyKey: 'seed-ops-tx-5',
      createdAt: new Date('2026-09-20T02:00:00.000Z'),
    },
  ];

  // 8. Contracts (valid dates, strict Maker-Checker approvedById !== createdById)
  const contracts: GeneratedContract[] = [
    {
      id: 1,
      contractNumber: 'HD-TM-2026-001',
      vendorId: 1,
      name: 'Hop dong bao tri thang may nam 2026',
      contractType: 'MAINTENANCE',
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      endDate: new Date('2027-01-15T00:00:00.000Z'),
      contractValue: new Prisma.Decimal('120000000.00'),
      status: ContractStatus.ACTIVE,
      version: 1,
      createdById: opsUserId,
      approvedById: approverUserId,
      approvedAt: new Date('2025-12-20T02:00:00.000Z'),
      terminatedById: null,
      terminatedAt: null,
      terminationReason: null,
      createdAt: baseDate,
    },
    {
      id: 2,
      contractNumber: 'HD-PCCC-2026-002',
      vendorId: 2,
      name: 'Hop dong kiem dinh PCCC nam 2026',
      contractType: 'FIRE_SAFETY',
      startDate: new Date('2026-02-01T00:00:00.000Z'),
      endDate: new Date('2027-02-01T00:00:00.000Z'),
      contractValue: new Prisma.Decimal('65000000.00'),
      status: ContractStatus.PENDING_APPROVAL,
      version: 1,
      createdById: opsUserId,
      approvedById: null,
      approvedAt: null,
      terminatedById: null,
      terminatedAt: null,
      terminationReason: null,
      createdAt: baseDate,
    },
  ];

  return {
    vendors,
    assets,
    maintenancePlans,
    workOrders,
    maintenanceRuns,
    inventoryItems,
    stockTransactions,
    contracts,
  };
}
