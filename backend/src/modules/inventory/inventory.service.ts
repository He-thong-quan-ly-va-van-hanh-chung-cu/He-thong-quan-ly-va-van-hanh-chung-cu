// =========================================================================
// SINGLE AUTHORITATIVE INVENTORY SERVICE (ATOMIC FOR UPDATE LEDGER)
// Prompt 6/10:
//   - Mọi biến động tồn kho PHẢI đi qua recordStockTransaction()
//   - SELECT "InventoryItem" ... FOR UPDATE bên trong transaction
//   - Chặn âm kho, chặn quantity <= 0, bỏ qua quantityBefore/After từ client
//   - Idempotency bền vững qua StockTransaction.idempotencyKey @unique
//   - Kiểm tra chặt chẽ Vendor ACTIVE, WorkOrder đang mở & phân công kỹ thuật
// =========================================================================

import {
  AuditSeverity,
  InventoryItemStatus,
  Prisma,
  Role,
  StockTransactionType,
  VendorStatus,
  WorkOrderStatus,
} from '@prisma/client';
import { writeAuditLog } from '../audit/audit.service';
import { userHasPermission } from '../rbac/rbac.service';

export interface StockTransactionInput {
  inventoryItemId: number;
  transactionType: StockTransactionType;
  quantity: Prisma.Decimal;
  direction?: 'INCREASE' | 'DECREASE'; // bắt buộc cho ADJUSTMENT
  vendorId?: number | null;
  workOrderId?: number | null;
  reason: string;
  referenceNumber?: string | null;
  idempotencyKey?: string | null;
  actor: NonNullable<Express.Request['user']>;
  auditCtx?: Record<string, any>;
}

/**
 * Pure helper tính toán tồn kho mới bằng Prisma.Decimal (chặn mọi số âm).
 */
export function computeNewStockBalance(
  quantityBefore: Prisma.Decimal,
  transactionType: StockTransactionType,
  quantity: Prisma.Decimal,
  direction?: 'INCREASE' | 'DECREASE'
): { ok: true; quantityAfter: Prisma.Decimal } | { ok: false; errorCode: string; message: string } {
  if (quantity.lte(0)) {
    return { ok: false, errorCode: 'INVALID_QTY', message: 'Số lượng giao dịch phải lớn hơn 0.' };
  }
  if (quantityBefore.lt(0)) {
    return { ok: false, errorCode: 'CORRUPT_STOCK', message: 'Tồn kho hiện tại không hợp lệ.' };
  }

  let quantityAfter: Prisma.Decimal;
  if (transactionType === StockTransactionType.RECEIPT || transactionType === StockTransactionType.RETURN) {
    quantityAfter = quantityBefore.plus(quantity);
  } else if (transactionType === StockTransactionType.ISSUE) {
    quantityAfter = quantityBefore.minus(quantity);
    if (quantityAfter.lt(0)) {
      return {
        ok: false,
        errorCode: 'INSUFFICIENT_STOCK',
        message: `Tồn kho không đủ để xuất (hiện có ${quantityBefore.toFixed(3)}, yêu cầu xuất ${quantity.toFixed(3)}).`,
      };
    }
  } else if (transactionType === StockTransactionType.ADJUSTMENT) {
    if (direction !== 'INCREASE' && direction !== 'DECREASE') {
      return { ok: false, errorCode: 'INVALID_DIRECTION', message: 'Điều chỉnh kho bắt buộc chỉ định direction (INCREASE hoặc DECREASE).' };
    }
    quantityAfter = direction === 'INCREASE' ? quantityBefore.plus(quantity) : quantityBefore.minus(quantity);
    if (quantityAfter.lt(0)) {
      return {
        ok: false,
        errorCode: 'INSUFFICIENT_STOCK',
        message: `Điều chỉnh giảm làm tồn kho âm (hiện có ${quantityBefore.toFixed(3)}, giảm ${quantity.toFixed(3)}).`,
      };
    }
  } else {
    return { ok: false, errorCode: 'INVALID_TYPE', message: 'Loại giao dịch kho không hợp lệ.' };
  }

  return {
    ok: true,
    quantityAfter: quantityAfter.toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP),
  };
}

