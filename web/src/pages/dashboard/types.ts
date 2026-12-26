export interface DashboardStats {
  ticketsPending: number;
  ticketsAssigned: number;
  ticketsInProgress: number;
  ticketsNeedCompletion: number;
  feedbackPending: number;
}

export interface RecentTicket {
  id: number;
  category: string;
  description: string;
  status: string;
  createdAt: string;
  room?: { roomNumber: string } | null;
}

export interface RecentFeedback {
  id: number;
  title: string;
  content: string;
  isResolved: boolean;
  createdAt: string;
  resident?: { fullName: string } | null;
  room?: { roomNumber: string } | null;
}

export interface RecentAnnouncement {
  id: number;
  title: string;
  content: string;
  targetRoom?: string | null;
  createdAt: string;
}

export interface AdminSystemSummary {
  totalUsers: number;
  activeUsers: number;
  inactiveUsers: number;
  byRole: {
    ADMIN: number;
    STAFF?: number;
    BQT?: number;
    BQL?: number;
    TECHNICIAN?: number;
    RESIDENT: number;
  };
  byDepartment?: Record<string, number>;
  unassignedStaffCount?: number;
  pendingResidents: number;
  recentUsers: Array<{
    id: number;
    username: string;
    fullName: string;
    role: string;
    isActive: boolean;
    isApproved: boolean;
    createdAt: string;
  }>;
}
