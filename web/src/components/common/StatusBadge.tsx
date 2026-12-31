import React from 'react';
import { Badge, type BadgeVariant } from './Badge';

const STATUS_MAP: Record<string, { label: string; variant: BadgeVariant }> = {
  DRAFT: { label: 'Bản nháp', variant: 'neutral' },
  PENDING: { label: 'Chờ tiếp nhận', variant: 'warning' },
  PENDING_APPROVAL: { label: 'Chờ phê duyệt', variant: 'warning' },
  PENDING_ADMIN_APPROVAL: { label: 'Chờ ADMIN phê duyệt', variant: 'violet' },
  PENDING_BQT_APPROVAL: { label: 'Chờ duyệt (Lịch sử)', variant: 'neutral' },
  ASSIGNED: { label: 'Đã phân công', variant: 'info' },
  IN_PROGRESS: { label: 'Đang xử lý', variant: 'primary' },
  APPROVED: { label: 'Đã phê duyệt', variant: 'sky' },
  ISSUED: { label: 'Đã phát hành', variant: 'info' },
  COMPLETED: { label: 'Hoàn tất', variant: 'success' },
  CLOSED: { label: 'Đã đóng', variant: 'success' },
  PAID: { label: 'Đã thanh toán', variant: 'success' },
  PARTIALLY_PAID: { label: 'Thanh toán một phần', variant: 'warning' },
  UNPAID: { label: 'Chưa thanh toán', variant: 'danger' },
  POSTED: { label: 'Đã ghi sổ', variant: 'success' },
  RESOLVED: { label: 'Đã giải quyết', variant: 'success' },
  REJECTED: { label: 'Đã từ chối', variant: 'danger' },
  VOIDED: { label: 'Đã hủy (VOID)', variant: 'danger' },
  CANCELLED: { label: 'Đã hủy', variant: 'danger' },
  ACTIVE: { label: 'Hoạt động', variant: 'success' },
  OPEN: { label: 'Đang mở', variant: 'success' },
  LOCKED: { label: 'Đã khóa', variant: 'warning' },
};

export interface StatusBadgeProps {
  status?: string | null;
  label?: string;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, label, className }) => {
  const key = String(status || '').toUpperCase();
  const cfg = STATUS_MAP[key] || { label: label || status || 'Không rõ', variant: 'neutral' as BadgeVariant };
  return (
    <Badge variant={cfg.variant} dot className={className}>
      {label || cfg.label}
    </Badge>
  );
};
