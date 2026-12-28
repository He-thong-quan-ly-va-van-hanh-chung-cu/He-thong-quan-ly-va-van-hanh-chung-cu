// =========================================================================
// INTEGRATION TEST SETUP & SAFETY HARNESS
// Phụ trách: Senior Backend Engineer
// Mục đích: Xác minh an toàn tuyệt đối kết nối Database trước khi chạy test,
//           cung cấp ResourceTracker để theo dõi và dọn dẹp dữ liệu fixture.
// =========================================================================
import crypto from 'crypto';
import { URL } from 'url';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';

/**
 * Tạo JWT kèm `sid` và lưu bản ghi UserSession thật trên PostgreSQL test.
 * Đảm bảo mọi integration test đều đi qua kiểm tra session nghiêm ngặt (không fallback legacy).
 */
export async function createTestSessionToken(
  prisma: any,
  user: {
    id: number;
    role: string;
    department?: string | null;
    username?: string;
    fullName?: string;
    roomId?: number | null;
    tokenVersion?: number;
  },
  secret: string,
  expiresIn: jwt.SignOptions['expiresIn'] = '1h'
): Promise<string> {
  const sessionId = crypto.randomUUID();
  const token = jwt.sign(
    {
      id: user.id,
      role: user.role,
      department: user.department ?? null,
      username: user.username,
      fullName: user.fullName,
      roomId: user.roomId ?? null,
      tv: typeof user.tokenVersion === 'number' ? user.tokenVersion : 0,
      sid: sessionId,
    },
    secret,
    { algorithm: 'HS256', expiresIn }
  );

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  await prisma.userSession.create({
    data: {
      sessionId,
      userId: user.id,
      tokenHash,
      userAgent: 'integration-test/1.0',
      ipAddress: '127.0.0.1',
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });

  return token;
}

/**
 * Lớp theo dõi và dọn dẹp tài nguyên (ResourceTracker)
 * Theo dõi chính xác ID của mọi bản ghi do test sinh ra,
 * bảo đảm dọn dẹp theo đúng thứ tự phân cấp khóa ngoại (Foreign Key Hierarchy).
 */
export class ResourceTracker {
  private paymentIds: number[] = [];
  private invoiceIds: number[] = [];
  private mediaAssetIds: number[] = [];
  private ticketIds: number[] = [];
  private feedbackIds: number[] = [];
  private notificationIds: number[] = [];
  private emergencyAlertIds: number[] = [];
  private ticketQuoteIds: number[] = [];
  private buildingDocumentIds: number[] = [];
  private vehicleIds: number[] = [];
  private householdMemberIds: number[] = [];
  private contractExpiryReminderIds: number[] = [];
  private stockTransactionIds: number[] = [];
  private maintenanceRunIds: number[] = [];
  private workOrderIds: number[] = [];
  private maintenancePlanIds: number[] = [];
  private contractIds: number[] = [];
  private assetIds: number[] = [];
  private inventoryItemIds: number[] = [];
  private vendorIds: number[] = [];
  private securityLogIds: number[] = [];
  private reportExportJobIds: number[] = [];
  private checklistRunItemIds: number[] = [];
  private checklistRunIds: number[] = [];
  private checklistTemplateIds: number[] = [];
  private shiftAssignmentIds: number[] = [];
  private shiftScheduleIds: number[] = [];
  private visitorLogIds: number[] = [];
  private userIds: number[] = [];
  private roomIds: number[] = [];

  trackSecurityLog(id: number): void {
    if (id && !this.securityLogIds.includes(id)) this.securityLogIds.push(id);
  }
  trackReportExportJob(id: number): void {
    if (id && !this.reportExportJobIds.includes(id)) this.reportExportJobIds.push(id);
  }
  trackChecklistRunItem(id: number): void {
    if (id && !this.checklistRunItemIds.includes(id)) this.checklistRunItemIds.push(id);
  }
  trackChecklistRun(id: number): void {
    if (id && !this.checklistRunIds.includes(id)) this.checklistRunIds.push(id);
  }
  trackChecklistTemplate(id: number): void {
    if (id && !this.checklistTemplateIds.includes(id)) this.checklistTemplateIds.push(id);
  }
  trackShiftAssignment(id: number): void {
    if (id && !this.shiftAssignmentIds.includes(id)) this.shiftAssignmentIds.push(id);
  }
  trackShiftSchedule(id: number): void {
    if (id && !this.shiftScheduleIds.includes(id)) this.shiftScheduleIds.push(id);
  }
  trackVisitorLog(id: number): void {
    if (id && !this.visitorLogIds.includes(id)) this.visitorLogIds.push(id);
  }

  trackContractExpiryReminder(id: number): void {
    if (id && !this.contractExpiryReminderIds.includes(id)) this.contractExpiryReminderIds.push(id);
  }
  trackStockTransaction(id: number): void {
    if (id && !this.stockTransactionIds.includes(id)) this.stockTransactionIds.push(id);
  }
  trackMaintenanceRun(id: number): void {
    if (id && !this.maintenanceRunIds.includes(id)) this.maintenanceRunIds.push(id);
  }
  trackWorkOrder(id: number): void {
    if (id && !this.workOrderIds.includes(id)) this.workOrderIds.push(id);
  }
  trackMaintenancePlan(id: number): void {
    if (id && !this.maintenancePlanIds.includes(id)) this.maintenancePlanIds.push(id);
  }
  trackContract(id: number): void {
    if (id && !this.contractIds.includes(id)) this.contractIds.push(id);
  }
  trackAsset(id: number): void {
    if (id && !this.assetIds.includes(id)) this.assetIds.push(id);
  }
  trackInventoryItem(id: number): void {
    if (id && !this.inventoryItemIds.includes(id)) this.inventoryItemIds.push(id);
  }
  trackVendor(id: number): void {
    if (id && !this.vendorIds.includes(id)) this.vendorIds.push(id);
  }

  trackBuildingDocument(id: number): void {
    if (id && !this.buildingDocumentIds.includes(id)) {
      this.buildingDocumentIds.push(id);
    }
  }

  trackVehicle(id: number): void {
    if (id && !this.vehicleIds.includes(id)) {
      this.vehicleIds.push(id);
    }
  }

  trackHouseholdMember(id: number): void {
    if (id && !this.householdMemberIds.includes(id)) {
      this.householdMemberIds.push(id);
    }
  }

  trackEmergencyAlert(id: number): void {
    if (id && !this.emergencyAlertIds.includes(id)) {
      this.emergencyAlertIds.push(id);
    }
  }

  trackTicketQuote(id: number): void {
    if (id && !this.ticketQuoteIds.includes(id)) {
      this.ticketQuoteIds.push(id);
    }
  }

  trackMediaAsset(id: number): void {
    if (id && !this.mediaAssetIds.includes(id)) {
      this.mediaAssetIds.push(id);
    }
  }

  trackPayment(id: number): void {
    if (id && !this.paymentIds.includes(id)) {
      this.paymentIds.push(id);
    }
  }

  trackInvoice(id: number): void {
    if (id && !this.invoiceIds.includes(id)) {
      this.invoiceIds.push(id);
    }
  }

  trackTicket(id: number): void {
    if (id && !this.ticketIds.includes(id)) {
      this.ticketIds.push(id);
    }
  }

  trackFeedback(id: number): void {
    if (id && !this.feedbackIds.includes(id)) {
      this.feedbackIds.push(id);
    }
  }

  trackNotification(id: number): void {
    if (id && !this.notificationIds.includes(id)) {
      this.notificationIds.push(id);
    }
  }

  trackUser(id: number): void {
    if (id && !this.userIds.includes(id)) {
      this.userIds.push(id);
    }
  }

  trackRoom(id: number): void {
    if (id && !this.roomIds.includes(id)) {
      this.roomIds.push(id);
    }
  }

  getTrackedCount(): {
    payments: number;
    invoices: number;
    mediaAssets: number;
    tickets: number;
    feedbacks: number;
    notifications: number;
    users: number;
    rooms: number;
  } {
    return {
      payments: this.paymentIds.length,
      invoices: this.invoiceIds.length,
      mediaAssets: this.mediaAssetIds.length,
      tickets: this.ticketIds.length,
      feedbacks: this.feedbackIds.length,
      notifications: this.notificationIds.length,
      users: this.userIds.length,
      rooms: this.roomIds.length,
    };
  }

  /**
   * Dọn dẹp dữ liệu an toàn theo thứ tự ngược của cây khóa ngoại (Foreign Key Hierarchy):
   * 1. Payment (phụ thuộc Invoice qua invoiceId)
   * 2. Invoice (phụ thuộc Room qua roomId)
   * 2.5. MediaAsset (phụ thuộc Ticket qua ticketId, User qua uploaderId)
   * 3. Ticket (phụ thuộc Room qua roomId, User qua residentId và technicianId)
   * 4. Feedback (phụ thuộc Room qua roomId, User qua residentId)
   * 5. User (phụ thuộc Room qua roomId)
   * 6. Room (gốc của quan hệ)
   */
  async cleanup(prisma: any, cleanupPrisma?: any): Promise<{
    cleanedPayments: number;
    cleanedInvoices: number;
    cleanedMediaAssets: number;
    cleanedTickets: number;
    cleanedFeedbacks: number;
    cleanedNotifications: number;
    cleanedUsers: number;
    cleanedRooms: number;
    failed: any[];
  }> {
    const db = cleanupPrisma ?? prisma;
    const failed: any[] = [];
    let cleanedPayments = 0;
    let cleanedInvoices = 0;
    let cleanedTickets = 0;
    let cleanedFeedbacks = 0;
    let cleanedNotifications = 0;
    let cleanedUsers = 0;
    let cleanedRooms = 0;

    // -2. Prompt 7 & Prompt 9 tables (strict reverse FK hierarchy; SecurityLog children before parents)
    if (this.reportExportJobIds.length > 0 && typeof db.reportExportJob?.deleteMany === 'function') {
      try { await db.reportExportJob.deleteMany({ where: { id: { in: this.reportExportJobIds } } }); } catch (err: any) { failed.push({ type: 'ReportExportJob', id: 'batch', error: err.message }); }
    }
    if (this.securityLogIds.length > 0 && typeof db.securityLog?.deleteMany === 'function') {
      try {
        await db.securityLog.deleteMany({ where: { relatedLogId: { in: this.securityLogIds } } });
        await db.securityLog.deleteMany({ where: { id: { in: this.securityLogIds } } });
      } catch (err: any) { failed.push({ type: 'SecurityLog', id: 'batch', error: err.message }); }
    }
    if (this.checklistRunItemIds.length > 0 && typeof db.checklistRunItem?.deleteMany === 'function') {
      try { await db.checklistRunItem.deleteMany({ where: { id: { in: this.checklistRunItemIds } } }); } catch (err: any) { failed.push({ type: 'ChecklistRunItem', id: 'batch', error: err.message }); }
    }
    if (this.checklistRunIds.length > 0 && typeof db.checklistRun?.deleteMany === 'function') {
      try {
        await db.checklistRunItem?.deleteMany?.({ where: { checklistRunId: { in: this.checklistRunIds } } });
        await db.checklistRun.deleteMany({ where: { id: { in: this.checklistRunIds } } });
      } catch (err: any) { failed.push({ type: 'ChecklistRun', id: 'batch', error: err.message }); }
    }
    if (this.checklistTemplateIds.length > 0 && typeof db.checklistTemplate?.deleteMany === 'function') {
      try {
        await db.checklistTemplateItem?.deleteMany?.({ where: { templateId: { in: this.checklistTemplateIds } } });
        await db.checklistTemplate.deleteMany({ where: { previousTemplateId: { in: this.checklistTemplateIds } } });
        await db.checklistTemplate.deleteMany({ where: { id: { in: this.checklistTemplateIds } } });
      } catch (err: any) { failed.push({ type: 'ChecklistTemplate', id: 'batch', error: err.message }); }
    }
    if (this.shiftAssignmentIds.length > 0 && typeof db.shiftAssignment?.deleteMany === 'function') {
      try { await db.shiftAssignment.deleteMany({ where: { id: { in: this.shiftAssignmentIds } } }); } catch (err: any) { failed.push({ type: 'ShiftAssignment', id: 'batch', error: err.message }); }
    }
    if (this.shiftScheduleIds.length > 0 && typeof db.shiftSchedule?.deleteMany === 'function') {
      try {
        await db.shiftAssignment?.deleteMany?.({ where: { shiftScheduleId: { in: this.shiftScheduleIds } } });
        await db.shiftSchedule.deleteMany({ where: { id: { in: this.shiftScheduleIds } } });
      } catch (err: any) { failed.push({ type: 'ShiftSchedule', id: 'batch', error: err.message }); }
    }
    if (this.visitorLogIds.length > 0 && typeof db.visitorLog?.deleteMany === 'function') {
      try { await db.visitorLog.deleteMany({ where: { id: { in: this.visitorLogIds } } }); } catch (err: any) { failed.push({ type: 'VisitorLog', id: 'batch', error: err.message }); }
    }

    // -1. Prompt 6 tables (strict reverse FK hierarchy)
    if (this.contractExpiryReminderIds.length > 0 && typeof db.contractExpiryReminder?.deleteMany === 'function') {
      try { await db.contractExpiryReminder.deleteMany({ where: { id: { in: this.contractExpiryReminderIds } } }); } catch (err: any) { failed.push({ type: 'ContractExpiryReminder', id: 'batch', error: err.message }); }
    }
    if (this.stockTransactionIds.length > 0 && typeof db.stockTransaction?.deleteMany === 'function') {
      try { await db.stockTransaction.deleteMany({ where: { id: { in: this.stockTransactionIds } } }); } catch (err: any) { failed.push({ type: 'StockTransaction', id: 'batch', error: err.message }); }
    }
    if (this.maintenanceRunIds.length > 0 && typeof db.preventiveMaintenanceRun?.deleteMany === 'function') {
      try { await db.preventiveMaintenanceRun.deleteMany({ where: { id: { in: this.maintenanceRunIds } } }); } catch (err: any) { failed.push({ type: 'PreventiveMaintenanceRun', id: 'batch', error: err.message }); }
    }
    if (this.workOrderIds.length > 0 && typeof db.workOrder?.deleteMany === 'function') {
      try { await db.workOrder.deleteMany({ where: { id: { in: this.workOrderIds } } }); } catch (err: any) { failed.push({ type: 'WorkOrder', id: 'batch', error: err.message }); }
    }
    if (this.maintenancePlanIds.length > 0 && typeof db.preventiveMaintenancePlan?.deleteMany === 'function') {
      try { await db.preventiveMaintenancePlan.deleteMany({ where: { id: { in: this.maintenancePlanIds } } }); } catch (err: any) { failed.push({ type: 'PreventiveMaintenancePlan', id: 'batch', error: err.message }); }
    }
    if (this.contractIds.length > 0 && typeof db.contract?.deleteMany === 'function') {
      try { await db.contract.deleteMany({ where: { id: { in: this.contractIds } } }); } catch (err: any) { failed.push({ type: 'Contract', id: 'batch', error: err.message }); }
    }
    if (this.assetIds.length > 0 && typeof db.asset?.deleteMany === 'function') {
      try { await db.asset.deleteMany({ where: { id: { in: this.assetIds } } }); } catch (err: any) { failed.push({ type: 'Asset', id: 'batch', error: err.message }); }
    }
    if (this.inventoryItemIds.length > 0 && typeof db.inventoryItem?.deleteMany === 'function') {
      try { await db.inventoryItem.deleteMany({ where: { id: { in: this.inventoryItemIds } } }); } catch (err: any) { failed.push({ type: 'InventoryItem', id: 'batch', error: err.message }); }
    }
    if (this.vendorIds.length > 0 && typeof db.vendor?.deleteMany === 'function') {
      try { await db.vendor.deleteMany({ where: { id: { in: this.vendorIds } } }); } catch (err: any) { failed.push({ type: 'Vendor', id: 'batch', error: err.message }); }
    }

    // 0. Prompt 5 tables referencing MediaAsset / HouseholdMember / Room / User
    if (this.buildingDocumentIds.length > 0 && typeof db.buildingDocument?.deleteMany === 'function') {
      try {
        await db.buildingDocument.deleteMany({ where: { id: { in: this.buildingDocumentIds } } });
      } catch (err: any) {
        failed.push({ type: 'BuildingDocument', id: 'batch', error: err.message });
      }
    }
    if (this.vehicleIds.length > 0 && typeof db.vehicle?.deleteMany === 'function') {
      try {
        await db.vehicle.deleteMany({ where: { id: { in: this.vehicleIds } } });
      } catch (err: any) {
        failed.push({ type: 'Vehicle', id: 'batch', error: err.message });
      }
    }
    if (this.householdMemberIds.length > 0 && typeof db.householdMember?.deleteMany === 'function') {
      try {
        await db.householdMember.deleteMany({ where: { id: { in: this.householdMemberIds } } });
      } catch (err: any) {
        failed.push({ type: 'HouseholdMember', id: 'batch', error: err.message });
      }
    }

    // 1. Xóa Payments trước
    for (const id of [...this.paymentIds].reverse()) {
      try {
        await db.payment.delete({ where: { id } });
        cleanedPayments++;
      } catch (err: any) {
        if (err.code !== 'P2025') {
          failed.push({ type: 'Payment', id, error: err.message });
        }
      }
    }

    // 2. Xóa Invoices tiếp theo
    for (const id of [...this.invoiceIds].reverse()) {
      try {
        await db.invoice.delete({ where: { id } });
        cleanedInvoices++;
      } catch (err: any) {
        if (err.code !== 'P2025') {
          failed.push({ type: 'Invoice', id, error: err.message });
        }
      }
    }

    // 2.5. Xóa MediaAssets trước khi xóa Ticket và User
    let cleanedMediaAssets = 0;
    for (const id of [...this.mediaAssetIds].reverse()) {
      try {
        await db.mediaAsset.delete({ where: { id } });
        cleanedMediaAssets++;
      } catch (err: any) {
        if (err.code !== 'P2025') {
          failed.push({ type: 'MediaAsset', id, error: err.message });
        }
      }
    }

    // 3. Xóa Tickets trước khi xóa User và Room
    for (const id of [...this.ticketIds].reverse()) {
      try {
        await db.ticket.delete({ where: { id } });
        cleanedTickets++;
      } catch (err: any) {
        if (err.code === 'P2003' && typeof db.mediaAsset?.deleteMany === 'function') {
          try {
            await db.mediaAsset.deleteMany({ where: { ticketId: id } });
            await db.ticket.delete({ where: { id } });
            cleanedTickets++;
          } catch (retryErr: any) {
            if (retryErr.code !== 'P2025') {
              failed.push({ type: 'Ticket', id, error: retryErr.message });
            }
          }
        } else if (err.code !== 'P2025') {
          failed.push({ type: 'Ticket', id, error: err.message });
        }
      }
    }

    // 4. Xóa Feedbacks trước khi xóa User và Room
    for (const id of [...this.feedbackIds].reverse()) {
      try {
        await db.feedback.delete({ where: { id } });
        cleanedFeedbacks++;
      } catch (err: any) {
        if (err.code !== 'P2025') {
          failed.push({ type: 'Feedback', id, error: err.message });
        }
      }
    }

    // 5. Xóa Notifications trước khi xóa User
    for (const id of [...this.notificationIds].reverse()) {
      try {
        await db.notification.delete({ where: { id } });
        cleanedNotifications++;
      } catch (err: any) {
        if (err.code !== 'P2025') {
          failed.push({ type: 'Notification', id, error: err.message });
        }
      }
    }

    // 5.5 Xóa EmergencyAlert, TicketQuote, IdempotencyRecord, UserSession, UserPermissionOverride, StaffProfile
    // (KHÔNG bao giờ xóa AuditLog vì AuditLog là bảng append-only bị REVOKE DELETE ở DB!)
    if (this.emergencyAlertIds.length > 0 && typeof db.emergencyAlert?.deleteMany === 'function') {
      try {
        await db.emergencyAlert.deleteMany({ where: { id: { in: this.emergencyAlertIds } } });
      } catch (err: any) {
        failed.push({ type: 'EmergencyAlert', id: 'batch', error: err.message });
      }
    }
    if (this.ticketQuoteIds.length > 0 && typeof db.ticketQuote?.deleteMany === 'function') {
      try {
        await db.ticketQuote.deleteMany({ where: { id: { in: this.ticketQuoteIds } } });
      } catch (err: any) {
        failed.push({ type: 'TicketQuote', id: 'batch', error: err.message });
      }
    }
    if (this.userIds.length > 0) {
      if (typeof db.emergencyAlert?.deleteMany === 'function') {
        try {
          await db.emergencyAlert.deleteMany({ where: { triggeredById: { in: this.userIds } } });
        } catch (err: any) {
          failed.push({ type: 'EmergencyAlert', id: 'byUser', error: err.message });
        }
      }
      if (typeof db.ticketQuote?.deleteMany === 'function') {
        try {
          await db.ticketQuote.deleteMany({ where: { createdById: { in: this.userIds } } });
        } catch (err: any) {
          failed.push({ type: 'TicketQuote', id: 'byUser', error: err.message });
        }
      }
      if (typeof db.idempotencyRecord?.deleteMany === 'function') {
        try {
          await db.idempotencyRecord.deleteMany({
            where: { userId: { in: this.userIds } },
          });
        } catch (err: any) {
          failed.push({ type: 'IdempotencyRecord', id: 'batch', error: err.message });
        }
      }
      if (typeof db.userSession?.deleteMany === 'function') {
        try {
          await db.userSession.deleteMany({
            where: { userId: { in: this.userIds } },
          });
        } catch (err: any) {
          failed.push({ type: 'UserSession', id: 'batch', error: err.message });
        }
      }
      if (typeof db.userPermissionOverride?.deleteMany === 'function') {
        try {
          await db.userPermissionOverride.deleteMany({
            where: { OR: [{ userId: { in: this.userIds } }, { grantedById: { in: this.userIds } }] },
          });
        } catch (err: any) {
          failed.push({ type: 'UserPermissionOverride', id: 'batch', error: err.message });
        }
      }
      if (typeof db.staffProfile?.deleteMany === 'function') {
        try {
          await db.staffProfile.deleteMany({
            where: { userId: { in: this.userIds } },
          });
        } catch (err: any) {
          failed.push({ type: 'StaffProfile', id: 'batch', error: err.message });
        }
      }
      // Xóa Notification trỏ tới userIds (targetUserId hoặc authorId) trước khi xóa User
      // để tránh ON DELETE SET NULL làm targetScope='USER' mất targetUserId (vi phạm CHECK constraint).
      if (typeof db.notification?.deleteMany === 'function') {
        try {
          await db.notification.deleteMany({
            where: { OR: [{ targetUserId: { in: this.userIds } }, { authorId: { in: this.userIds } }] },
          });
        } catch (err: any) {
          failed.push({ type: 'Notification', id: 'byUser', error: err.message });
        }
      }
    }

    // 6. Xóa Users
    for (const id of [...this.userIds].reverse()) {
      try {
        await db.user.delete({ where: { id } });
        cleanedUsers++;
      } catch (err: any) {
        if (err.code === 'P2003') {
          try {
            if (typeof db.idempotencyRecord?.deleteMany === 'function') {
              await db.idempotencyRecord.deleteMany({ where: { userId: id } });
            }
            if (typeof db.userSession?.deleteMany === 'function') {
              await db.userSession.deleteMany({ where: { userId: id } });
            }
            if (typeof db.userPermissionOverride?.deleteMany === 'function') {
              await db.userPermissionOverride.deleteMany({ where: { OR: [{ userId: id }, { grantedById: id }] } });
            }
            if (typeof db.staffProfile?.deleteMany === 'function') {
              await db.staffProfile.deleteMany({ where: { userId: id } });
            }
            if (typeof db.mediaAsset?.deleteMany === 'function') {
              await db.mediaAsset.deleteMany({ where: { OR: [{ uploaderId: id }, { ticket: { residentId: id } }] } });
            }
            if (typeof db.ticket?.deleteMany === 'function') {
              await db.ticket.deleteMany({ where: { residentId: id } });
            }
            if (typeof db.feedback?.deleteMany === 'function') {
              await db.feedback.deleteMany({ where: { residentId: id } });
            }
            if (typeof db.notification?.deleteMany === 'function') {
              await db.notification.deleteMany({ where: { OR: [{ authorId: id }, { targetUserId: id }] } });
            }
            await db.user.delete({ where: { id } });
            cleanedUsers++;
          } catch (retryErr: any) {
            if (retryErr.code !== 'P2025') {
              failed.push({ type: 'User', id, error: retryErr.message });
            }
          }
        } else if (err.code !== 'P2025') {
          failed.push({ type: 'User', id, error: err.message });
        }
      }
    }

    // 7. Xóa Rooms sau cùng
    for (const id of [...this.roomIds].reverse()) {
      try {
        await db.room.delete({ where: { id } });
        cleanedRooms++;
      } catch (err: any) {
        if (err.code === 'P2003') {
          try {
            if (typeof db.payment?.deleteMany === 'function') {
              await db.payment.deleteMany({ where: { invoice: { roomId: id } } });
            }
            if (typeof db.invoice?.deleteMany === 'function') {
              await db.invoice.deleteMany({ where: { roomId: id } });
            }
            if (typeof db.mediaAsset?.deleteMany === 'function') {
              await db.mediaAsset.deleteMany({ where: { ticket: { roomId: id } } });
            }
            if (typeof db.ticket?.deleteMany === 'function') {
              await db.ticket.deleteMany({ where: { roomId: id } });
            }
            if (typeof db.feedback?.deleteMany === 'function') {
              await db.feedback.deleteMany({ where: { roomId: id } });
            }
            if (typeof db.user?.deleteMany === 'function') {
              await db.user.deleteMany({ where: { roomId: id } });
            }
            await db.room.delete({ where: { id } });
            cleanedRooms++;
          } catch (retryErr: any) {
            if (retryErr.code !== 'P2025') {
              failed.push({ type: 'Room', id, error: retryErr.message });
            }
          }
        } else if (err.code !== 'P2025') {
          failed.push({ type: 'Room', id, error: err.message });
        }
      }
    }

    this.contractExpiryReminderIds = [];
    this.stockTransactionIds = [];
    this.maintenanceRunIds = [];
    this.workOrderIds = [];
    this.maintenancePlanIds = [];
    this.contractIds = [];
    this.assetIds = [];
    this.inventoryItemIds = [];
    this.vendorIds = [];
    this.securityLogIds = [];
    this.checklistRunItemIds = [];
    this.checklistRunIds = [];
    this.checklistTemplateIds = [];
    this.shiftAssignmentIds = [];
    this.shiftScheduleIds = [];
    this.visitorLogIds = [];
    this.paymentIds = [];
    this.invoiceIds = [];
    this.mediaAssetIds = [];
    this.ticketIds = [];
    this.feedbackIds = [];
    this.notificationIds = [];
    this.emergencyAlertIds = [];
    this.ticketQuoteIds = [];
    this.buildingDocumentIds = [];
    this.vehicleIds = [];
    this.householdMemberIds = [];
    this.userIds = [];
    this.roomIds = [];

    if (failed.length > 0) {
      throw new Error(`[SAFETY CLEANUP FAILURE] Có lỗi khi dọn dẹp bản ghi test: ${JSON.stringify(failed)}`);
    }

    return {
      cleanedPayments,
      cleanedInvoices,
      cleanedMediaAssets,
      cleanedTickets,
      cleanedFeedbacks,
      cleanedNotifications,
      cleanedUsers,
      cleanedRooms,
      failed,
    };
  }
}

/**
 * Safety Guard (Fail-Closed):
 * Xác minh URL trong biến môi trường và kết nối thực tế tới PostgreSQL container
 * trước khi cho phép nạp router hoặc thực hiện bất kỳ thao tác ghi nào.
 */
export async function runSafetyGuard(): Promise<any> {
  const rawUrl = process.env.DATABASE_URL;

  // 1. Kiểm tra sự tồn tại của biến môi trường
  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) {
    console.error('❌ [SAFETY GUARD FAILED]: DATABASE_URL chưa được thiết lập trong biến môi trường của tiến trình!');
    console.error('   Yêu cầu thiết lập DATABASE_URL trỏ vào apartment_test trước khi chạy integration test.');
    process.exit(1);
  }

  if (rawUrl !== rawUrl.trim()) {
    console.error('❌ [SAFETY GUARD FAILED]: DATABASE_URL chứa khoảng trắng không hợp lệ!');
    process.exit(1);
  }

  // 2. Phân tích cấu trúc URL bằng URL Parser tiêu chuẩn
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch (err: any) {
    console.error('❌ [SAFETY GUARD FAILED]: DATABASE_URL không đúng định dạng URL hợp lệ!');
    process.exit(1);
  }

  // 3. Rà soát nghiêm ngặt từng thành phần kết nối (Không in mật khẩu ra log)
  const expectedPort = (process.env.POSTGRES_PORT || '5432').trim();
  const isProtocolValid = parsed.protocol === 'postgresql:' || parsed.protocol === 'postgres:';
  const isHostValid = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  const isPortValid = parsed.port === expectedPort;
  const isDatabaseValid = parsed.pathname === '/apartment_test';
  const isUserValid = parsed.username === 'test_app_user';

  // Chống Parameter Pollution: Tham số schema chỉ được xuất hiện đúng 1 lần và không có tham số lạ
  const schemaValues = parsed.searchParams.getAll('schema');
  const isSchemaSingle = schemaValues.length === 1 && schemaValues[0] === 'public';
  const searchKeys = Array.from(parsed.searchParams.keys());
  const hasOnlyAllowedParams = searchKeys.every((key) => key === 'schema');
  const isSchemaValid = isSchemaSingle && hasOnlyAllowedParams;

  if (!isProtocolValid || !isHostValid || !isPortValid || !isDatabaseValid || !isUserValid || !isSchemaValid) {
    console.error('❌ [SAFETY GUARD FAILED]: Cấu hình kết nối KHÔNG khớp với PostgreSQL test container được phê duyệt!');
    console.error(`   - Protocol hợp lệ: ${isProtocolValid}`);
    console.error(`   - Hostname hợp lệ (127.0.0.1/localhost): ${isHostValid} [${parsed.hostname}]`);
    console.error(`   - Port hợp lệ (${expectedPort}): ${isPortValid} [${parsed.port}]`);
    console.error(`   - Database hợp lệ (/apartment_test): ${isDatabaseValid} [${parsed.pathname}]`);
    console.error(`   - Username hợp lệ (test_app_user - Least Privilege): ${isUserValid} [${parsed.username}]`);
    console.error(`   - Schema hợp lệ (duy nhất schema=public, không có tham số lạ): ${isSchemaValid} [params: ${searchKeys.join(',')}]`);
    console.error('   Dừng toàn bộ tiến trình test ngay lập tức để bảo vệ dữ liệu!');
    process.exit(1);
  }

  // 4. Chỉ sau khi URL đạt chuẩn, mới dynamic import PrismaClient Singleton
  const prisma = (await import('../database/prisma')).default;

  // 5. Xác minh qua kết nối thực tế trên PostgreSQL Catalog (Xác nhận Least Privilege)
  try {
    await prisma.$connect();
    const rows = await prisma.$queryRaw<Array<{ current_database: string; current_user: string; is_superuser: boolean }>>`
      SELECT current_database(), current_user, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS is_superuser;
    `;

    const liveDb = rows[0]?.current_database;
    const liveUser = rows[0]?.current_user;
    const isSuperuser = rows[0]?.is_superuser;

    if (liveDb !== 'apartment_test' || liveUser !== 'test_app_user' || isSuperuser === true) {
      console.error(
        `❌ [SAFETY GUARD FAILED]: Kết nối thực tế không đạt yêu cầu Least Privilege! (Thực tế: DB=${liveDb}, User=${liveUser}, Superuser=${isSuperuser})`
      );
      await prisma.$disconnect();
      process.exit(1);
    }
  } catch (dbErr: any) {
    console.error('❌ [SAFETY GUARD FAILED]: Không thể kết nối hoặc xác minh PostgreSQL container:', dbErr.message);
    try {
      await prisma.$disconnect();
    } catch {}
    process.exit(1);
  }

  return prisma;
}

