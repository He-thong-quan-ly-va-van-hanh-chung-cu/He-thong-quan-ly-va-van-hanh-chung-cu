// ========================================================
// FILE THỐNG NHẤT DANH MỤC API DÙNG CHUNG TOÀN HỆ THỐNG
// ========================================================

export const API_ENDPOINTS = {
  // 1. Phân hệ Auth & Quản lý User (Phụ trách: Đăng Hoàng)
  AUTH: {
    LOGIN: '/api/auth/login',
    DEMO_SESSIONS: import.meta.env?.DEV ? '/api/auth/demo-sessions' : '',
    REGISTER: '/api/auth/register',
    LOGOUT: '/api/auth/logout',
    ME: '/api/auth/me',
    CHANGE_PASSWORD: '/api/auth/change-password',
    SESSIONS: '/api/auth/sessions',
    REVOKE_SESSION: (sessionId: string) => `/api/auth/sessions/${encodeURIComponent(sessionId)}`,
    REVOKE_OTHER_SESSIONS: '/api/auth/sessions/revoke-others',
    ADMIN_USERS: '/api/admin/users',
    ADMIN_USERS_SUMMARY: '/api/admin/users/summary',
    ADMIN_USER_DETAIL: (id: string | number) => `/api/admin/users/${id}`,
    ADMIN_USER_DEPARTMENT: (id: string | number) => `/api/admin/users/${id}/department`,
    ADMIN_USER_RESET_PASSWORD: (id: string | number) => `/api/admin/users/${id}/reset-password`,
    ADMIN_USER_STATUS: (id: string | number) => `/api/admin/users/${id}/status`,
    RESIDENTS: '/api/apartments/residents',
    RESIDENT_DETAIL: (id: string | number) => `/api/apartments/residents/${id}`,
    RESIDENT_UPDATE: (id: string | number) => `/api/apartments/residents/${id}`,
    APPROVE_RESIDENT: (id: string | number) => `/api/apartments/residents/${id}/approve`,
    REVOKE_RESIDENT: (id: string | number) => `/api/apartments/residents/${id}/revoke`,
    ASSIGN_ROOM: (id: string | number) => `/api/apartments/residents/${id}/room`,
  },

  // 1a. Phân quyền RBAC động & Audit Log & Building Settings
  RBAC: {
    CATALOG: '/api/admin/rbac/catalog',
    USER_PERMISSIONS: (id: string | number) => `/api/admin/rbac/users/${id}/permissions`,
    USER_OVERRIDES: (id: string | number) => `/api/admin/rbac/users/${id}/overrides`,
    DELETE_OVERRIDE: (id: string | number, overrideId: string | number) =>
      `/api/admin/rbac/users/${id}/overrides/${overrideId}`,
  },
  AUDIT: {
    LOGS: '/api/admin/audit-logs',
  },
  SETTINGS: {
    BUILDING_PUBLIC: '/api/settings/building/public',
    BUILDING: '/api/settings/building',
  },

  // 1b. Phân hệ Quản lý Căn hộ, Hộ gia đình, Phương tiện & Tài liệu (Prompt 5/10)
  ROOMS: {
    LIST: '/api/rooms',
    DETAIL: (id: string | number) => `/api/rooms/${id}`,
    CREATE: '/api/rooms',
    UPDATE: (id: string | number) => `/api/rooms/${id}`,
    ARCHIVE: (id: string | number) => `/api/rooms/${id}/archive`,
    RESTORE: (id: string | number) => `/api/rooms/${id}/restore`,
  },
  HOUSEHOLDS: {
    LIST: '/api/households',
    DETAIL: (id: string | number) => `/api/households/${id}`,
    CREATE: '/api/households',
    UPDATE: (id: string | number) => `/api/households/${id}`,
    APPROVE: (id: string | number) => `/api/households/${id}/approve`,
    REJECT: (id: string | number) => `/api/households/${id}/reject`,
    MOVE_OUT: (id: string | number) => `/api/households/${id}/move-out`,
  },
  VEHICLES: {
    LIST: '/api/vehicles',
    DETAIL: (id: string | number) => `/api/vehicles/${id}`,
    CREATE: '/api/vehicles',
    UPDATE: (id: string | number) => `/api/vehicles/${id}`,
    APPROVE: (id: string | number) => `/api/vehicles/${id}/approve`,
    REJECT: (id: string | number) => `/api/vehicles/${id}/reject`,
    REVOKE: (id: string | number) => `/api/vehicles/${id}/revoke`,
  },
  DOCUMENTS: {
    LIST: '/api/documents',
    SUMMARY: '/api/documents/summary',
    DETAIL: (id: string | number) => `/api/documents/${id}`,
    DOWNLOAD: (id: string | number) => `/api/documents/${id}/download`,
    CREATE: '/api/documents',
    UPDATE: (id: string | number) => `/api/documents/${id}`,
    EXTRACT_PREVIEW: (id: string | number) => `/api/documents/${id}/extract-preview`,
    TRANSCRIPTION: (id: string | number) => `/api/documents/${id}/transcription`,
    SUBMIT_REVIEW: (id: string | number) => `/api/documents/${id}/submit-review`,
    APPROVE: (id: string | number) => `/api/documents/${id}/approve`,
    REJECT: (id: string | number) => `/api/documents/${id}/reject`,
    REQUEST_CHANGES: (id: string | number) => `/api/documents/${id}/request-changes`,
    WITHDRAW: (id: string | number) => `/api/documents/${id}/withdraw`,
    PUBLISH: (id: string | number) => `/api/documents/${id}/publish`,
    ARCHIVE: (id: string | number) => `/api/documents/${id}/archive`,
  },

  // 1c. Phân hệ Tài sản, Bảo trì định kỳ, WorkOrder, Kho, Nhà cung cấp & Hợp đồng (Prompt 6/10)
  ASSETS: {
    LIST: '/api/assets',
    DETAIL: (id: string | number) => `/api/assets/${id}`,
    HISTORY: (id: string | number) => `/api/assets/${id}/history`,
    CREATE: '/api/assets',
    UPDATE: (id: string | number) => `/api/assets/${id}`,
    RETIRE: (id: string | number) => `/api/assets/${id}/retire`,
  },
  MAINTENANCE: {
    PLANS: '/api/maintenance/plans',
    PLAN_DETAIL: (id: string | number) => `/api/maintenance/plans/${id}`,
    PLAN_PAUSE: (id: string | number) => `/api/maintenance/plans/${id}/pause`,
    PLAN_RESUME: (id: string | number) => `/api/maintenance/plans/${id}/resume`,
    PLAN_ARCHIVE: (id: string | number) => `/api/maintenance/plans/${id}/archive`,
    RUNS: '/api/maintenance/runs',
    RUN_GENERATE: '/api/maintenance/runs/generate',
    RUN_DETAIL: (id: string | number) => `/api/maintenance/runs/${id}`,
    RUN_START: (id: string | number) => `/api/maintenance/runs/${id}/start`,
    RUN_COMPLETE: (id: string | number) => `/api/maintenance/runs/${id}/complete`,
    RUN_FAIL: (id: string | number) => `/api/maintenance/runs/${id}/fail`,
    RUN_CANCEL: (id: string | number) => `/api/maintenance/runs/${id}/cancel`,
    RUN_WORK_ORDER: (id: string | number) => `/api/maintenance/runs/${id}/work-order`,
    WORK_ORDERS: '/api/maintenance/work-orders',
    WORK_ORDER_DETAIL: (id: string | number) => `/api/maintenance/work-orders/${id}`,
    WORK_ORDER_ASSIGN: (id: string | number) => `/api/maintenance/work-orders/${id}/assign`,
    WORK_ORDER_STATUS: (id: string | number) => `/api/maintenance/work-orders/${id}/status`,
  },
  INVENTORY: {
    ITEMS: '/api/inventory/items',
    ITEM_DETAIL: (id: string | number) => `/api/inventory/items/${id}`,
    ITEM_DEACTIVATE: (id: string | number) => `/api/inventory/items/${id}/deactivate`,
    TRANSACTIONS: '/api/inventory/transactions',
    RECEIPT: '/api/inventory/transactions/receipt',
    ISSUE: '/api/inventory/transactions/issue',
    RETURN: '/api/inventory/transactions/return',
    ADJUSTMENT: '/api/inventory/transactions/adjustment',
  },
  VENDORS: {
    LIST: '/api/vendors',
    DETAIL: (id: string | number) => `/api/vendors/${id}`,
    CREATE: '/api/vendors',
    UPDATE: (id: string | number) => `/api/vendors/${id}`,
    DEACTIVATE: (id: string | number) => `/api/vendors/${id}/deactivate`,
  },
  CONTRACTS: {
    LIST: '/api/contracts',
    DETAIL: (id: string | number) => `/api/contracts/${id}`,
    CREATE: '/api/contracts',
    UPDATE: (id: string | number) => `/api/contracts/${id}`,
    SUBMIT: (id: string | number) => `/api/contracts/${id}/submit`,
    APPROVE: (id: string | number) => `/api/contracts/${id}/approve`,
    REJECT: (id: string | number) => `/api/contracts/${id}/reject`,
    TERMINATE: (id: string | number) => `/api/contracts/${id}/terminate`,
    EXPENSES: (id: string | number) => `/api/contracts/${id}/expenses`,
    EXPIRY_ALERTS: '/api/contracts/expiry-alerts',
    DISPATCH_ALERTS: '/api/contracts/expiry-alerts/dispatch',
  },

  // 1d. Phân hệ Ca trực, Checklist, Khách & Nhật ký An ninh (Prompt 7/10)
  SHIFTS: {
    LIST: '/api/operations/shifts',
    DETAIL: (id: string | number) => `/api/operations/shifts/${id}`,
    CREATE: '/api/operations/shifts',
    UPDATE: (id: string | number) => `/api/operations/shifts/${id}`,
    CANCEL: (id: string | number) => `/api/operations/shifts/${id}/cancel`,
    ASSIGNMENTS: (id: string | number) => `/api/operations/shifts/${id}/assignments`,
    REMOVE_ASSIGNMENT: (id: string | number, assignmentId: string | number) =>
      `/api/operations/shifts/${id}/assignments/${assignmentId}`,
    CHECK_IN: (id: string | number) => `/api/operations/shifts/${id}/check-in`,
    CHECK_OUT: (id: string | number) => `/api/operations/shifts/${id}/check-out`,
    HANDOVER: (id: string | number) => `/api/operations/shifts/${id}/handover`,
    HANDOVERS: '/api/operations/shifts/handovers',
  },
  CHECKLISTS: {
    TEMPLATES: '/api/operations/checklists/templates',
    TEMPLATE_DETAIL: (id: string | number) => `/api/operations/checklists/templates/${id}`,
    TEMPLATE_PUBLISH: (id: string | number) => `/api/operations/checklists/templates/${id}/publish`,
    TEMPLATE_ARCHIVE: (id: string | number) => `/api/operations/checklists/templates/${id}/archive`,
    RUNS: '/api/operations/checklists/runs',
    RUN_DETAIL: (id: string | number) => `/api/operations/checklists/runs/${id}`,
    RUN_GENERATE: '/api/operations/checklists/runs/generate',
    RUN_START: (id: string | number) => `/api/operations/checklists/runs/${id}/start`,
    RUN_ITEM: (id: string | number, itemId: string | number) =>
      `/api/operations/checklists/runs/${id}/items/${itemId}`,
    RUN_SUBMIT: (id: string | number) => `/api/operations/checklists/runs/${id}/submit`,
    RUN_REVIEW: (id: string | number) => `/api/operations/checklists/runs/${id}/review`,
    RUN_REOPEN: (id: string | number) => `/api/operations/checklists/runs/${id}/reopen`,
  },
  VISITORS: {
    LIST: '/api/security/visitors',
    CURRENTLY_INSIDE: '/api/security/visitors/currently-inside',
    VERIFY_VEHICLE: (plate: string) =>
      `/api/security/visitors/verify-vehicle?plate=${encodeURIComponent(plate)}`,
    DETAIL: (id: string | number) => `/api/security/visitors/${id}`,
    REGISTER: '/api/security/visitors',
    APPROVE: (id: string | number) => `/api/security/visitors/${id}/approve`,
    CHECK_IN: (id: string | number) => `/api/security/visitors/${id}/check-in`,
    CHECK_OUT: (id: string | number) => `/api/security/visitors/${id}/check-out`,
    DENY: (id: string | number) => `/api/security/visitors/${id}/deny`,
    NO_SHOW: (id: string | number) => `/api/security/visitors/${id}/no-show`,
  },
  SECURITY_LOGS: {
    LIST: '/api/security/logs',
    PATROLS: '/api/security/logs/patrols',
    HANDOVERS: '/api/security/logs/handovers',
    DETAIL: (id: string | number) => `/api/security/logs/${id}`,
    CREATE: '/api/security/logs',
    FOLLOW_UP: (id: string | number) => `/api/security/logs/${id}/follow-up`,
    RESOLVE: (id: string | number) => `/api/security/logs/${id}/resolve`,
  },

  // 2. Phân hệ Báo hỏng & Luồng Sự cố (Phụ trách: Hiếu)
  TICKETS: {
    CREATE: '/api/tickets',
    LIST: '/api/tickets',
    MY_TICKETS: '/api/tickets/my-tickets',
    DETAIL: (id: string | number) => `/api/tickets/${id}`,
    ASSIGN: (id: string | number) => `/api/tickets/${id}/assign`,
    TECHNICIAN_TICKETS: '/api/technician/tickets',
    TICKET_STATUS: (id: string | number) => `/api/tickets/${id}/status`,
    UPDATE_STATUS: (id: string | number) => `/api/technician/tickets/${id}/status`,
    SUBMIT_MATERIALS: (id: string | number) => `/api/technician/tickets/${id}/materials`,
    RATE: (id: string | number) => `/api/tickets/${id}/rate`,
    HISTORY: (id: string | number) => `/api/tickets/${id}/history`,
    NOTES: (id: string | number) => `/api/tickets/${id}/notes`,
    CLASSIFICATION: (id: string | number) => `/api/tickets/${id}/classification`,
    CANCEL: (id: string | number) => `/api/tickets/${id}/cancel`,
    QUOTES: (id: string | number) => `/api/tickets/${id}/quotes`,
    QUOTE_DETAIL: (id: string | number, quoteId: string | number) =>
      `/api/tickets/${id}/quotes/${quoteId}`,
    QUOTE_SUBMIT: (id: string | number, quoteId: string | number) =>
      `/api/tickets/${id}/quotes/${quoteId}/submit`,
    QUOTE_APPROVE: (id: string | number, quoteId: string | number) =>
      `/api/tickets/${id}/quotes/${quoteId}/approve`,
    QUOTE_SEND: (id: string | number, quoteId: string | number) =>
      `/api/tickets/${id}/quotes/${quoteId}/send`,
    QUOTE_RESPOND: (id: string | number, quoteId: string | number) =>
      `/api/tickets/${id}/quotes/${quoteId}/respond`,
  },

  // 2b. Phân hệ Cảnh báo Khẩn cấp SOS / Báo cháy (độc lập với Ticket)
  EMERGENCY: {
    LIST: '/api/emergency-alerts',
    TRIGGER: '/api/emergency-alerts',
    DETAIL: (id: string | number) => `/api/emergency-alerts/${id}`,
    ACKNOWLEDGE: (id: string | number) => `/api/emergency-alerts/${id}/acknowledge`,
    RESPOND: (id: string | number) => `/api/emergency-alerts/${id}/respond`,
    RESOLVE: (id: string | number) => `/api/emergency-alerts/${id}/resolve`,
  },

  // 3. Phân hệ Hóa đơn, Biểu phí, Tài chính & Đồng hồ điện/nước (Prompt 4/10)
  INVOICES: {
    CREATE: '/api/invoices',
    LIST: '/api/invoices',
    DETAIL: (id: string | number) => `/api/invoices/${id}`,
    UPDATE: (id: string | number) => `/api/invoices/${id}`,
    SUBMIT: (id: string | number) => `/api/invoices/${id}/submit`,
    APPROVE: (id: string | number) => `/api/invoices/${id}/approve`,
    VOID: (id: string | number) => `/api/invoices/${id}/void`,
    BATCH_PREVIEW: '/api/invoices/batch-monthly/preview',
    BATCH_EXECUTE: '/api/invoices/batch-monthly/execute',
    MY_INVOICE: '/api/invoices/my-invoice',
    VIETQR: (id: string | number) => `/api/invoices/${id}/vietqr`,
    UPDATE_STATUS: (id: string | number) => `/api/invoices/${id}/status`,
    ADJUSTMENTS: (id: string | number) => `/api/invoices/${id}/adjustments`,
    ADJUSTMENT_APPROVE: (id: string | number, adjId: string | number) =>
      `/api/invoices/${id}/adjustments/${adjId}/approve`,
    ADJUSTMENT_REJECT: (id: string | number, adjId: string | number) =>
      `/api/invoices/${id}/adjustments/${adjId}/reject`,
    PAYMENT_REVERSALS: (id: string | number, paymentId: string | number) =>
      `/api/invoices/${id}/payments/${paymentId}/reversals`,
    PAYMENT_REVERSAL_APPROVE: (
      id: string | number,
      paymentId: string | number,
      revId: string | number
    ) => `/api/invoices/${id}/payments/${paymentId}/reversals/${revId}/approve`,
    PAYMENT_REVERSAL_REJECT: (
      id: string | number,
      paymentId: string | number,
      revId: string | number
    ) => `/api/invoices/${id}/payments/${paymentId}/reversals/${revId}/reject`,
  },

  FINANCE: {
    SUMMARY: '/api/finance/summary',
    DEBT: '/api/finance/debt',
    TARIFFS: '/api/finance/tariffs',
    TARIFF_DETAIL: (id: string | number) => `/api/finance/tariffs/${id}`,
    TARIFF_SUBMIT: (id: string | number) => `/api/finance/tariffs/${id}/submit`,
    TARIFF_APPROVE: (id: string | number) => `/api/finance/tariffs/${id}/approve`,
    TARIFF_DEACTIVATE: (id: string | number) => `/api/finance/tariffs/${id}/deactivate`,
    EXPENSES: '/api/finance/expenses',
    EXPENSE_DETAIL: (id: string | number) => `/api/finance/expenses/${id}`,
    EXPENSE_SUBMIT: (id: string | number) => `/api/finance/expenses/${id}/submit`,
    EXPENSE_APPROVE: (id: string | number) => `/api/finance/expenses/${id}/approve`,
    EXPENSE_REJECT: (id: string | number) => `/api/finance/expenses/${id}/reject`,
    EXPENSE_PAY: (id: string | number) => `/api/finance/expenses/${id}/pay`,
    EXPENSE_VOID: (id: string | number) => `/api/finance/expenses/${id}/void`,
    BUDGETS: '/api/finance/budgets',
    BUDGET_DETAIL: (id: string | number) => `/api/finance/budgets/${id}`,
    BUDGET_SUBMIT: (id: string | number) => `/api/finance/budgets/${id}/submit`,
    BUDGET_APPROVE: (id: string | number) => `/api/finance/budgets/${id}/approve`,
    BUDGET_REJECT: (id: string | number) => `/api/finance/budgets/${id}/reject`,
    PERIODS: '/api/finance/periods',
    PERIOD_LOCK: (period: string) => `/api/finance/periods/${encodeURIComponent(period)}/lock`,
    PERIOD_CLOSE: (period: string) => `/api/finance/periods/${encodeURIComponent(period)}/close`,
    PERIOD_REOPEN: (period: string) => `/api/finance/periods/${encodeURIComponent(period)}/reopen`,
  },

  METERS: {
    LIST: '/api/meters',
    CREATE: '/api/meters',
    UPDATE: (id: string | number) => `/api/meters/${id}`,
    READINGS: '/api/meters/readings',
    READING_CREATE: '/api/meters/readings',
    READING_APPROVE: (id: string | number) => `/api/meters/readings/${id}/approve`,
    READING_REJECT: (id: string | number) => `/api/meters/readings/${id}/reject`,
  },

  // 4. Phân hệ Hòm thư góp ý (Phụ trách: Hiếu)
  FEEDBACK: {
    SUBMIT: '/api/feedback',
    LIST: '/api/feedback',
    MY_FEEDBACK: '/api/feedback/my-feedback',
    REPLY: (id: string | number) => `/api/feedback/${id}/reply`,
    UPDATE_STATUS: (id: string | number) => `/api/feedback/${id}/status`,
  },

  // 5. Phân hệ Thông báo & Trung tâm Thông báo server-side (Prompt 8/10)
  NOTIFICATIONS: {
    CREATE: '/api/notifications',
    LIST: '/api/notifications',
    UNREAD_COUNT: '/api/notifications/unread-count',
    MARK_READ: (id: string | number) => `/api/notifications/${id}/read`,
    READ_ALL: '/api/notifications/read-all',
    ACTIVITY: '/api/notifications/activity',
    ACTIVITY_MARK_READ: (key: string) => `/api/notifications/activity/${encodeURIComponent(key)}/read`,
    ACTIVITY_READ_ALL: '/api/notifications/activity/read-all',
    ACTIVITY_IMPORT_READ_STATE: '/api/notifications/activity/import-read-state',
  },

  // 6. Phân hệ Tải lên & Truy cập Media Cloudinary có chữ ký
  MEDIA: {
    SIGNATURE: '/api/media/signature',
    CONFIRM: '/api/media/confirm',
    ACCESS: (publicId: string) =>
      `/api/media/access/${publicId
        .split('/')
        .map((segment) => encodeURIComponent(segment))
        .join('/')}`,
  },

  // 7. Trung tâm Báo cáo, Xuất CSV/XLSX & Giám sát BQT (Prompt 9/10)
  REPORTS: {
    FINANCIAL: '/api/reports/financial',
    DEBT_AGING: '/api/reports/debt-aging',
    TICKETS: '/api/reports/tickets',
    OPERATIONS: '/api/reports/operations',
    ASSETS: '/api/reports/assets',
    INVENTORY: '/api/reports/inventory',
    SECURITY: '/api/reports/security',
    EXPORT: '/api/reports/export',
    EXPORT_JOBS: '/api/reports/export/jobs',
    EXPORT_JOB_DETAIL: (jobCode: string) => `/api/reports/export/jobs/${encodeURIComponent(jobCode)}`,
    EXPORT_JOB_DOWNLOAD: (jobCode: string) => `/api/reports/export/jobs/${encodeURIComponent(jobCode)}/download`,
  },
  BQT: {
    DASHBOARD: '/api/bqt/dashboard',
    APPROVALS_EXPENSES: '/api/bqt/approvals/expenses',
    APPROVE_EXPENSE: (id: string | number) => `/api/bqt/approvals/expenses/${id}/approve`,
    REJECT_EXPENSE: (id: string | number) => `/api/bqt/approvals/expenses/${id}/reject`,
    AUDIT_SUMMARY: '/api/bqt/audit-summary',
  },
};