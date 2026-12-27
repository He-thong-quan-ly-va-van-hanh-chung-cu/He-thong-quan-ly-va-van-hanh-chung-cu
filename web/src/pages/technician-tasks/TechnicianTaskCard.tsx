import React from 'react';
import { formatTicketCategoryLabel } from '../../constants/ticketCategories';
import { TechnicianTicketItem, TicketStatusType } from './types';

interface TechnicianTaskCardProps {
  ticket: TechnicianTicketItem;
  onViewDetail: (ticket: TechnicianTicketItem) => void;
}

const STATUS_META: Record<TicketStatusType, { label: string; badgeClass: string }> = {
  PENDING: { label: 'Chờ tiếp nhận', badgeClass: 'bg-amber-100 text-amber-800 border-amber-200' },
  ASSIGNED: { label: 'Chờ nhận việc', badgeClass: 'bg-amber-100 text-amber-800 border-amber-200' },
  IN_PROGRESS: { label: 'Đang sửa chữa', badgeClass: 'bg-sky-100 text-sky-800 border-sky-200' },
  COMPLETED: { label: 'Chờ nghiệm thu', badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  CLOSED: { label: 'Đã đóng', badgeClass: 'bg-slate-100 text-slate-700 border-slate-200' },
  CANCELLED: { label: 'Đã hủy', badgeClass: 'bg-slate-100 text-slate-500 border-slate-200' },
};

export const TechnicianTaskCard: React.FC<TechnicianTaskCardProps> = ({
  ticket,
  onViewDetail,
}) => {
  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onViewDetail(ticket);
    }
  };

  const statusMeta = STATUS_META[ticket.status] || {
    label: ticket.status,
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  };
  const categoryLabel = formatTicketCategoryLabel(ticket.category);

  return (
    <article
      className="bg-white border border-slate-200 hover:border-emerald-300 rounded-2xl p-3.5 shadow-sm hover:shadow-md transition cursor-pointer flex flex-col"
      role="button"
      tabIndex={0}
      onClick={() => onViewDetail(ticket)}
      onKeyDown={handleKeyDown}
      aria-label={`Xem chi tiết phiếu #${ticket.id} ${ticket.room ? `căn hộ P.${ticket.room.roomNumber}` : 'khu vực chung'}`}
    >
      <div className="flex items-center justify-between gap-2">
        <strong className="text-sm font-bold text-slate-900 truncate">
          #{ticket.id} · {ticket.room ? `P.${ticket.room.roomNumber}` : 'Khu vực chung'}
        </strong>
        <span className="text-[11px] font-medium text-slate-500 shrink-0">
          {ticket.room ? `Tầng ${ticket.room.floor ?? '—'}` : 'Tòa nhà'}
        </span>
      </div>
      <div className="flex items-center justify-between gap-2 mt-1.5">
        <span className="text-xs font-semibold text-emerald-800 truncate" title={categoryLabel}>
          {categoryLabel}
        </span>
        <span
          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border shrink-0 whitespace-nowrap ${statusMeta.badgeClass}`}
        >
          {statusMeta.label}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1 mt-1.5">
        <span
          className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
            ticket.ticketType === 'PAID_REPAIR'
              ? 'bg-amber-50 text-amber-800 border-amber-200'
              : 'bg-slate-50 text-slate-600 border-slate-200'
          }`}
        >
          {ticket.ticketType === 'PAID_REPAIR' ? 'Có phí (B)' : 'Chung cư (A)'}
        </span>
        {ticket.priority && (
          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
            {ticket.priority === 'URGENT'
              ? 'Khẩn'
              : ticket.priority === 'HIGH'
              ? 'Cao'
              : ticket.priority === 'LOW'
              ? 'Thấp'
              : 'TB'}
          </span>
        )}
        {ticket.slaStatus === 'OVERDUE' && (
          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-50 text-red-700 border border-red-200">
            Quá hạn SLA
          </span>
        )}
      </div>
      <p className="text-xs text-slate-600 line-clamp-2 mt-1.5 mb-0">
        {ticket.title || ticket.description}
      </p>
      <div className="text-[11px] text-slate-500 mt-auto pt-2 border-t border-slate-100">
        Người báo: <strong className="text-slate-700">{ticket.resident?.fullName || 'Cư dân'}</strong>
      </div>
    </article>
  );
};
