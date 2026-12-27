import React from 'react';
import { Badge, type BadgeVariant } from './Badge';

const PRIORITY_MAP: Record<string, { label: string; variant: BadgeVariant }> = {
  LOW: { label: 'Thấp', variant: 'neutral' },
  NORMAL: { label: 'Bình thường', variant: 'info' },
  MEDIUM: { label: 'Trung bình', variant: 'info' },
  HIGH: { label: 'Cao', variant: 'warning' },
  URGENT: { label: 'Khẩn cấp', variant: 'danger' },
  CRITICAL: { label: 'Nghiêm trọng', variant: 'danger' },
  WARNING: { label: 'Cảnh báo', variant: 'warning' },
  INFO: { label: 'Thông tin', variant: 'sky' },
};

export interface PriorityBadgeProps {
  priority?: string | null;
  className?: string;
}

export const PriorityBadge: React.FC<PriorityBadgeProps> = ({ priority, className }) => {
  const key = String(priority || 'NORMAL').toUpperCase();
  const cfg = PRIORITY_MAP[key] || { label: key, variant: 'neutral' as BadgeVariant };
  return (
    <Badge variant={cfg.variant} className={className}>
      {cfg.label}
    </Badge>
  );
};
