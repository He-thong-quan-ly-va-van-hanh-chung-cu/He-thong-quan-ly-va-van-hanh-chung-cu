import React from 'react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  LoadingSpinner,
} from '../../components/common';
import { formatTicketCategoryLabel } from '../../constants/ticketCategories';
import { RecentFeedback, RecentTicket } from './types';

interface BqlDashboardDetailsSectionProps {
  isBql: boolean;
  canViewTickets?: boolean;
  canAssignTickets?: boolean;
  canViewFeedback?: boolean;
  canReplyFeedback?: boolean;
  loading: boolean;
  ticketsPending: number;
  ticketsInProgress: number;
  ticketsNeedCompletion: number;
  urgentTickets: RecentTicket[];
  urgentFeedback: RecentFeedback[];
  onOpenTicketsModal: () => void;
  onOpenFeedbackModal: () => void;
}

export const BqlDashboardDetailsSection: React.FC<BqlDashboardDetailsSectionProps> = ({
  isBql,
  canViewTickets = true,
  canAssignTickets = true,
  canViewFeedback = true,
  canReplyFeedback = true,
  loading,
  ticketsPending,
  ticketsInProgress,
  ticketsNeedCompletion,
  urgentTickets,
  urgentFeedback,
  onOpenTicketsModal,
  onOpenFeedbackModal,
}) => {
  return (
    <div className={`grid grid-cols-1 ${canViewTickets && canViewFeedback ? 'lg:grid-cols-2' : ''} gap-6`}>
      {canViewTickets && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3 pb-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>Sự cố cần gán Thợ gấp</CardTitle>
                <Badge variant={ticketsNeedCompletion > 0 ? 'orange' : 'success'} dot>
                  Cần hoàn thành: {ticketsNeedCompletion} phiếu
                </Badge>
              </div>
              <p className="text-xs text-slate-500">
                Chờ gán thợ: {ticketsPending} phiếu · Đã giao / Đang xử lý: {ticketsInProgress} phiếu
              </p>
            </div>
            {isBql && (
              <Button
                variant="outline"
                size="sm"
                onClick={onOpenTicketsModal}
                className="shrink-0"
              >
                Xem tất cả
              </Button>
            )}
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <LoadingSpinner text="Đang nạp sự cố..." />
            ) : urgentTickets.length === 0 ? (
              <div className="p-6 text-center text-slate-500 text-sm font-medium">
                Không có sự cố nào đang chờ gán thợ.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {urgentTickets.map((t) => (
                  <div key={t.id} className="p-4 hover:bg-slate-50 transition flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <Badge variant="danger" dot>
                          {t.room?.roomNumber ? `Căn ${t.room.roomNumber}` : 'Khu vực chung'}
                        </Badge>
                        <span className="text-xs font-bold text-slate-700 uppercase">
                          {formatTicketCategoryLabel(t.category)}
                        </span>
                      </div>
                      <p className="text-sm text-slate-800 line-clamp-1">{t.description}</p>
                      <span className="text-[11px] text-slate-400">
                        Gửi lúc: {new Date(t.createdAt).toLocaleString('vi-VN')}
                      </span>
                    </div>
                    {isBql && canAssignTickets && (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={onOpenTicketsModal}
                        className="shrink-0"
                      >
                        Gán việc
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {canViewFeedback && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Ý kiến cư dân chờ phản hồi</CardTitle>
              <p className="text-xs text-slate-500 mt-0.5">Các góp ý, phản ánh chưa được BQL đánh dấu giải quyết</p>
            </div>
            {isBql && (
              <Button variant="outline" size="sm" onClick={onOpenFeedbackModal} className="shrink-0">
                Xem hòm thư
              </Button>
            )}
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <LoadingSpinner text="Đang nạp góp ý..." />
            ) : urgentFeedback.length === 0 ? (
              <div className="p-6 text-center text-slate-500 text-sm font-medium">
                Đã phản hồi và giải quyết hết ý kiến cư dân.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {urgentFeedback.map((f) => (
                  <div key={f.id} className="p-4 hover:bg-slate-50 transition flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <Badge variant="warning">
                          {f.room?.roomNumber ? `Căn ${f.room.roomNumber}` : 'Chung tòa nhà'}
                        </Badge>
                        <span className="text-xs text-slate-500 font-medium">
                          {f.resident?.fullName || 'Cư dân'}
                        </span>
                      </div>
                      <h4 className="text-sm font-bold text-slate-900 line-clamp-1">{f.title}</h4>
                      <p className="text-xs text-slate-600 line-clamp-1">{f.content}</p>
                    </div>
                    {isBql && canReplyFeedback && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={onOpenFeedbackModal}
                        className="shrink-0"
                      >
                        Trả lời
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
};
