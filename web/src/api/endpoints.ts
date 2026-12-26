// ========================================================
// FILE THỐNG NHẤT DANH MỤC API DÙNG CHUNG TOÀN HỆ THỐNG
// ========================================================

export const API_ENDPOINTS = {
  // 1. Phân hệ Auth & Quản lý User (Phụ trách: Đăng Hoàng)
  AUTH: {
    LOGIN: '/api/auth/login',
    DEMO_SESSIONS: '/api/auth/demo-sessions',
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

  // 1b. Phân hệ Quản lý Căn hộ (Rooms)
  ROOMS: {
    LIST: '/api/rooms',
    CREATE: '/api/rooms',
    UPDATE: (id: string | number) => `/api/rooms/${id}`,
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

  // 3. Phân hệ Hóa đơn & Biểu phí (Phụ trách: Hiếu)
  INVOICES: {
    CREATE: '/api/invoices',
    LIST: '/api/invoices',
    MY_INVOICE: '/api/invoices/my-invoice',
    VIETQR: (id: string | number) => `/api/invoices/${id}/vietqr`,
    UPDATE_STATUS: (id: string | number) => `/api/invoices/${id}/status`,
  },

  // 4. Phân hệ Hòm thư góp ý (Phụ trách: Hiếu)
  FEEDBACK: {
    SUBMIT: '/api/feedback',
    LIST: '/api/feedback',
    MY_FEEDBACK: '/api/feedback/my-feedback',
    REPLY: (id: string | number) => `/api/feedback/${id}/reply`,
    UPDATE_STATUS: (id: string | number) => `/api/feedback/${id}/status`,
  },

  // 5. Phân hệ Thông báo & Push Notification (Phụ trách: Đăng Hoàng)
  NOTIFICATIONS: {
    CREATE: '/api/notifications',
    LIST: '/api/notifications',
    ACTIVITY: '/api/notifications/activity',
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
};