// =========================================================================
// DỊCH VỤ CẢNH BÁO HẾT HẠN HỢP ĐỒNG (IDEMPOTENT, INTERNAL-ONLY)
// Prompt 6/10:
//   - Cảnh báo 60 ngày, 30 ngày trước hết hạn và khi EXPIRED
//   - TUYỆT ĐỐI không gửi cho hợp đồng TERMINATED/DRAFT/PENDING_APPROVAL
//   - Idempotency đảm bảo bởi ContractExpiryReminder @@unique([contractId, reminderType])
//   - Tái sử dụng Notification với targetRoom = 'INTERNAL_CONTRACTS' (Cư dân KHÔNG bao giờ thấy)
// =========================================================================

import {
  AuditSeverity,
  ContractReminderType,
  ContractStatus,
  NotificationPriority,
  NotificationTargetScope,
} from '@prisma/client';
import { writeAuditLog } from '../audit/audit.service';
import { emitNewNotification } from '../notifications/notifications.socket';
import { INTERNAL_CONTRACTS_AUDIENCES } from '../notifications/notification-audience.policy';

export const INTERNAL_CONTRACTS_NOTIFICATION_TARGET = 'INTERNAL_CONTRACTS';

export interface ExpiryReminderDecision {
  reminderType: ContractReminderType | null;
  daysRemaining: number;
  shouldMarkExpired: boolean;
}

/**
 * Pure helper tính loại cảnh báo hết hạn cho hợp đồng theo UTC.
 */
export function evaluateContractExpiry(
  contract: { status: ContractStatus | string; endDate: Date },
  now: Date = new Date()
): ExpiryReminderDecision {
  const diffMs = contract.endDate.getTime() - now.getTime();
  const daysRemaining = Math.ceil(diffMs / 86_400_000);

  if (contract.status !== ContractStatus.ACTIVE && contract.status !== ContractStatus.EXPIRED) {
    return { reminderType: null, daysRemaining, shouldMarkExpired: false };
  }
  if (diffMs < 0) {
    return {
      reminderType: ContractReminderType.EXPIRED,
      daysRemaining,
      shouldMarkExpired: contract.status === ContractStatus.ACTIVE,
    };
  }
  if (contract.status === ContractStatus.ACTIVE && daysRemaining <= 30) {
    return { reminderType: ContractReminderType.BEFORE_30_DAYS, daysRemaining, shouldMarkExpired: false };
  }
  if (contract.status === ContractStatus.ACTIVE && daysRemaining <= 60) {
    return { reminderType: ContractReminderType.BEFORE_60_DAYS, daysRemaining, shouldMarkExpired: false };
  }
  return { reminderType: null, daysRemaining, shouldMarkExpired: false };
}

