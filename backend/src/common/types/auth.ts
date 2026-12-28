import { Role, StaffDepartment } from '@prisma/client';

export interface AuthUser {
  id: number;
  role: Role;
  department?: StaffDepartment | null;
  username?: string;
  fullName?: string;
  roomId?: number | null;
  mustChangePassword?: boolean;
  sessionId?: string;
  permissions?: string[];
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      authError?: string;
      requestId?: string;
    }
  }
}
