// =========================================================================
// INTEGRATION TEST SETUP & SAFETY HARNESS
// Phụ trách: Senior Backend Engineer
// Mục đích: Xác minh an toàn tuyệt đối kết nối Database trước khi chạy test,
//           cung cấp ResourceTracker để theo dõi và dọn dẹp dữ liệu fixture.
// =========================================================================
import crypto from 'crypto';
import { URL } from 'url';
import jwt from 'jsonwebtoken';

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
  private userIds: number[] = [];
  private roomIds: number[] = [];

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
  async cleanup(prisma: any): Promise<{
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
    const failed: any[] = [];
    let cleanedPayments = 0;
    let cleanedInvoices = 0;
    let cleanedTickets = 0;
    let cleanedFeedbacks = 0;
    let cleanedNotifications = 0;
    let cleanedUsers = 0;
    let cleanedRooms = 0;

    // -1. Prompt 6 tables (strict reverse FK hierarchy)
    if (this.contractExpiryReminderIds.length > 0 && typeof prisma.contractExpiryReminder?.deleteMany === 'function') {
      try { await prisma.contractExpiryReminder.deleteMany({ where: { id: { in: this.contractExpiryReminderIds } } }); } catch (err: any) { failed.push({ type: 'ContractExpiryReminder', id: 'batch', error: err.message }); }
    }
    if (this.stockTransactionIds.length > 0 && typeof prisma.stockTransaction?.deleteMany === 'function') {
      try { await prisma.stockTransaction.deleteMany({ where: { id: { in: this.stockTransactionIds } } }); } catch (err: any) { failed.push({ type: 'StockTransaction', id: 'batch', error: err.message }); }
    }
    if (this.maintenanceRunIds.length > 0 && typeof prisma.preventiveMaintenanceRun?.deleteMany === 'function') {
      try { await prisma.preventiveMaintenanceRun.deleteMany({ where: { id: { in: this.maintenanceRunIds } } }); } catch (err: any) { failed.push({ type: 'PreventiveMaintenanceRun', id: 'batch', error: err.message }); }
    }
    if (this.workOrderIds.length > 0 && typeof prisma.workOrder?.deleteMany === 'function') {
      try { await prisma.workOrder.deleteMany({ where: { id: { in: this.workOrderIds } } }); } catch (err: any) { failed.push({ type: 'WorkOrder', id: 'batch', error: err.message }); }
    }
    if (this.maintenancePlanIds.length > 0 && typeof prisma.preventiveMaintenancePlan?.deleteMany === 'function') {
      try { await prisma.preventiveMaintenancePlan.deleteMany({ where: { id: { in: this.maintenancePlanIds } } }); } catch (err: any) { failed.push({ type: 'PreventiveMaintenancePlan', id: 'batch', error: err.message }); }
    }
    if (this.contractIds.length > 0 && typeof prisma.contract?.deleteMany === 'function') {
      try { await prisma.contract.deleteMany({ where: { id: { in: this.contractIds } } }); } catch (err: any) { failed.push({ type: 'Contract', id: 'batch', error: err.message }); }
    }
    if (this.assetIds.length > 0 && typeof prisma.asset?.deleteMany === 'function') {
      try { await prisma.asset.deleteMany({ where: { id: { in: this.assetIds } } }); } catch (err: any) { failed.push({ type: 'Asset', id: 'batch', error: err.message }); }
    }
    if (this.inventoryItemIds.length > 0 && typeof prisma.inventoryItem?.deleteMany === 'function') {
      try { await prisma.inventoryItem.deleteMany({ where: { id: { in: this.inventoryItemIds } } }); } catch (err: any) { failed.push({ type: 'InventoryItem', id: 'batch', error: err.message }); }
    }
    if (this.vendorIds.length > 0 && typeof prisma.vendor?.deleteMany === 'function') {
      try { await prisma.vendor.deleteMany({ where: { id: { in: this.vendorIds } } }); } catch (err: any) { failed.push({ type: 'Vendor', id: 'batch', error: err.message }); }
    }

    // 0. Prompt 5 tables referencing MediaAsset / HouseholdMember / Room / User
    if (this.buildingDocumentIds.length > 0 && typeof prisma.buildingDocument?.deleteMany === 'function') {
      try {
        await prisma.buildingDocument.deleteMany({ where: { id: { in: this.buildingDocumentIds } } });
      } catch (err: any) {
        failed.push({ type: 'BuildingDocument', id: 'batch', error: err.message });
      }
    }
    if (this.vehicleIds.length > 0 && typeof prisma.vehicle?.deleteMany === 'function') {
      try {
        await prisma.vehicle.deleteMany({ where: { id: { in: this.vehicleIds } } });
      } catch (err: any) {
        failed.push({ type: 'Vehicle', id: 'batch', error: err.message });
      }
    }
    if (this.householdMemberIds.length > 0 && typeof prisma.householdMember?.deleteMany === 'function') {
      try {
        await prisma.householdMember.deleteMany({ where: { id: { in: this.householdMemberIds } } });
      } catch (err: any) {
        failed.push({ type: 'HouseholdMember', id: 'batch', error: err.message });
      }
    }

    // 1. Xóa Payments trước
    for (const id of [...this.paymentIds].reverse()) {
      try {
        await prisma.payment.delete({ where: { id } });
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
        await prisma.invoice.delete({ where: { id } });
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
        await prisma.mediaAsset.delete({ where: { id } });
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
        await prisma.ticket.delete({ where: { id } });
        cleanedTickets++;
      } catch (err: any) {
        if (err.code === 'P2003' && typeof prisma.mediaAsset?.deleteMany === 'function') {
          try {
            await prisma.mediaAsset.deleteMany({ where: { ticketId: id } });
            await prisma.ticket.delete({ where: { id } });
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
        await prisma.feedback.delete({ where: { id } });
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
        await prisma.notification.delete({ where: { id } });
        cleanedNotifications++;
      } catch (err: any) {
        if (err.code !== 'P2025') {
          failed.push({ type: 'Notification', id, error: err.message });
        }
      }
    }

    // 5.5 Xóa EmergencyAlert, TicketQuote, IdempotencyRecord, UserSession, UserPermissionOverride, StaffProfile
    // (KHÔNG bao giờ xóa AuditLog vì AuditLog là bảng append-only bị REVOKE DELETE ở DB!)
    if (this.emergencyAlertIds.length > 0 && typeof prisma.emergencyAlert?.deleteMany === 'function') {
      try {
        await prisma.emergencyAlert.deleteMany({ where: { id: { in: this.emergencyAlertIds } } });
      } catch (err: any) {
        failed.push({ type: 'EmergencyAlert', id: 'batch', error: err.message });
      }
    }
    if (this.ticketQuoteIds.length > 0 && typeof prisma.ticketQuote?.deleteMany === 'function') {
      try {
        await prisma.ticketQuote.deleteMany({ where: { id: { in: this.ticketQuoteIds } } });
      } catch (err: any) {
        failed.push({ type: 'TicketQuote', id: 'batch', error: err.message });
      }
    }
    if (this.userIds.length > 0) {
      if (typeof prisma.emergencyAlert?.deleteMany === 'function') {
        try {
          await prisma.emergencyAlert.deleteMany({ where: { triggeredById: { in: this.userIds } } });
        } catch (err: any) {
          failed.push({ type: 'EmergencyAlert', id: 'byUser', error: err.message });
        }
      }
      if (typeof prisma.ticketQuote?.deleteMany === 'function') {
        try {
          await prisma.ticketQuote.deleteMany({ where: { createdById: { in: this.userIds } } });
        } catch (err: any) {
          failed.push({ type: 'TicketQuote', id: 'byUser', error: err.message });
        }
      }
      if (typeof prisma.idempotencyRecord?.deleteMany === 'function') {
        try {
          await prisma.idempotencyRecord.deleteMany({
            where: { userId: { in: this.userIds } },
          });
        } catch (err: any) {
          failed.push({ type: 'IdempotencyRecord', id: 'batch', error: err.message });
        }
      }
      if (typeof prisma.userSession?.deleteMany === 'function') {
        try {
          await prisma.userSession.deleteMany({
            where: { userId: { in: this.userIds } },
          });
        } catch (err: any) {
          failed.push({ type: 'UserSession', id: 'batch', error: err.message });
        }
      }
      if (typeof prisma.userPermissionOverride?.deleteMany === 'function') {
        try {
          await prisma.userPermissionOverride.deleteMany({
            where: { OR: [{ userId: { in: this.userIds } }, { grantedById: { in: this.userIds } }] },
          });
        } catch (err: any) {
          failed.push({ type: 'UserPermissionOverride', id: 'batch', error: err.message });
        }
      }
      if (typeof prisma.staffProfile?.deleteMany === 'function') {
        try {
          await prisma.staffProfile.deleteMany({
            where: { userId: { in: this.userIds } },
          });
        } catch (err: any) {
          failed.push({ type: 'StaffProfile', id: 'batch', error: err.message });
        }
      }
    }

    // 6. Xóa Users
    for (const id of [...this.userIds].reverse()) {
      try {
        await prisma.user.delete({ where: { id } });
        cleanedUsers++;
      } catch (err: any) {
        if (err.code === 'P2003') {
          try {
            if (typeof prisma.idempotencyRecord?.deleteMany === 'function') {
              await prisma.idempotencyRecord.deleteMany({ where: { userId: id } });
            }
            if (typeof prisma.userSession?.deleteMany === 'function') {
              await prisma.userSession.deleteMany({ where: { userId: id } });
            }
            if (typeof prisma.userPermissionOverride?.deleteMany === 'function') {
              await prisma.userPermissionOverride.deleteMany({ where: { OR: [{ userId: id }, { grantedById: id }] } });
            }
            if (typeof prisma.staffProfile?.deleteMany === 'function') {
              await prisma.staffProfile.deleteMany({ where: { userId: id } });
            }
            if (typeof prisma.mediaAsset?.deleteMany === 'function') {
              await prisma.mediaAsset.deleteMany({ where: { OR: [{ uploaderId: id }, { ticket: { residentId: id } }] } });
            }
            if (typeof prisma.ticket?.deleteMany === 'function') {
              await prisma.ticket.deleteMany({ where: { residentId: id } });
            }
            if (typeof prisma.feedback?.deleteMany === 'function') {
              await prisma.feedback.deleteMany({ where: { residentId: id } });
            }
            if (typeof prisma.notification?.deleteMany === 'function') {
              await prisma.notification.deleteMany({ where: { authorId: id } });
            }
            await prisma.user.delete({ where: { id } });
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
        await prisma.room.delete({ where: { id } });
        cleanedRooms++;
      } catch (err: any) {
        if (err.code === 'P2003') {
          try {
            if (typeof prisma.payment?.deleteMany === 'function') {
              await prisma.payment.deleteMany({ where: { invoice: { roomId: id } } });
            }
            if (typeof prisma.invoice?.deleteMany === 'function') {
              await prisma.invoice.deleteMany({ where: { roomId: id } });
            }
            if (typeof prisma.mediaAsset?.deleteMany === 'function') {
              await prisma.mediaAsset.deleteMany({ where: { ticket: { roomId: id } } });
            }
            if (typeof prisma.ticket?.deleteMany === 'function') {
              await prisma.ticket.deleteMany({ where: { roomId: id } });
            }
            if (typeof prisma.feedback?.deleteMany === 'function') {
              await prisma.feedback.deleteMany({ where: { roomId: id } });
            }
            if (typeof prisma.user?.deleteMany === 'function') {
              await prisma.user.deleteMany({ where: { roomId: id } });
            }
            await prisma.room.delete({ where: { id } });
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