export async function dispatchContractExpiryReminders(
  prisma: any,
  options: { now?: Date; actorUserId?: number | null; auditCtx?: Record<string, any> } = {}
): Promise<{
  scanned: number;
  dispatched: number;
  skippedDuplicates: number;
  markedExpired: number;
  reminders: Array<{ contractId: number; contractNumber: string; reminderType: ContractReminderType; notificationId: number | null }>;
}> {
  const now = options.now ?? new Date();
  const upperWindow = new Date(now.getTime() + 61 * 86_400_000);

  const candidates = await prisma.contract.findMany({
    where: {
      status: { in: [ContractStatus.ACTIVE, ContractStatus.EXPIRED] },
      endDate: { lte: upperWindow },
    },
    include: { vendor: { select: { id: true, legalName: true, vendorCode: true } } },
    orderBy: [{ endDate: 'asc' }, { id: 'asc' }],
  });

  let dispatched = 0;
  let skippedDuplicates = 0;
  let markedExpired = 0;
  const reminders: Array<{
    contractId: number;
    contractNumber: string;
    reminderType: ContractReminderType;
    notificationId: number | null;
  }> = [];

  for (const contract of candidates) {
    const decision = evaluateContractExpiry(contract, now);
    if (!decision.reminderType) continue;

    try {
      const outcome = await prisma.$transaction(async (tx: any) => {
        await tx.$queryRaw`SELECT id FROM "Contract" WHERE id = ${contract.id} FOR UPDATE`;
        const live = await tx.contract.findUnique({ where: { id: contract.id } });
        if (!live || (live.status !== ContractStatus.ACTIVE && live.status !== ContractStatus.EXPIRED)) {
          return { action: 'SKIP' as const };
        }

        let didExpire = false;
        if (decision.shouldMarkExpired && live.status === ContractStatus.ACTIVE) {
          await tx.contract.update({
            where: { id: live.id },
            data: { status: ContractStatus.EXPIRED },
          });
          didExpire = true;
        }

        const existingReminder = await tx.contractExpiryReminder.findUnique({
          where: {
            contractId_reminderType: {
              contractId: live.id,
              reminderType: decision.reminderType!,
            },
          },
          select: { id: true },
        });
        if (existingReminder) {
          return { action: 'DUP' as const, didExpire };
        }

        const label =
          decision.reminderType === ContractReminderType.EXPIRED
            ? 'đã hết hạn'
            : decision.reminderType === ContractReminderType.BEFORE_30_DAYS
              ? `sắp hết hạn trong ${Math.max(0, decision.daysRemaining)} ngày (mốc 30 ngày)`
              : `sắp hết hạn trong ${Math.max(0, decision.daysRemaining)} ngày (mốc 60 ngày)`;

        const notif = await tx.notification.create({
          data: {
            title: `[Nội bộ] Hợp đồng ${live.contractNumber} ${label}`,
            content: `Hợp đồng "${live.name}" (${live.contractNumber}) với nhà cung cấp ${contract.vendor?.legalName || `#${live.vendorId}`} ${label} (ngày kết thúc: ${live.endDate.toISOString().slice(0, 10)}). Vui lòng bộ phận Kế toán/Vận hành/Quản trị viên rà soát gia hạn hoặc nghiệm thu.`,
            targetScope: NotificationTargetScope.MULTI,
            targetRoom: null,
            targetRoomId: null,
            priority:
              decision.reminderType === ContractReminderType.EXPIRED
                ? NotificationPriority.URGENT
                : NotificationPriority.HIGH,
            entityType: 'Contract',
            entityId: String(live.id),
            targetPath: '/contracts',
            authorId: options.actorUserId ?? null,
            audiences: {
              create: INTERNAL_CONTRACTS_AUDIENCES,
            },
          },
          include: {
            author: { select: { id: true, fullName: true, role: true, department: true, username: true } },
            audiences: true,
          },
        });

        await tx.contractExpiryReminder.create({
          data: {
            contractId: live.id,
            reminderType: decision.reminderType!,
            notificationId: notif.id,
            recipientScope: INTERNAL_CONTRACTS_NOTIFICATION_TARGET,
          },
        });

        await writeAuditLog(
          {
            ...(options.auditCtx || {}),
            actorUserId: options.actorUserId ?? options.auditCtx?.actorUserId ?? null,
            action: 'CONTRACT_EXPIRY_REMINDER_SENT',
            entityType: 'Contract',
            entityId: live.id,
            severity: decision.reminderType === ContractReminderType.EXPIRED ? AuditSeverity.WARNING : AuditSeverity.INFO,
            afterData: {
              contractNumber: live.contractNumber,
              reminderType: decision.reminderType,
              notificationId: notif.id,
              markedExpired: didExpire,
            },
          },
          tx
        );

        return { action: 'SENT' as const, notification: notif, didExpire };
      });

      if (outcome.action === 'SKIP') continue;
      if (outcome.didExpire) markedExpired++;
      if (outcome.action === 'DUP') {
        skippedDuplicates++;
        continue;
      }

      dispatched++;
      reminders.push({
        contractId: contract.id,
        contractNumber: contract.contractNumber,
        reminderType: decision.reminderType,
        notificationId: outcome.notification?.id ?? null,
      });

      try {
        emitNewNotification({
          id: outcome.notification.id,
          title: outcome.notification.title,
          content: outcome.notification.content,
          targetScope: outcome.notification.targetScope,
          targetRoom: outcome.notification.targetRoom,
          targetRoomId: null,
          targetDepartment: null,
          targetRole: null,
          targetUserId: null,
          priority: outcome.notification.priority,
          entityType: outcome.notification.entityType,
          entityId: outcome.notification.entityId,
          targetPath: outcome.notification.targetPath,
          audiences: outcome.notification.audiences,
          authorId: outcome.notification.authorId,
          author: outcome.notification.author,
          createdAt: outcome.notification.createdAt,
        });
      } catch {
        // fail-safe realtime
      }
    } catch (err: any) {
      if (err?.code === 'P2002') {
        skippedDuplicates++;
        continue;
      }
      throw err;
    }
  }

  return { scanned: candidates.length, dispatched, skippedDuplicates, markedExpired, reminders };
}