function sameIdempotentPayload(existing: any, input: StockTransactionInput): boolean {
  const sameItem = existing.inventoryItemId === input.inventoryItemId;
  const sameType = existing.transactionType === input.transactionType;
  const sameQty = new Prisma.Decimal(existing.quantity).equals(input.quantity);
  const sameVendor = (existing.vendorId ?? null) === (input.vendorId ?? null);
  const sameWo = (existing.workOrderId ?? null) === (input.workOrderId ?? null);
  return sameItem && sameType && sameQty && sameVendor && sameWo;
}

export async function recordStockTransaction(
  prisma: any,
  input: StockTransactionInput
): Promise<{ transaction: any; item: any; idempotentReplay: boolean }> {
  const cleanKey = input.idempotencyKey ? String(input.idempotencyKey).trim().slice(0, 128) : null;

  // Check idempotency key early (also guarded by DB unique constraint inside tx)
  if (cleanKey) {
    const existingTx = await prisma.stockTransaction.findUnique({
      where: { idempotencyKey: cleanKey },
      include: { inventoryItem: true, vendor: { select: { id: true, vendorCode: true, legalName: true } }, workOrder: { select: { id: true, workOrderNumber: true, status: true } } },
    });
    if (existingTx) {
      if (!sameIdempotentPayload(existingTx, input)) {
        const err: any = new Error('IDEMPOTENCY_CONFLICT: Khóa Idempotency-Key đã được dùng cho một giao dịch kho khác.');
        err.statusCode = 409;
        throw err;
      }
      return { transaction: existingTx, item: existingTx.inventoryItem, idempotentReplay: true };
    }
  }

  try {
    return await prisma.$transaction(async (tx: any) => {
      // 1. Lock InventoryItem FOR UPDATE
      const locked = await tx.$queryRaw`
        SELECT id FROM "InventoryItem" WHERE id = ${input.inventoryItemId} FOR UPDATE
      `;
      if (!Array.isArray(locked) || locked.length === 0) {
        const err: any = new Error('ITEM_NOT_FOUND: Không tìm thấy vật tư kho.');
        err.statusCode = 404;
        throw err;
      }

      // 2. Re-read InventoryItem after lock
      const item = await tx.inventoryItem.findUnique({ where: { id: input.inventoryItemId } });
      if (!item) {
        const err: any = new Error('ITEM_NOT_FOUND: Không tìm thấy vật tư kho.');
        err.statusCode = 404;
        throw err;
      }
      if (item.status !== InventoryItemStatus.ACTIVE) {
        const err: any = new Error('ITEM_INACTIVE: Vật tư đã ngừng hoạt động, không thể giao dịch.');
        err.statusCode = 409;
        throw err;
      }

      // 3. Validate vendor & workOrder references
      if (input.vendorId) {
        const vendor = await tx.vendor.findUnique({ where: { id: input.vendorId }, select: { id: true, status: true } });
        if (!vendor) {
          const err: any = new Error('VENDOR_NOT_FOUND: Không tìm thấy nhà cung cấp.');
          err.statusCode = 404;
          throw err;
        }
        if (input.transactionType === StockTransactionType.RECEIPT && vendor.status !== VendorStatus.ACTIVE) {
          const err: any = new Error('VENDOR_INACTIVE: Nhà cung cấp đã ngừng hợp tác, không thể nhập kho mới.');
          err.statusCode = 409;
          throw err;
        }
      }

      if (input.transactionType === StockTransactionType.ISSUE || input.transactionType === StockTransactionType.RETURN) {
        if (input.workOrderId) {
          const wo = await tx.workOrder.findUnique({
            where: { id: input.workOrderId },
            select: { id: true, status: true, assignedTechnicianId: true },
          });
          if (!wo) {
            const err: any = new Error('WORK_ORDER_NOT_FOUND: Không tìm thấy WorkOrder.');
            err.statusCode = 404;
            throw err;
          }
          if (
            input.transactionType === StockTransactionType.ISSUE &&
            ![WorkOrderStatus.OPEN, WorkOrderStatus.ASSIGNED, WorkOrderStatus.IN_PROGRESS].includes(wo.status)
          ) {
            const err: any = new Error('WORK_ORDER_CLOSED: Không thể xuất vật tư cho WorkOrder đã hoàn tất hoặc đã hủy.');
            err.statusCode = 409;
            throw err;
          }
          const permPrincipal = { permissions: Array.isArray(input.actor.permissions) ? input.actor.permissions : [] };
          const isManagerOrAssign =
            input.actor.role === Role.ADMIN ||
            userHasPermission(permPrincipal, 'maintenance.assign') ||
            userHasPermission(permPrincipal, 'workorders.view_all');
          if (input.transactionType === StockTransactionType.ISSUE && !isManagerOrAssign && wo.assignedTechnicianId !== input.actor.id) {
            const err: any = new Error('FORBIDDEN_WORK_ORDER: Bạn chỉ được xuất vật tư cho WorkOrder được phân công cho mình.');
            err.statusCode = 403;
            throw err;
          }
        }
      }

      // 4. Compute exact Decimal balance
      const quantityBefore = new Prisma.Decimal(item.quantityOnHand).toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP);
      const calc = computeNewStockBalance(quantityBefore, input.transactionType, input.quantity, input.direction);
      if (!calc.ok) {
        const err: any = new Error(`${calc.errorCode}: ${calc.message}`);
        err.statusCode = calc.errorCode === 'INSUFFICIENT_STOCK' ? 409 : 400;
        throw err;
      }

      // 5. Update InventoryItem balance
      const updatedItem = await tx.inventoryItem.update({
        where: { id: item.id },
        data: { quantityOnHand: calc.quantityAfter, updatedById: input.actor.id },
      });

      // 6. Insert immutable StockTransaction ledger entry
      const createdTx = await tx.stockTransaction.create({
        data: {
          inventoryItemId: item.id,
          transactionType: input.transactionType,
          quantity: input.quantity.toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP),
          quantityBefore,
          quantityAfter: calc.quantityAfter,
          vendorId: input.vendorId ?? null,
          workOrderId: input.workOrderId ?? null,
          performedById: input.actor.id,
          reason: input.reason.trim().slice(0, 500),
          referenceNumber: input.referenceNumber ? String(input.referenceNumber).trim().slice(0, 100) : null,
          idempotencyKey: cleanKey,
        },
        include: {
          inventoryItem: { select: { id: true, sku: true, name: true, unit: true, quantityOnHand: true, minimumStock: true } },
          vendor: { select: { id: true, vendorCode: true, legalName: true } },
          workOrder: { select: { id: true, workOrderNumber: true, status: true } },
          performedBy: { select: { id: true, fullName: true } },
        },
      });

      // 7. Write AuditLog
      await writeAuditLog(
        {
          ...(input.auditCtx || {}),
          actorUserId: input.actor.id,
          action: `INVENTORY_${input.transactionType}`,
          entityType: 'StockTransaction',
          entityId: createdTx.id,
          severity: input.transactionType === StockTransactionType.ADJUSTMENT ? AuditSeverity.WARNING : AuditSeverity.INFO,
          beforeData: { inventoryItemId: item.id, quantityOnHand: quantityBefore.toFixed(3) },
          afterData: {
            inventoryItemId: item.id,
            transactionType: input.transactionType,
            quantity: input.quantity.toFixed(3),
            quantityAfter: calc.quantityAfter.toFixed(3),
            workOrderId: input.workOrderId ?? null,
            vendorId: input.vendorId ?? null,
          },
          reason: input.reason,
        },
        tx
      );

      return { transaction: createdTx, item: updatedItem, idempotentReplay: false };
    });
  } catch (err: any) {
    if (err?.code === 'P2002' && cleanKey) {
      const existingTx = await prisma.stockTransaction.findUnique({
        where: { idempotencyKey: cleanKey },
        include: { inventoryItem: true, vendor: { select: { id: true, vendorCode: true, legalName: true } }, workOrder: { select: { id: true, workOrderNumber: true, status: true } } },
      });
      if (existingTx) {
        if (!sameIdempotentPayload(existingTx, input)) {
          const conflictErr: any = new Error('IDEMPOTENCY_CONFLICT: Khóa Idempotency-Key đã được dùng cho một giao dịch kho khác.');
          conflictErr.statusCode = 409;
          throw conflictErr;
        }
        return { transaction: existingTx, item: existingTx.inventoryItem, idempotentReplay: true };
      }
    }
    throw err;
  }
}