/**
 * Isolated Test Cleanup Safety Guard (Fail-Closed):
 * CHỈ dùng riêng trong test harness để dọn fixture trên các bảng append-only (StockTransaction, SecurityLog).
 * KHÔNG BAO GIỜ import/sử dụng trong runtime HTTP application code.
 */
export async function runCleanupSafetyGuard(): Promise<PrismaClient> {
  const rawUrl = process.env.TEST_CLEANUP_DATABASE_URL;
  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim() || rawUrl !== rawUrl.trim()) {
    console.error('❌ [CLEANUP SAFETY GUARD FAILED]: TEST_CLEANUP_DATABASE_URL chưa được thiết lập hợp lệ!');
    process.exit(1);
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    console.error('❌ [CLEANUP SAFETY GUARD FAILED]: TEST_CLEANUP_DATABASE_URL không đúng định dạng URL!');
    process.exit(1);
  }

  const expectedPort = (process.env.POSTGRES_PORT || '5432').trim();
  const isProtocolValid = parsed.protocol === 'postgresql:' || parsed.protocol === 'postgres:';
  const isHostValid = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  const isPortValid = parsed.port === expectedPort;
  const isDatabaseValid = parsed.pathname === '/apartment_test';
  const isUserValid = parsed.username === 'test_cleanup_user';
  const schemaValues = parsed.searchParams.getAll('schema');
  const searchKeys = Array.from(parsed.searchParams.keys());
  const isSchemaValid = schemaValues.length === 1 && schemaValues[0] === 'public' && searchKeys.every((k) => k === 'schema');

  if (!isProtocolValid || !isHostValid || !isPortValid || !isDatabaseValid || !isUserValid || !isSchemaValid) {
    console.error('❌ [CLEANUP SAFETY GUARD FAILED]: Cấu hình kết nối cleanup KHÔNG khớp với role cô lập test_cleanup_user!');
    process.exit(1);
  }

  const cleanupPrisma = new PrismaClient({
    datasources: { db: { url: rawUrl } },
  });

  try {
    await cleanupPrisma.$connect();
    const rows = await cleanupPrisma.$queryRaw<Array<{ current_database: string; current_user: string; is_superuser: boolean }>>`
      SELECT current_database(), current_user, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS is_superuser;
    `;
    const liveDb = rows[0]?.current_database;
    const liveUser = rows[0]?.current_user;
    const isSuperuser = rows[0]?.is_superuser;
    if (liveDb !== 'apartment_test' || liveUser !== 'test_cleanup_user' || isSuperuser === true) {
      console.error(
        `❌ [CLEANUP SAFETY GUARD FAILED]: Kết nối cleanup không hợp lệ (DB=${liveDb}, User=${liveUser}, Superuser=${isSuperuser})`
      );
      await cleanupPrisma.$disconnect();
      process.exit(1);
    }
  } catch (err: any) {
    console.error('❌ [CLEANUP SAFETY GUARD FAILED]: Không thể kết nối test_cleanup_user:', err.message);
    try { await cleanupPrisma.$disconnect(); } catch {}
    process.exit(1);
  }

  return cleanupPrisma;
}
