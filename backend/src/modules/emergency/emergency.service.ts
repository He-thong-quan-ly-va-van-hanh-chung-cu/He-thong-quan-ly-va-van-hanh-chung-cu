// =========================================================================
// DỊCH VỤ ĐỊNH DẠNG & PHÂN QUYỀN CẢNH BÁO KHẨN CẤP (SOS / FIRE_ALARM)
// =========================================================================

import { EmergencyAlertType, Role, StaffDepartment } from '@prisma/client';
import { hasRequestPermission } from '../../common/middleware/auth';
import { EmergencySocketPayload } from '../notifications/notifications.socket';

export const EMERGENCY_ALERT_INCLUDE = {
  room: {
    select: { id: true, roomNumber: true, floor: true },
  },
  triggeredBy: {
    select: { id: true, fullName: true, phone: true, role: true },
  },
  acknowledgedBy: {
    select: { id: true, fullName: true, role: true, department: true },
  },
  resolvedBy: {
    select: { id: true, fullName: true, role: true, department: true },
  },
};

export function canUserViewEmergencyAlert(
  user: { id: number; role: Role; department?: StaffDepartment | null; permissions?: string[] },
  alert: { triggeredById: number; type: EmergencyAlertType }
): boolean {
  if (!hasRequestPermission(user as any, 'emergency.view')) return false;
  if (user.role === Role.RESIDENT) {
    return alert.triggeredById === user.id;
  }
  if (user.role === Role.STAFF && user.department === StaffDepartment.TECHNICAL && !hasRequestPermission(user as any, 'emergency.acknowledge')) {
    return alert.type === EmergencyAlertType.FIRE_ALARM;
  }
  return true;
}

export function serializeEmergencyForViewer(
  alert: any,
  viewer: { id: number; role: Role; department?: StaffDepartment | null; permissions?: string[] }
): any {
  const canSeePhone =
    viewer.id === alert.triggeredById ||
    hasRequestPermission(viewer as any, 'emergency.acknowledge') ||
    hasRequestPermission(viewer as any, 'residents.view_contact');

  const triggeredBy = alert.triggeredBy
    ? canSeePhone
      ? {
          id: alert.triggeredBy.id,
          fullName: alert.triggeredBy.fullName,
          phone: alert.triggeredBy.phone ?? null,
        }
      : {
          id: alert.triggeredBy.id,
          fullName: alert.triggeredBy.fullName,
        }
    : null;

  return {
    ...alert,
    triggeredBy,
  };
}

export function buildEmergencySocketPayload(alert: any): EmergencySocketPayload {
  return {
    id: alert.id,
    type: alert.type,
    status: alert.status,
    roomId: alert.roomId ?? null,
    roomNumber: alert.room?.roomNumber ?? null,
    floor: alert.room?.floor ?? null,
    locationNote: alert.locationNote ?? null,
    message: alert.message ?? null,
    triggeredById: alert.triggeredById,
    triggeredByName: alert.triggeredBy?.fullName || 'Cư dân',
    acknowledgedById: alert.acknowledgedById ?? null,
    acknowledgedAt: alert.acknowledgedAt ? new Date(alert.acknowledgedAt).toISOString() : null,
    respondingAt: alert.respondingAt ? new Date(alert.respondingAt).toISOString() : null,
    resolvedById: alert.resolvedById ?? null,
    resolvedAt: alert.resolvedAt ? new Date(alert.resolvedAt).toISOString() : null,
    resolutionNote: alert.resolutionNote ?? null,
    createdAt: alert.createdAt ? new Date(alert.createdAt).toISOString() : new Date().toISOString(),
    updatedAt: alert.updatedAt ? new Date(alert.updatedAt).toISOString() : new Date().toISOString(),
  };
}
