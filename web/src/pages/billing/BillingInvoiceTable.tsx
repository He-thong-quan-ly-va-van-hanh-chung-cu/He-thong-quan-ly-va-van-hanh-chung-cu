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
import { InvoiceItem, InvoiceStatusType, InvoiceWorkflowStatusType, PaginationMeta } from './types';
import { formatCents, formatCurrency, subtractMoney, toCents } from './money';

interface BillingInvoiceTableProps {
  invoices: InvoiceItem[];
  loading: boolean;
  errorMessage: string;
  pagination: PaginationMeta;
  hasActiveFilter: boolean;
  onResetFilters: () => void;
  onOpenCreateModal: () => void;
  onOpenPayModal: (invoice: InvoiceItem) => void;
  onViewPayments: (invoice: InvoiceItem) => void;
  onPageChange: (page: number) => void;
  currentUserId?: number | null;
  canSubmit?: boolean;
  canApprove?: boolean;
  canReconcile?: boolean;
  canVoid?: boolean;
  canAdjust?: boolean;
  onSubmitForApproval?: (invoice: InvoiceItem) => void;
  onApproveInvoice?: (invoice: InvoiceItem) => void;
  onVoidInvoice?: (invoice: InvoiceItem) => void;
  onOpenAdjustModal?: (invoice: InvoiceItem) => void;
}

const renderStatusBadge = (status: InvoiceStatusType) => {
  switch (status) {
    case 'UNPAID':
      return <Badge variant="warning">Chưa nộp</Badge>;
    case 'PARTIALLY_PAID':
      return <Badge variant="sky">Thanh toán một phần</Badge>;
    case 'PAID':
      return <Badge variant="success">Đã thu đủ</Badge>;
    default:
      return <Badge variant="neutral">{status}</Badge>;
  }
};

const renderWorkflowBadge = (wf?: InvoiceWorkflowStatusType) => {
  switch (wf) {
    case 'DRAFT':
      return <Badge variant="neutral">Nháp</Badge>;
    case 'PENDING_APPROVAL':
      return <Badge variant="warning">Chờ duyệt</Badge>;
    case 'ISSUED':
      return <Badge variant="success">Đã phát hành</Badge>;
    case 'VOIDED':
      return <Badge variant="danger">Đã hủy</Badge>;
    default:
      return <Badge variant="success">Đã phát hành</Badge>;
  }
};

