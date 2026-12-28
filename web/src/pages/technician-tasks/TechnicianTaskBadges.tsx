import React from 'react';
import { Badge } from '../../components/common';
import { TicketStatusType } from './types';

export function renderTicketStatusBadge(status: TicketStatusType): React.ReactNode {
  switch (status) {
    case 'ASSIGNED':
      return <Badge variant="warning" dot>Chờ nhận việc</Badge>;
    case 'IN_PROGRESS':
      return <Badge variant="sky" dot>Đang sửa chữa</Badge>;
    case 'COMPLETED':
      return <Badge variant="success" dot>Chờ nghiệm thu</Badge>;
    case 'CLOSED':
      return <Badge variant="neutral" dot>Đã đóng</Badge>;
    case 'CANCELLED':
      return <Badge variant="danger" dot>Đã hủy</Badge>;
    default:
      return <Badge variant="warning" dot>{status}</Badge>;
  }
}

export function renderRatingStars(rating?: number | null): React.ReactNode {
  if (!rating || rating <= 0) return null;
  const stars = Math.min(5, Math.max(1, Math.round(rating)));
  return (
    <div className="inline-flex items-center gap-1.5" title={`Đánh giá: ${stars}/5 sao`}>
      <div className="inline-flex items-center gap-0.5" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((star) => (
          <span key={star} className={star <= stars ? 'text-amber-500 text-sm' : 'text-slate-300 text-sm'}>
            ★
          </span>
        ))}
      </div>
      <span className="text-xs font-semibold text-slate-600">({stars}/5 sao)</span>
    </div>
  );
}
