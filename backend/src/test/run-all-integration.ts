// =========================================================================
// RUNNER KIỂM THỬ TÍCH HỢP TOÀN HỆ THỐNG (INTEGRATION TEST RUNNER)
// Phụ trách: Senior Backend Engineer
// Mục tiêu: Entry point duy nhất chạy Integration Tests an toàn trên PostgreSQL thật.
// Nguyên tắc: Chạy Safety Guard kiểm tra fail-closed TRƯỚC TIÊN,
//             tuyệt đối không static import Prisma/Router trước khi Guard hoàn thành.
// =========================================================================
import { runSafetyGuard, runCleanupSafetyGuard, ResourceTracker } from './integration-setup';

async function main() {
  console.log('\n===================================================================');
  console.log('🚀 KHỞI ĐỘNG INTEGRATION TEST RUNNER TRÊN POSTGRESQL 16 THẬT');
  console.log('===================================================================\n');

  // BƯỚC 1: CHẠY SAFETY GUARD KIỂM TRA MÔI TRƯỜNG & KẾT NỐI (FAIL-CLOSED)
  console.log('🛡️  BƯỚC 1: Thực thi Safety Guard kiểm tra an toàn kết nối...');
  const prisma = await runSafetyGuard();
  const cleanupPrisma = await runCleanupSafetyGuard();
  console.log('✅ Safety Guard xác thực thành công: Đang kết nối tới đúng PostgreSQL test container (apartment_test) với runtime role (test_app_user) & cleanup role cô lập (test_cleanup_user)!\n');

  const tracker = new ResourceTracker();
  let totalPassed = 0;
  let totalFailed = 0;

  try {
    // BƯỚC 2: DYNAMIC IMPORT VÀ CHẠY AUTH INTEGRATION TESTS
    console.log('📦 BƯỚC 2A: Nạp và chạy phân hệ Auth Integration Tests...');
    const { runAuthIntegrationTests } = await import('../modules/auth/auth.integration.test');
    const authResult = await runAuthIntegrationTests(prisma, tracker);

    totalPassed += authResult.passed;
    totalFailed += authResult.failed;

    // BƯỚC 2B: DYNAMIC IMPORT VÀ CHẠY INVOICES INTEGRATION TESTS
    console.log('📦 BƯỚC 2B: Nạp và chạy phân hệ Invoices Integration Tests...');
    const { runInvoicesIntegrationTests } = await import('../modules/invoices/invoices.integration.test');
    const invoicesResult = await runInvoicesIntegrationTests(prisma, tracker);

    totalPassed += invoicesResult.passed;
    totalFailed += invoicesResult.failed;

    // BƯỚC 2C: DYNAMIC IMPORT VÀ CHẠY TICKETS INTEGRATION TESTS
    console.log('📦 BƯỚC 2C: Nạp và chạy phân hệ Tickets Integration Tests...');
    const { runTicketsIntegrationTests } = await import('../modules/tickets/tickets.integration.test');
    const ticketsResult = await runTicketsIntegrationTests(prisma, tracker);

    totalPassed += ticketsResult.passed;
    totalFailed += ticketsResult.failed;

    // BƯỚC 2D: DYNAMIC IMPORT VÀ CHẠY FEEDBACK INTEGRATION TESTS
    console.log('📦 BƯỚC 2D: Nạp và chạy phân hệ Feedback Integration Tests...');
    const { runFeedbackIntegrationTests } = await import('../modules/feedback/feedback.integration.test');
    const feedbackResult = await runFeedbackIntegrationTests(prisma, tracker);

    totalPassed += feedbackResult.passed;
    totalFailed += feedbackResult.failed;

    // BƯỚC 2E: DYNAMIC IMPORT VÀ CHẠY USERS INTEGRATION TESTS
    console.log('📦 BƯỚC 2E: Nạp và chạy phân hệ Users Integration Tests...');
    const { runUsersIntegrationTests } = await import('../modules/users/users.integration.test');
    const usersResult = await runUsersIntegrationTests(prisma, tracker);

    totalPassed += usersResult.passed;
    totalFailed += usersResult.failed;

    // BƯỚC 2F: DYNAMIC IMPORT VÀ CHẠY ROOMS INTEGRATION TESTS
    console.log('📦 BƯỚC 2F: Nạp và chạy phân hệ Rooms Integration Tests...');
    const { runRoomsIntegrationTests } = await import('../modules/rooms/rooms.integration.test');
    const roomsResult = await runRoomsIntegrationTests(prisma, tracker);

    totalPassed += roomsResult.passed;
    totalFailed += roomsResult.failed;

    // BƯỚC 2G: DYNAMIC IMPORT VÀ CHẠY NOTIFICATIONS INTEGRATION TESTS
    console.log('📦 BƯỚC 2G: Nạp và chạy phân hệ Notifications Integration Tests...');
    const { runNotificationsIntegrationTests } = await import('../modules/notifications/notifications.integration.test');
    const notificationsResult = await runNotificationsIntegrationTests(prisma, tracker);

    totalPassed += notificationsResult.passed;
    totalFailed += notificationsResult.failed;

    // BƯỚC 2H: DYNAMIC IMPORT VÀ CHẠY MEDIA UPLOAD INTEGRATION TESTS
    console.log('📦 BƯỚC 2H: Nạp và chạy phân hệ Media Upload Integration Tests...');
    const { runMediaIntegrationTests } = await import('../modules/media/media.integration.test');
    const mediaResult = await runMediaIntegrationTests(prisma, tracker);

    totalPassed += mediaResult.passed;
    totalFailed += mediaResult.failed;

    // BƯỚC 2I: DYNAMIC IMPORT VÀ CHẠY RBAC / SESSIONS / AUDIT LOG / BUILDING CONFIG INTEGRATION TESTS
    console.log('📦 BƯỚC 2I: Nạp và chạy phân hệ RBAC, Sessions, AuditLog & Settings Integration Tests...');
    const { runRbacIntegrationTests } = await import('../modules/rbac/rbac.integration.test');
    const rbacResult = await runRbacIntegrationTests(prisma, tracker);

    totalPassed += rbacResult.passed;
    totalFailed += rbacResult.failed;

    // BƯỚC 2J: DYNAMIC IMPORT VÀ CHẠY EMERGENCY SOS/FIRE & QUOTE CONCURRENCY INTEGRATION TESTS
    console.log('📦 BƯỚC 2J: Nạp và chạy phân hệ Emergency SOS/Fire & Ticket Quotes Integration Tests...');
    const { runEmergencyIntegrationTests } = await import('../modules/emergency/emergency.integration.test');
    const emergencyResult = await runEmergencyIntegrationTests(prisma, tracker);

    totalPassed += emergencyResult.passed;
    totalFailed += emergencyResult.failed;

    // BƯỚC 2K: DYNAMIC IMPORT VÀ CHẠY BILLING CORE, FINANCE, TARIFFS, METERS & PHASE 0 INTEGRATION TESTS
    console.log('📦 BƯỚC 2K: Nạp và chạy phân hệ Finance, Billing Core, Utility Meters & Phase 0 Integration Tests...');
    const { runFinanceIntegrationTests } = await import('../modules/finance/finance.integration.test');
    const financeResult = await runFinanceIntegrationTests(prisma, tracker);

    totalPassed += financeResult.passed;
    totalFailed += financeResult.failed;

    // BƯỚC 2L: DYNAMIC IMPORT VÀ CHẠY APARTMENTS, HOUSEHOLDS, VEHICLES, PARKING & DOCUMENTS (PROMPT 5/10)
    console.log('📦 BƯỚC 2L: Nạp và chạy phân hệ Apartments, Households, Vehicles, Parking & Documents Integration Tests...');
    const { runApartmentsLifecycleIntegrationTests } = await import(
      './suites/apartments-lifecycle.integration.test'
    );
    const aptResult = await runApartmentsLifecycleIntegrationTests(prisma, tracker);

    totalPassed += aptResult.passed;
    totalFailed += aptResult.failed;

    // BƯỚC 2M: DYNAMIC IMPORT VÀ CHẠY ASSETS, PM MAINTENANCE, INVENTORY, VENDORS & CONTRACTS (PROMPT 6/10)
    console.log('📦 BƯỚC 2M: Nạp và chạy phân hệ Assets, Maintenance, Inventory, Vendors & Contracts Integration Tests...');
    const { runOperationsP6IntegrationTests } = await import(
      './suites/assets-contracts.integration.test'
    );
    const opsResult = await runOperationsP6IntegrationTests(prisma, tracker);

    totalPassed += opsResult.passed;
    totalFailed += opsResult.failed;

    // BƯỚC 2N: DYNAMIC IMPORT VÀ CHẠY SHIFTS, CHECKLISTS, VISITORS, SECURITY LOGS & JOBS (PROMPT 7/10)
    console.log('📦 BƯỚC 2N: Nạp và chạy phân hệ Operations P7 (Shifts, Checklists, Visitors, SecurityLogs & Jobs)...');
    const { runOperationsP7IntegrationTests } = await import(
      './suites/shifts-security.integration.test'
    );
    const opsP7Result = await runOperationsP7IntegrationTests(prisma, tracker);

    totalPassed += opsP7Result.passed;
    totalFailed += opsP7Result.failed;

    // BƯỚC 2O: DYNAMIC IMPORT VÀ CHẠY NOTIFICATION CENTER, REALTIME READ SYNC, MEDIA & CLEANUP (PROMPT 8/10)
    console.log('📦 BƯỚC 2O: Nạp và chạy phân hệ Prompt 8 (NotificationRead, Audience, Cleanup & Indexes)...');
    const { runPrompt08IntegrationTests } = await import(
      '../modules/notifications/notification-sync.integration.test'
    );
    const p8Result = await runPrompt08IntegrationTests(prisma, tracker);

    totalPassed += p8Result.passed;
    totalFailed += p8Result.failed;

    // BƯỚC 2P: DYNAMIC IMPORT VÀ CHẠY REPORTS, EXPORTS, BQT, MARK-ALL & IDEMPOTENCY LEASE (PROMPT 9/10)
    console.log('📦 BƯỚC 2P: Nạp và chạy phân hệ Prompt 9 (Reports, Exports, BQT Oversight, Mark-All >5k & Lease)...');
    const { runPrompt09IntegrationTests } = await import(
      '../modules/reports/reports-export-bqt.integration.test'
    );
    const p9Result = await runPrompt09IntegrationTests(prisma, tracker);

    totalPassed += p9Result.passed;
    totalFailed += p9Result.failed;

    // BƯỚC 2Q: DYNAMIC IMPORT VÀ CHẠY REPORTING PERF & EXPLAIN ANALYZE (PROMPT 10/10)
    console.log('📦 BƯỚC 2Q: Nạp và chạy kiểm thử hiệu năng Báo cáo (5k Invoices / 10k Payments / 5k Tickets + EXPLAIN)...');
    const { runReportsPerfIntegrationTests } = await import(
      '../modules/reports/reports.perf.integration.test'
    );
    const perfResult = await runReportsPerfIntegrationTests(prisma, tracker);

    totalPassed += perfResult.passed;
    totalFailed += perfResult.failed;

    // BƯỚC 2R: DYNAMIC IMPORT VÀ CHẠY EXPENSE CONCURRENCY, BUDGET OVERRIDE RBAC & PAY/VOID ATOMICITY
    console.log('📦 BƯỚC 2R: Nạp và chạy kiểm thử đồng thời Phiếu chi & Ghi đè Ngân sách...');
    const { runExpenseConcurrencyIntegrationTests } = await import(
      '../modules/finance/expense-concurrency.integration.test'
    );
    const ecResult = await runExpenseConcurrencyIntegrationTests(prisma, tracker);

    totalPassed += ecResult.passed;
    totalFailed += ecResult.failed;

    // BƯỚC 2S: DYNAMIC IMPORT VÀ CHẠY ONE-PASS FINAL HARDENING (GROUPS 1–9)
    console.log('📦 BƯỚC 2S: Nạp và chạy Suite 19/20 (One-Pass Final Hardening)...');
    const { runOnePassHardeningIntegrationTests } = await import(
      '../modules/finance/budget-scope.integration.test'
    );
    const ophResult = await runOnePassHardeningIntegrationTests(prisma, tracker);

    totalPassed += ophResult.passed;
    totalFailed += ophResult.failed;

    // BƯỚC 2T: MAINTENANCE BATCH 1 — CONCURRENCY & REPORT SNAPSHOT HARDENING
    console.log('📦 BƯỚC 2T: Nạp và chạy Suite 20/21 (Maintenance Batch 1 — P1-01..P1-04)...');
    const { runBatch1FinancialHardeningIntegrationTests } = await import(
      '../modules/finance/finance-concurrency.integration.test'
    );
    const b1Result = await runBatch1FinancialHardeningIntegrationTests(prisma, tracker);

    totalPassed += b1Result.passed;
    totalFailed += b1Result.failed;

    // BƯỚC 2U: MAINTENANCE BATCH 2 — TIMEZONE, VALIDATION, EXPORT WORKER & OPS SNAPSHOTS
    console.log('📦 BƯỚC 2U: Nạp và chạy Suite 21/22 (Maintenance Batch 2 — P2-01..P2-05)...');
    const { runBatch2HardeningIntegrationTests } = await import(
      './suites/ops-reports-hardening.integration.test'
    );
    const b2Result = await runBatch2HardeningIntegrationTests(prisma, tracker);

    totalPassed += b2Result.passed;
    totalFailed += b2Result.failed;

    // BƯỚC 2V: RAG WAVE 1/4 — DOCUMENT SECURITY, METADATA, VERSIONING & INGESTION
    console.log('📦 BƯỚC 2V: Nạp và chạy Suite 22/22 (RAG Wave 1/4 Documents)...');
    const { runDocumentsWave1IntegrationTests } = await import(
      '../modules/documents/documents-wave1.integration.test'
    );
    const w1Result = await runDocumentsWave1IntegrationTests(prisma, tracker);

    totalPassed += w1Result.passed;
    totalFailed += w1Result.failed;

    // BƯỚC 2W: ACTOR-3ACTOR-01B (AUD-F01 MIGRATION PROOF, AUD-F02, AUD-F04, AUD-F06)
    console.log('📦 BƯỚC 2W: Nạp và chạy Suite 23/24 (ACTOR-3ACTOR-01B Acceptance Closure)...');
    const { runActor3Actor01BIntegrationTests } = await import(
      '../modules/finance/actor-3actor-01b.integration.test'
    );
    const a3bResult = await runActor3Actor01BIntegrationTests(prisma, tracker);

    totalPassed += a3bResult.passed;
    totalFailed += a3bResult.failed;

    // BƯỚC 2X: RAG WAVE 2/4 — PGVECTOR, HNSW, GIN FTS, HYBRID RETRIEVAL & ISOLATION
    console.log('📦 BƯỚC 2X: Nạp và chạy Suite 24/24 (RAG Wave 2/4 pgvector & Retrieval)...');
    const { runRagWave2IntegrationTests } = await import(
      '../modules/rag/rag-wave2.integration.test'
    );
    const w2Result = await runRagWave2IntegrationTests(prisma, tracker);

    totalPassed += w2Result.passed;
    totalFailed += w2Result.failed;
  } catch (testError: any) {
    console.error('❌ Ngoại lệ nghiêm trọng trong quá trình chạy test:', testError);
    totalFailed++;
  } finally {
    // BƯỚC 3: DỌN DẸP TOÀN BỘ FIXTURE DỮ LIỆU ĐÃ TẠO THEO THỨ TỰ KHÓA NGOẠI
    console.log('🧹 BƯỚC 3: Thực hiện dọn dẹp dữ liệu fixtures (Cleanup)...');
    try {
      const cleanupSummary = await tracker.cleanup(prisma, cleanupPrisma);
      console.log(
        `✅ Cleanup hoàn tất: Đã xóa an toàn ${cleanupSummary.cleanedPayments} Payments, ${cleanupSummary.cleanedInvoices} Invoices, ${cleanupSummary.cleanedMediaAssets} MediaAssets, ${cleanupSummary.cleanedTickets} Tickets, ${cleanupSummary.cleanedFeedbacks} Feedbacks, ${cleanupSummary.cleanedNotifications} Notifications, ${cleanupSummary.cleanedUsers} Users, và ${cleanupSummary.cleanedRooms} Rooms do test tạo ra.`
      );
    } catch (cleanupError: any) {
      console.error('❌ LỖI TRONG QUÁ TRÌNH CLEANUP:', cleanupError.message);
      totalFailed++;
    }

    // Đóng kết nối Prisma (runtime & cleanup cô lập)
    try {
      await prisma.$disconnect();
    } catch {
      // Bỏ qua lỗi đóng kết nối
    }
    try {
      await cleanupPrisma.$disconnect();
    } catch {
      // Bỏ qua lỗi đóng kết nối
    }
  }

  // TỔNG KẾT
  console.log('\n===================================================================');
  console.log(`🏁 TỔNG KẾT INTEGRATION TESTS: ${totalPassed} ĐẠT (PASS) | ${totalFailed} THẤT BẠI (FAIL)`);
  console.log('===================================================================\n');

  if (totalFailed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

main().catch((fatalError) => {
  console.error('❌ Lỗi không xử lý được tại Entry Point Runner:', fatalError);
  process.exit(1);
});
