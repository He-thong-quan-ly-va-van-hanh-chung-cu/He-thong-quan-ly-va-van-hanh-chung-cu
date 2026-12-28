// =========================================================================
// KIỂM ĐỊNH TOÀN VẸN DỮ LIỆU PHÂN HỆ VẬN HÀNH (PROMPT 6/10)
// Kiểm tra FK, duy nhất, vị trí tài sản, asset retired, ledger tồn kho
// bằng Prisma.Decimal chính xác, ngày hợp đồng và Maker-Checker.
// =========================================================================

import {
  AssetLocationType,
  AssetStatus,
  ContractStatus,
  MaintenancePlanStatus,
  Prisma,
  StockTransactionType,
  WorkOrderStatus,
} from '@prisma/client';
import type { GeneratedOperationsDataset } from '../../seed/generators/operations.generator';
import type { CheckResult } from './types';

export function checkOperationsIntegrity(data: GeneratedOperationsDataset): CheckResult {
  const errors: string[] = [];

  const vendorIds = new Set<number>();
  const vendorCodes = new Set<string>();
  const taxCodes = new Set<string>();
  for (const v of data.vendors) {
    if (vendorIds.has(v.id)) errors.push(`Vendor trùng ID ${v.id}`);
    vendorIds.add(v.id);
    if (vendorCodes.has(v.vendorCode)) errors.push(`Vendor trùng vendorCode ${v.vendorCode}`);
    vendorCodes.add(v.vendorCode);
    if (v.normalizedTaxCode) {
      if (taxCodes.has(v.normalizedTaxCode)) errors.push(`Vendor trùng normalizedTaxCode ${v.normalizedTaxCode}`);
      taxCodes.add(v.normalizedTaxCode);
    }
  }

  const assetIds = new Set<number>();
  const assetCodes = new Set<string>();
  const retiredAssetIds = new Set<number>();
  for (const a of data.assets) {
    if (assetIds.has(a.id)) errors.push(`Asset trùng ID ${a.id}`);
    assetIds.add(a.id);
    if (assetCodes.has(a.assetCode)) errors.push(`Asset trùng assetCode ${a.assetCode}`);
    assetCodes.add(a.assetCode);
    if (a.vendorId !== null && !vendorIds.has(a.vendorId)) {
      errors.push(`Asset ${a.assetCode} tham chiếu vendorId không tồn tại: ${a.vendorId}`);
    }
    if (a.locationType === AssetLocationType.APARTMENT) {
      if (a.roomId === null || (a.locationDescription && a.locationDescription.trim().length > 0)) {
        errors.push(`Asset ${a.assetCode} (APARTMENT) vi phạm mutual exclusion vị trí`);
      }
    } else if (a.locationType === AssetLocationType.COMMON_AREA) {
      if (a.roomId !== null || !a.locationDescription || a.locationDescription.trim().length < 2) {
        errors.push(`Asset ${a.assetCode} (COMMON_AREA) vi phạm mutual exclusion vị trí`);
      }
    }
    if (a.purchasePrice.lt(0)) {
      errors.push(`Asset ${a.assetCode} có purchasePrice âm`);
    }
    if (a.status === AssetStatus.RETIRED) {
      retiredAssetIds.add(a.id);
      if (!a.retiredAt) errors.push(`Asset ${a.assetCode} RETIRED nhưng thiếu retiredAt`);
    }
  }

  const planIds = new Set<number>();
  for (const p of data.maintenancePlans) {
    if (planIds.has(p.id)) errors.push(`PM Plan trùng ID ${p.id}`);
    planIds.add(p.id);
    if (!assetIds.has(p.assetId)) {
      errors.push(`PM Plan ${p.id} tham chiếu assetId không tồn tại: ${p.assetId}`);
    }
    if (retiredAssetIds.has(p.assetId) && p.status === MaintenancePlanStatus.ACTIVE) {
      errors.push(`Asset RETIRED (${p.assetId}) không được có PM Plan ACTIVE (${p.id})`);
    }
    if (p.endDate && p.endDate.getTime() < p.startDate.getTime()) {
      errors.push(`PM Plan ${p.id} có endDate < startDate`);
    }
  }

  const workOrderIds = new Set<number>();
  const workOrderNumbers = new Set<string>();
  for (const wo of data.workOrders) {
    if (workOrderIds.has(wo.id)) errors.push(`WorkOrder trùng ID ${wo.id}`);
    workOrderIds.add(wo.id);
    if (workOrderNumbers.has(wo.workOrderNumber)) errors.push(`WorkOrder trùng số ${wo.workOrderNumber}`);
    workOrderNumbers.add(wo.workOrderNumber);
    if (!assetIds.has(wo.assetId)) {
      errors.push(`WorkOrder ${wo.workOrderNumber} tham chiếu assetId không tồn tại: ${wo.assetId}`);
    }
    if (
      retiredAssetIds.has(wo.assetId) &&
      (wo.status === WorkOrderStatus.OPEN || wo.status === WorkOrderStatus.ASSIGNED || wo.status === WorkOrderStatus.IN_PROGRESS)
    ) {
      errors.push(`Asset RETIRED (${wo.assetId}) không được có WorkOrder đang mở (${wo.workOrderNumber})`);
    }
  }

  const runKeys = new Set<string>();
  const runWoIds = new Set<number>();
  for (const r of data.maintenanceRuns) {
    if (!planIds.has(r.planId)) errors.push(`PM Run ${r.id} tham chiếu planId không tồn tại: ${r.planId}`);
    if (!assetIds.has(r.assetId)) errors.push(`PM Run ${r.id} tham chiếu assetId không tồn tại: ${r.assetId}`);
    if (!workOrderIds.has(r.workOrderId)) errors.push(`PM Run ${r.id} tham chiếu workOrderId không tồn tại: ${r.workOrderId}`);
    const key = `${r.planId}:${r.scheduledFor.toISOString()}`;
    if (runKeys.has(key)) errors.push(`PM Run trùng cặp (planId, scheduledFor): ${key}`);
    runKeys.add(key);
    if (runWoIds.has(r.workOrderId)) errors.push(`PM Run trùng workOrderId: ${r.workOrderId}`);
    runWoIds.add(r.workOrderId);
    if (r.completedAt && r.startedAt && r.completedAt.getTime() < r.startedAt.getTime()) {
      errors.push(`PM Run ${r.id} có completedAt < startedAt`);
    }
  }

  const itemIds = new Set<number>();
  const skus = new Set<string>();
  const itemBalances = new Map<number, Prisma.Decimal>();
  for (const it of data.inventoryItems) {
    if (itemIds.has(it.id)) errors.push(`InventoryItem trùng ID ${it.id}`);
    itemIds.add(it.id);
    if (skus.has(it.sku)) errors.push(`InventoryItem trùng SKU ${it.sku}`);
    skus.add(it.sku);
    if (it.preferredVendorId !== null && !vendorIds.has(it.preferredVendorId)) {
      errors.push(`InventoryItem ${it.sku} tham chiếu preferredVendorId không tồn tại`);
    }
    if (it.quantityOnHand.lt(0)) {
      errors.push(`InventoryItem ${it.sku} có tồn kho âm: ${it.quantityOnHand.toString()}`);
    }
    if (it.minimumStock.lt(0)) {
      errors.push(`InventoryItem ${it.sku} có tồn tối thiểu âm`);
    }
    itemBalances.set(it.id, new Prisma.Decimal('0'));
  }

  const txIdemKeys = new Set<string>();
  const sortedTxs = [...data.stockTransactions].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id);
  for (const tx of sortedTxs) {
    if (!itemIds.has(tx.inventoryItemId)) {
      errors.push(`StockTransaction ${tx.id} tham chiếu inventoryItemId không tồn tại`);
      continue;
    }
    if (tx.vendorId !== null && !vendorIds.has(tx.vendorId)) {
      errors.push(`StockTransaction ${tx.id} tham chiếu vendorId không tồn tại`);
    }
    if (tx.workOrderId !== null && !workOrderIds.has(tx.workOrderId)) {
      errors.push(`StockTransaction ${tx.id} tham chiếu workOrderId không tồn tại`);
    }
    if (tx.idempotencyKey) {
      if (txIdemKeys.has(tx.idempotencyKey)) errors.push(`StockTransaction trùng idempotencyKey ${tx.idempotencyKey}`);
      txIdemKeys.add(tx.idempotencyKey);
    }
    if (tx.quantity.lte(0)) {
      errors.push(`StockTransaction ${tx.id} có quantity <= 0`);
    }
    if (tx.quantityBefore.lt(0) || tx.quantityAfter.lt(0)) {
      errors.push(`StockTransaction ${tx.id} có số dư âm`);
    }

    const expectedAfterPlus = tx.quantityBefore.plus(tx.quantity);
    const expectedAfterMinus = tx.quantityBefore.minus(tx.quantity);
    const mathValid =
      tx.transactionType === StockTransactionType.RECEIPT || tx.transactionType === StockTransactionType.RETURN
        ? tx.quantityAfter.equals(expectedAfterPlus)
        : tx.transactionType === StockTransactionType.ISSUE
          ? tx.quantityAfter.equals(expectedAfterMinus)
          : tx.quantityAfter.equals(expectedAfterPlus) || tx.quantityAfter.equals(expectedAfterMinus);

    if (!mathValid) {
      errors.push(`StockTransaction ${tx.id} (${tx.transactionType}) sai số học before/quantity/after`);
    }

    const prev = itemBalances.get(tx.inventoryItemId)!;
    if (!prev.equals(tx.quantityBefore)) {
      errors.push(`StockTransaction ${tx.id} đứt gãy chuỗi sổ cái: expected before=${prev.toString()}, got=${tx.quantityBefore.toString()}`);
    }
    itemBalances.set(tx.inventoryItemId, tx.quantityAfter);
  }

  for (const it of data.inventoryItems) {
    const ledgerSum = itemBalances.get(it.id)!;
    if (!ledgerSum.equals(it.quantityOnHand)) {
      errors.push(`InventoryItem ${it.sku} lệch tồn kho vs sổ cái: onHand=${it.quantityOnHand.toString()}, ledger=${ledgerSum.toString()}`);
    }
  }

  const contractNumbers = new Set<string>();
  for (const c of data.contracts) {
    if (contractNumbers.has(c.contractNumber)) errors.push(`Contract trùng số ${c.contractNumber}`);
    contractNumbers.add(c.contractNumber);
    if (!vendorIds.has(c.vendorId)) {
      errors.push(`Contract ${c.contractNumber} tham chiếu vendorId không tồn tại`);
    }
    if (c.endDate.getTime() < c.startDate.getTime()) {
      errors.push(`Contract ${c.contractNumber} có endDate < startDate`);
    }
    if (c.contractValue.lt(0)) {
      errors.push(`Contract ${c.contractNumber} có contractValue âm`);
    }
    if (c.approvedById !== null && c.approvedById === c.createdById) {
      errors.push(`Contract ${c.contractNumber} vi phạm Maker-Checker (approvedById === createdById)`);
    }
    if (c.status === ContractStatus.ACTIVE && !c.approvedById) {
      errors.push(`Contract ${c.contractNumber} ACTIVE nhưng thiếu approvedById`);
    }
  }

  return {
    name: 'Operations P6 Integrity Check',
    passed: errors.length === 0,
    message:
      errors.length === 0
        ? `Hợp lệ: ${data.vendors.length} NCC, ${data.assets.length} tài sản, ${data.maintenancePlans.length} kế hoạch PM, ${data.workOrders.length} WorkOrders, ${data.inventoryItems.length} vật tư (${data.stockTransactions.length} giao dịch sổ cái khớp chính xác), ${data.contracts.length} hợp đồng.`
        : `Phát hiện ${errors.length} vi phạm toàn vẹn dữ liệu vận hành Prompt 6.`,
    errors,
  };
}
