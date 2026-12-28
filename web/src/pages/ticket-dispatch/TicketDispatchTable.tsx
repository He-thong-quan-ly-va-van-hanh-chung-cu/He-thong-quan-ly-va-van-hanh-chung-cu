import React from 'react';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardHeader,
  CardTitle,
  EmptyState,
  LoadingSpinner,
  Pagination,
} from '../../components/common';
import { formatTicketCategoryLabel } from '../../constants/ticketCategories';
import { isSafeMediaUrl, PaginationMeta, TicketItem, TicketStatusType } from './types';

interface TicketDispatchTableProps {
  tickets: TicketItem[];
  loading: boolean;
  errorMessage: string;
  pagination: PaginationMeta;
  canAssignTickets?: boolean;
  hasActiveFilter: boolean;
  onResetFilters: () => void;
  onOpenDetailModal: (ticket: TicketItem) => void;
  onOpenAssignModal: (ticket: TicketItem) => void;
  onPageChange: (page: number) => void;
  renderStatusBadge: (status: TicketStatusType) => React.ReactNode;
}

export const TicketDispatchTable: React.FC<TicketDispatchTableProps> = ({
  tickets,
  loading,
  errorMessage,
  pagination,
  canAssignTickets = false,
  hasActiveFilter,
  onResetFilters,
  onOpenDetailModal,
  onOpenAssignModal,
  onPageChange,
  renderStatusBadge,
}) => {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>
            Danh Sách Sự Cố Kỹ Thuật ({pagination.total} phiếu)
          </CardTitle>
          {loading && <LoadingSpinner size="sm" />}
        </div>
      </CardHeader>

      {errorMessage && (
        <div className="px-5 pb-4">
          <AlertBanner type="error" message={errorMessage} />
        </div>
      )}

      {loading ? (
        <div className="p-12 text-center">
          <LoadingSpinner size="lg" text="Đang nạp dữ liệu phiếu báo hỏng..." />
        </div>
      ) : tickets.length === 0 ? (
        <div className="p-8">
          <EmptyState
            title="Không có phiếu sự cố nào"
            description={
              hasActiveFilter
                ? 'Không tìm thấy phiếu sự cố nào phù hợp với bộ lọc hiện tại.'
                : 'Hiện tại tòa nhà không ghi nhận sự cố kỹ thuật nào cần xử lý.'
            }
            actionLabel={hasActiveFilter ? 'Xóa bộ lọc' : undefined}
            onAction={hasActiveFilter ? onResetFilters : undefined}
          />
        </div>
      ) : (
        <>
          <div className="overflow-x-auto w-full">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th scope="col" className="px-4 py-3 font-semibold text-slate-600 text-xs uppercase tracking-wider whitespace-nowrap">
                    Mã / Hạng mục
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold text-slate-600 text-xs uppercase tracking-wider whitespace-nowrap">
                    Căn hộ / Người báo
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold text-slate-600 text-xs uppercase tracking-wider">
                    Mô tả sự cố
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold text-slate-600 text-xs uppercase tracking-wider whitespace-nowrap">
                    Trạng thái
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold text-slate-600 text-xs uppercase tracking-wider whitespace-nowrap">
                    Thợ phụ trách
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold text-slate-600 text-xs uppercase tracking-wider text-right whitespace-nowrap">
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {tickets.map((t) => (
                  <tr
                    key={t.id}
                    className={`transition-colors ${
                      t.isDuplicate ? 'bg-amber-50/50 hover:bg-amber-50/80' : 'hover:bg-slate-50/75'
                    }`}
                  >
                    <td className="px-4 py-3.5 align-middle">
                      <div className="flex flex-col gap-1">
                        <span className="font-bold text-slate-900">
                          #{t.id} - {formatTicketCategoryLabel(t.category)}
                        </span>
                        <span className="text-xs text-slate-500">
                          {new Date(t.createdAt).toLocaleString('vi-VN')}
                        </span>
                        <div className="flex flex-wrap gap-1">
                          <Badge variant={t.ticketType === 'PAID_REPAIR' ? 'warning' : 'neutral'}>
                            {t.ticketType === 'PAID_REPAIR' ? 'Có phí (B)' : 'Chung cư (A)'}
                          </Badge>
                          {t.priority && (
                            <Badge variant={t.priority === 'URGENT' || t.priority === 'HIGH' ? 'info' : 'neutral'}>
                              {t.priority === 'URGENT'
                                ? 'Khẩn'
                                : t.priority === 'HIGH'
                                ? 'Cao'
                                : t.priority === 'LOW'
                                ? 'Thấp'
                                : 'TB'}
                            </Badge>
                          )}
                          {t.slaStatus === 'OVERDUE' && (
                            <Badge variant="warning">Quá hạn SLA</Badge>
                          )}
                        </div>
                        {t.isDuplicate && (
                          <div>
                            <Badge variant="warning">Trùng lặp 24h</Badge>
                          </div>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3.5 align-middle">
                      <div className="flex flex-col gap-0.5">
                        <span className="font-semibold text-slate-900">
                          {t.room?.roomNumber ? `Phòng ${t.room.roomNumber}` : 'Khu vực chung'}
                        </span>
                        <span className="text-xs text-slate-500">
                          {t.resident?.fullName || `Cư dân #${t.residentId}`}
                        </span>
                        {t.resident?.phone && (
                          <span className="text-xs text-slate-500 tabular-nums">
                            {t.resident.phone}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3.5 align-middle max-w-xs">
                      <div className="flex flex-col gap-1">
                        {t.title && (
                          <span className="font-semibold text-slate-900">
                            {t.title}
                          </span>
                        )}
                        <p className="m-0 text-[13px] text-slate-600 line-clamp-2">
                          {t.description}
                        </p>
                        {isSafeMediaUrl(t.mediaUrl) && (
                          <span className="text-xs font-medium text-blue-600">
                            Có đính kèm sự cố
                          </span>
                        )}
                        {isSafeMediaUrl(t.completedMediaUrl) && (
                          <span className="text-xs font-medium text-emerald-700">
                            Có tệp nghiệm thu
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3.5 align-middle whitespace-nowrap">
                      {renderStatusBadge(t.status)}
                    </td>

                    <td className="px-4 py-3.5 align-middle">
                      {t.technician ? (
                        <div className="flex flex-col gap-0.5">
                          <span className="font-semibold text-slate-900">
                            {t.technician.fullName}
                          </span>
                          {t.technician.phone && (
                            <span className="text-xs text-slate-500 tabular-nums">
                              {t.technician.phone}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[13px] text-slate-400 italic">
                          Chưa phân công
                        </span>
                      )}
                    </td>

                    <td className="px-4 py-3.5 align-middle text-right whitespace-nowrap">
                      <div className="inline-flex justify-end gap-2 flex-nowrap">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => onOpenDetailModal(t)}
                          title="Xem chi tiết phiếu sự cố"
                          className="whitespace-nowrap"
                        >
                          Chi tiết
                        </Button>
                        {canAssignTickets && t.status !== 'COMPLETED' && t.status !== 'CLOSED' && t.status !== 'CANCELLED' && (
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => onOpenAssignModal(t)}
                            title={t.technicianId ? 'Điều chuyển thợ kỹ thuật khác' : 'Phân công thợ kỹ thuật'}
                            className="whitespace-nowrap"
                          >
                            {t.technicianId ? 'Đổi thợ' : 'Gán việc'}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {pagination.totalPages > 1 && (
            <div className="p-4 border-t border-slate-200">
              <Pagination
                currentPage={pagination.page}
                totalPages={pagination.totalPages}
                totalRecords={pagination.total}
                onPageChange={onPageChange}
              />
            </div>
          )}
        </>
      )}
    </Card>
  );
};