export const BillingInvoiceTable: React.FC<BillingInvoiceTableProps> = ({
  invoices,
  loading,
  errorMessage,
  pagination,
  hasActiveFilter,
  onResetFilters,
  onOpenCreateModal,
  onOpenPayModal,
  onViewPayments,
  onPageChange,
  currentUserId = null,
  canSubmit = false,
  canApprove = false,
  canReconcile = true,
  canVoid = false,
  canAdjust = false,
  onSubmitForApproval,
  onApproveInvoice,
  onVoidInvoice,
  onOpenAdjustModal,
}) => {
  return (
    <Card>
      <CardHeader>
        <div className="flex justify-between items-center">
          <CardTitle>Danh Mục Hóa Đơn ({pagination.total} bản ghi)</CardTitle>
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
          <LoadingSpinner size="lg" text="Đang nạp dữ liệu hóa đơn..." />
        </div>
      ) : invoices.length === 0 ? (
        <div className="p-8">
          <EmptyState
            title="Không có hóa đơn nào"
            description={
              hasActiveFilter
                ? 'Không tìm thấy hóa đơn nào phù hợp với bộ lọc đã chọn.'
                : 'Hiện tại hệ thống chưa lập hóa đơn nào cho tòa nhà.'
            }
            actionLabel={hasActiveFilter ? 'Xóa bộ lọc' : 'Lập hóa đơn đầu tiên'}
            onAction={hasActiveFilter ? onResetFilters : onOpenCreateModal}
          />
        </div>
      ) : (
        <>
          <div className="overflow-x-auto w-full">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500 font-semibold">
                  <th className="py-3 px-4">Mã HĐ / Loại / Kỳ</th>
                  <th className="py-3 px-4">Căn hộ</th>
                  <th className="py-3 px-4">Chi tiết biểu phí</th>
                  <th className="py-3 px-4">Tổng tiền</th>
                  <th className="py-3 px-4">Đã nộp / Còn thiếu</th>
                  <th className="py-3 px-4">Quy trình & TT</th>
                  <th className="py-3 px-4 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {invoices.map((inv) => {
                  const wf = inv.workflowStatus ?? 'ISSUED';
                  const totalCents = toCents(inv.totalAmount, true);
                  const paidCents = toCents(inv.paidAmount, true);
                  const remainingCents =
                    totalCents !== null && paidCents !== null
                      ? subtractMoney(totalCents, paidCents)
                      : null;
                  const isMaker =
                    inv.createdById !== null &&
                    inv.createdById !== undefined &&
                    currentUserId !== null &&
                    inv.createdById === currentUserId;

                  return (
                    <tr key={inv.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 align-top">
                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-slate-900">#{inv.id}</span>
                            <Badge variant={inv.invoiceKind === 'REPAIR' ? 'warning' : 'neutral'}>
                              {inv.invoiceKind === 'REPAIR' ? 'Sửa chữa' : 'Tháng'}
                            </Badge>
                          </div>
                          <span className="text-xs text-indigo-600 font-semibold">
                            Kỳ: {inv.month}
                          </span>
                          {inv.dueDate && (
                            <span className="text-xs text-slate-500">
                              Hạn: {new Date(inv.dueDate).toLocaleDateString('vi-VN')}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 align-top font-semibold text-slate-800">
                        {inv.room?.roomNumber ? `Phòng ${inv.room.roomNumber}` : `Phòng #${inv.roomId}`}
                      </td>

                      <td className="py-3 px-4 align-top text-xs text-slate-600">
                        <div className="flex flex-col gap-0.5">
                          <span>Quản lý: {formatCurrency(inv.managementFee)}</span>
                          <span>Gửi xe: {formatCurrency(inv.parkingFee)}</span>
                          <span>Nước: {formatCurrency(inv.waterFee)}</span>
                          <span>Điện: {formatCurrency(inv.electricFee ?? 0)}</span>
                          {Number(inv.repairFee ?? 0) > 0 && (
                            <span>Sửa chữa: {formatCurrency(inv.repairFee ?? 0)}</span>
                          )}
                          {Number(inv.otherFee ?? 0) > 0 && (
                            <span>Khác: {formatCurrency(inv.otherFee)}</span>
                          )}
                          {Number(inv.adjustmentTotal ?? 0) !== 0 && (
                            <span className="text-amber-700 font-semibold">
                              Điều chỉnh: {formatCurrency(inv.adjustmentTotal ?? 0)}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 align-top font-bold text-slate-900">
                        {formatCurrency(inv.totalAmount, true)}
                      </td>

                      <td className="py-3 px-4 align-top text-xs">
                        <div className="flex flex-col gap-0.5">
                          <span className="text-emerald-700 font-semibold">
                            Đã nộp: {formatCurrency(inv.paidAmount, true)}
                          </span>
                          <span className={remainingCents === 0 ? 'text-emerald-700 font-semibold' : 'text-rose-600 font-semibold'}>
                            Thiếu: {formatCents(remainingCents)}
                          </span>
                        </div>
                      </td>

                      <td className="py-3 px-4 align-top">
                        <div className="flex flex-col gap-1 items-start">
                          {renderWorkflowBadge(wf)}
                          {wf === 'ISSUED' && renderStatusBadge(inv.status)}
                        </div>
                      </td>

                      <td className="py-3 px-4 align-top">
                        <div className="flex flex-wrap gap-1.5 justify-end">
                          {wf === 'DRAFT' && canSubmit && onSubmitForApproval && (
                            <Button size="sm" variant="primary" onClick={() => onSubmitForApproval(inv)}>
                              Trình duyệt
                            </Button>
                          )}
                          {wf === 'PENDING_APPROVAL' && canApprove && onApproveInvoice && (
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={isMaker}
                              title={isMaker ? 'Maker-Checker: người lập không được tự duyệt' : 'Phê duyệt phát hành hóa đơn'}
                              onClick={() => onApproveInvoice(inv)}
                            >
                              {isMaker ? 'Chờ người khác duyệt' : 'Duyệt phát hành'}
                            </Button>
                          )}
                          {wf === 'ISSUED' && inv.status !== 'PAID' && canReconcile && (
                            <Button size="sm" variant="primary" onClick={() => onOpenPayModal(inv)}>
                              Thu tiền
                            </Button>
                          )}
                          {wf === 'ISSUED' && canAdjust && onOpenAdjustModal && (
                            <Button size="sm" variant="secondary" onClick={() => onOpenAdjustModal(inv)}>
                              Điều chỉnh
                            </Button>
                          )}
                          {(wf === 'DRAFT' || wf === 'PENDING_APPROVAL' || (wf === 'ISSUED' && Number(inv.paidAmount) === 0)) &&
                            canVoid &&
                            onVoidInvoice && (
                              <Button size="sm" variant="secondary" onClick={() => onVoidInvoice(inv)}>
                                Hủy
                              </Button>
                            )}
                          {((inv.payments && inv.payments.length > 0) ||
                            (inv.adjustments && inv.adjustments.length > 0)) && (
                            <Button size="sm" variant="ghost" onClick={() => onViewPayments(inv)}>
                              Chi tiết
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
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
