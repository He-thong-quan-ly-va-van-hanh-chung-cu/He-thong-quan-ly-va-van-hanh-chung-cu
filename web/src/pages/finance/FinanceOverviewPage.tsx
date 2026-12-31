import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import type { ApiEnvelope } from '../../utils/auth';
import { formatResidentMoney } from '../../utils/money';
import {
  ActionPromptModal,
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  FeatureHeader,
  LoadingSpinner,
  StatCard,
  StatusBadge,
  Tabs,
} from '../../components/common';

interface FinanceSummary {
  period: string | null;
  issuedInvoiceCount: number;
  unpaidInvoiceCount: number;
  draftInvoiceCount: number;
  pendingApprovalInvoiceCount: number;
  totalReceivable: string;
  totalCollected: string;
  totalOutstanding: string;
  totalPaidExpense: string;
  totalCommittedExpense: string;
  netCashflow: string;
  pendingQueues: {
    invoices: number;
    expenses: number;
    adjustments: number;
    reversals: number;
    utilityReadings: number;
  };
}

interface PendingExpenseRow {
  id: number;
  voucherNumber: string;
  period: string;
  category: string;
  description: string;
  amount: string;
  status: string;
  createdById: number;
  submittedById?: number | null;
  createdBy?: { id: number; fullName: string } | null;
}

interface PendingAdjustmentRow {
  id: number;
  invoiceId: number;
  month?: string;
  roomNumber?: string;
  adjustmentType: 'DEBIT' | 'CREDIT';
  amount: string;
  reason: string;
  status: string;
  createdById: number;
}

interface PendingReversalRow {
  id: number;
  invoiceId: number;
  paymentId: number;
  month?: string;
  roomNumber?: string;
  amount: string;
  reason: string;
  status: string;
  createdById: number;
}

type ApprovalTabKey = 'EXPENSES' | 'ADJUSTMENTS' | 'REVERSALS';

export const FinanceOverviewPage: React.FC = () => {
  const { activeUser, hasPermission } = useAuth();
  const currentUserId = activeUser?.id ?? null;
  const canViewExpenses = hasPermission('expenses.view');
  const canApproveExpense = hasPermission('expenses.approve');
  const canApproveFinance = hasPermission('finance.approve');
  const canViewInvoices = hasPermission('invoices.view_all');
  const canApproveAdj = hasPermission('invoices.adjust_approve');
  const canApproveRev = hasPermission('payment_reversals.approve');

  const [period, setPeriod] = useState('');
  const [data, setData] = useState<FinanceSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [approvalTab, setApprovalTab] = useState<ApprovalTabKey>('EXPENSES');
  const [expenses, setExpenses] = useState<PendingExpenseRow[]>([]);
  const [adjustments, setAdjustments] = useState<PendingAdjustmentRow[]>([]);
  const [reversals, setReversals] = useState<PendingReversalRow[]>([]);
  const [busy, setBusy] = useState(false);

  const [confirmTarget, setConfirmTarget] = useState<
    | { kind: 'expense'; row: PendingExpenseRow }
    | { kind: 'adjustment'; row: PendingAdjustmentRow }
    | { kind: 'reversal'; row: PendingReversalRow }
    | null
  >(null);

  const [rejectTarget, setRejectTarget] = useState<
    | { kind: 'expense'; row: PendingExpenseRow }
    | { kind: 'adjustment'; row: PendingAdjustmentRow }
    | { kind: 'reversal'; row: PendingReversalRow }
    | null
  >(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const url = period
        ? `${API_ENDPOINTS.FINANCE.SUMMARY}?period=${encodeURIComponent(period)}`
        : API_ENDPOINTS.FINANCE.SUMMARY;
      const [sumRes, expRes, invRes] = await Promise.all([
        axiosClient.get(url) as unknown as Promise<ApiEnvelope<FinanceSummary>>,
        canViewExpenses
          ? (axiosClient.get(
              period
                ? `${API_ENDPOINTS.FINANCE.EXPENSES}?period=${encodeURIComponent(period)}`
                : API_ENDPOINTS.FINANCE.EXPENSES
            ) as unknown as Promise<ApiEnvelope<PendingExpenseRow[]>>)
          : Promise.resolve(null),
        canViewInvoices
          ? (axiosClient.get(`${API_ENDPOINTS.INVOICES.LIST}?limit=100`) as unknown as Promise<ApiEnvelope<any[]>>)
          : Promise.resolve(null),
      ]);

      setData(sumRes?.data ?? null);

      const expRows = Array.isArray(expRes?.data) ? expRes.data : [];
      setExpenses(
        expRows.filter(
          (v) =>
            v.status === 'PENDING_APPROVAL' ||
            v.status === 'PENDING_ADMIN_APPROVAL' ||
            v.status === 'PENDING_BQT_APPROVAL'
        )
      );

      const invRows = Array.isArray(invRes?.data) ? invRes.data : [];
      const adjList: PendingAdjustmentRow[] = [];
      const revList: PendingReversalRow[] = [];
      for (const inv of invRows) {
        const roomNo = inv.room?.roomNumber || inv.roomNumber || '';
        if (Array.isArray(inv.adjustments)) {
          for (const adj of inv.adjustments) {
            if (adj.status === 'PENDING_APPROVAL') {
              adjList.push({
                id: adj.id,
                invoiceId: adj.invoiceId ?? inv.id,
                month: inv.month,
                roomNumber: roomNo,
                adjustmentType: adj.adjustmentType,
                amount: String(adj.amount),
                reason: adj.reason,
                status: adj.status,
                createdById: adj.createdById,
              });
            }
          }
        }
        if (Array.isArray(inv.payments)) {
          for (const p of inv.payments) {
            if (Array.isArray(p.reversals)) {
              for (const rev of p.reversals) {
                if (rev.status === 'PENDING_APPROVAL') {
                  revList.push({
                    id: rev.id,
                    invoiceId: inv.id,
                    paymentId: rev.paymentId ?? p.id,
                    month: inv.month,
                    roomNumber: roomNo,
                    amount: String(rev.amount),
                    reason: rev.reason,
                    status: rev.status,
                    createdById: rev.createdById,
                  });
                }
              }
            }
          }
        }
      }
      setAdjustments(adjList);
      setReversals(revList);
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải báo cáo tài chính.');
    } finally {
      setLoading(false);
    }
  }, [canViewExpenses, canViewInvoices, period]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleConfirmApprove = async () => {
    if (!confirmTarget || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (confirmTarget.kind === 'expense') {
        await axiosClient.post(API_ENDPOINTS.FINANCE.EXPENSE_APPROVE(confirmTarget.row.id), {});
        setNotice(`Đã phê duyệt phiếu chi ${confirmTarget.row.voucherNumber}.`);
      } else if (confirmTarget.kind === 'adjustment') {
        await axiosClient.post(
          API_ENDPOINTS.INVOICES.ADJUSTMENT_APPROVE(confirmTarget.row.invoiceId, confirmTarget.row.id),
          {}
        );
        setNotice(`Đã phê duyệt điều chỉnh hóa đơn #${confirmTarget.row.id}.`);
      } else {
        await axiosClient.post(
          API_ENDPOINTS.INVOICES.PAYMENT_REVERSAL_APPROVE(
            confirmTarget.row.invoiceId,
            confirmTarget.row.paymentId,
            confirmTarget.row.id
          ),
          {}
        );
        setNotice(`Đã phê duyệt đảo giao dịch #${confirmTarget.row.id}.`);
      }
      setConfirmTarget(null);
      await load();
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể phê duyệt chứng từ.');
      setConfirmTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReject = async (reason: string) => {
    if (!rejectTarget || busy) return;
    const cleanReason = reason.trim();
    if (cleanReason.length < 5) {
      setError('Lý do từ chối phải có ít nhất 5 ký tự.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (rejectTarget.kind === 'expense') {
        await axiosClient.post(API_ENDPOINTS.FINANCE.EXPENSE_REJECT(rejectTarget.row.id), {
          rejectionReason: cleanReason,
        });
        setNotice(`Đã từ chối phiếu chi ${rejectTarget.row.voucherNumber}.`);
      } else if (rejectTarget.kind === 'adjustment') {
        await axiosClient.post(
          API_ENDPOINTS.INVOICES.ADJUSTMENT_REJECT(rejectTarget.row.invoiceId, rejectTarget.row.id),
          { rejectionReason: cleanReason }
        );
        setNotice(`Đã từ chối điều chỉnh hóa đơn #${rejectTarget.row.id}.`);
      } else {
        await axiosClient.post(
          API_ENDPOINTS.INVOICES.PAYMENT_REVERSAL_REJECT(
            rejectTarget.row.invoiceId,
            rejectTarget.row.paymentId,
            rejectTarget.row.id
          ),
          { rejectionReason: cleanReason }
        );
        setNotice(`Đã từ chối đảo giao dịch #${rejectTarget.row.id}.`);
      }
      setRejectTarget(null);
      await load();
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể từ chối chứng từ.');
    } finally {
      setBusy(false);
    }
  };

  const showApprovalQueue = canApproveExpense || canApproveAdj || canApproveRev;

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <FeatureHeader
        accent="emerald"
        eyebrow="Kế toán & Tài chính"
        title="Tổng Quan Tài Chính Tòa Nhà"
        description="Theo dõi dòng tiền thực thu, thực chi, công nợ phải thu và phê duyệt tài chính độc lập Maker-Checker bởi Quản trị viên (ADMIN)."
        actions={
          <div className="flex items-center gap-2">
            <input
              type="month"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className="min-h-[38px] border border-slate-300 rounded-lg px-3 text-sm bg-white"
            />
            {period && (
              <Button size="sm" variant="secondary" onClick={() => setPeriod('')}>
                Toàn bộ
              </Button>
            )}
          </div>
        }
      />

      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}
      {notice && <AlertBanner type="success" message={notice} onClose={() => setNotice('')} />}

      {loading ? (
        <LoadingSpinner text="Đang tổng hợp số liệu tài chính..." />
      ) : data ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              title="Tổng phải thu (ISSUED)"
              value={formatResidentMoney(data.totalReceivable)}
              subtitle={`${data.issuedInvoiceCount} hóa đơn`}
              colorScheme="blue"
            />
            <StatCard
              title="Đã thu thực tế"
              value={formatResidentMoney(data.totalCollected)}
              subtitle="Đối soát thủ công / VietQR"
              colorScheme="emerald"
            />
            <StatCard
              title="Công nợ còn thiếu"
              value={formatResidentMoney(data.totalOutstanding)}
              subtitle={`${data.unpaidInvoiceCount} hóa đơn chưa thu đủ`}
              colorScheme="rose"
            />
            <StatCard
              title="Dòng tiền ròng (Thu - Chi)"
              value={formatResidentMoney(data.netCashflow)}
              subtitle={`Đã chi: ${formatResidentMoney(data.totalPaidExpense)}`}
              colorScheme="indigo"
            />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Hàng đợi chờ phê duyệt (Maker-Checker)</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 md:grid-cols-5 gap-3 text-sm">
              <Link to="/finance/invoices" className="p-3 rounded-lg border border-slate-200 hover:bg-slate-50">
                <div className="text-xs text-slate-500">Hóa đơn chờ duyệt</div>
                <div className="text-2xl font-bold text-amber-600">{data.pendingQueues.invoices}</div>
              </Link>
              <Link to="/finance/expenses" className="p-3 rounded-lg border border-slate-200 hover:bg-slate-50">
                <div className="text-xs text-slate-500">Phiếu chi chờ duyệt</div>
                <div className="text-2xl font-bold text-amber-600">{data.pendingQueues.expenses}</div>
              </Link>
              <Link to="/finance/invoices" className="p-3 rounded-lg border border-slate-200 hover:bg-slate-50">
                <div className="text-xs text-slate-500">Điều chỉnh HĐ</div>
                <div className="text-2xl font-bold text-amber-600">{data.pendingQueues.adjustments}</div>
              </Link>
              <Link to="/finance/invoices" className="p-3 rounded-lg border border-slate-200 hover:bg-slate-50">
                <div className="text-xs text-slate-500">Đảo giao dịch</div>
                <div className="text-2xl font-bold text-rose-600">{data.pendingQueues.reversals}</div>
              </Link>
              <Link to="/meters" className="p-3 rounded-lg border border-slate-200 hover:bg-slate-50">
                <div className="text-xs text-slate-500">Chỉ số điện/nước</div>
                <div className="text-2xl font-bold text-sky-600">{data.pendingQueues.utilityReadings}</div>
              </Link>
            </CardContent>
          </Card>

          {showApprovalQueue && (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>Phê duyệt tài chính độc lập (ADMIN / Maker-Checker)</CardTitle>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Người lập hoặc người trình duyệt chứng từ không được tự phê duyệt (không có ngoại lệ).
                    </p>
                  </div>
                  <Badge variant="violet">ADMIN Approval</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <Tabs
                  ariaLabel="Hàng đợi phê duyệt tài chính độc lập"
                  activeKey={approvalTab}
                  onChange={(k) => setApprovalTab(k as ApprovalTabKey)}
                  items={[
                    { key: 'EXPENSES', label: `Phiếu chi (${expenses.length})` },
                    ...(canViewInvoices ? [{ key: 'ADJUSTMENTS', label: `Điều chỉnh hóa đơn (${adjustments.length})` }] : []),
                    ...(canViewInvoices ? [{ key: 'REVERSALS', label: `Đảo giao dịch (${reversals.length})` }] : []),
                  ]}
                />

                {approvalTab === 'EXPENSES' && (
                  expenses.length === 0 ? (
                    <EmptyState title="Không có phiếu chi chờ duyệt" description="Tất cả phiếu chi đã được xử lý." />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                            <th className="py-2.5 px-3">Số phiếu</th>
                            <th className="py-2.5 px-3">Kỳ / Danh mục</th>
                            <th className="py-2.5 px-3">Nội dung</th>
                            <th className="py-2.5 px-3">Số tiền</th>
                            <th className="py-2.5 px-3">Trạng thái</th>
                            <th className="py-2.5 px-3 text-right">Thao tác</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {expenses.map((v) => {
                            const isMaker =
                              v.createdById === currentUserId ||
                              (v.submittedById !== null && v.submittedById !== undefined && v.submittedById === currentUserId);
                            const requiresAdminPerm =
                              v.status === 'PENDING_ADMIN_APPROVAL' || v.status === 'PENDING_BQT_APPROVAL';
                            const blockedByPerm = !canApproveExpense || (requiresAdminPerm && !canApproveFinance);
                            return (
                              <tr key={v.id}>
                                <td className="py-2.5 px-3 font-mono text-xs font-semibold">{v.voucherNumber}</td>
                                <td className="py-2.5 px-3 text-xs">{v.period} · {v.category}</td>
                                <td className="py-2.5 px-3 text-xs">{v.description}</td>
                                <td className="py-2.5 px-3 font-bold tabular-nums">{formatResidentMoney(v.amount)}</td>
                                <td className="py-2.5 px-3"><StatusBadge status={v.status} /></td>
                                <td className="py-2.5 px-3 text-right">
                                  <div className="flex justify-end gap-1.5">
                                    <Button
                                      size="sm"
                                      variant="primary"
                                      disabled={isMaker || blockedByPerm || busy}
                                      onClick={() => setConfirmTarget({ kind: 'expense', row: v })}
                                    >
                                      Phê duyệt
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="danger"
                                      disabled={isMaker || blockedByPerm || busy}
                                      onClick={() => setRejectTarget({ kind: 'expense', row: v })}
                                    >
                                      Từ chối
                                    </Button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )
                )}

                {approvalTab === 'ADJUSTMENTS' && canViewInvoices && (
                  adjustments.length === 0 ? (
                    <EmptyState title="Không có điều chỉnh hóa đơn chờ duyệt" description="Hàng đợi điều chỉnh đang trống." />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                            <th className="py-2.5 px-3">Mã ĐC / Căn hộ</th>
                            <th className="py-2.5 px-3">Loại</th>
                            <th className="py-2.5 px-3">Số tiền</th>
                            <th className="py-2.5 px-3">Lý do</th>
                            <th className="py-2.5 px-3 text-right">Thao tác</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {adjustments.map((adj) => {
                            const isMaker = adj.createdById === currentUserId;
                            return (
                              <tr key={adj.id}>
                                <td className="py-2.5 px-3 text-xs font-mono">#{adj.id} · {adj.roomNumber || `HĐ #${adj.invoiceId}`}</td>
                                <td className="py-2.5 px-3">
                                  <Badge variant={adj.adjustmentType === 'DEBIT' ? 'warning' : 'info'}>
                                    {adj.adjustmentType}
                                  </Badge>
                                </td>
                                <td className="py-2.5 px-3 font-bold tabular-nums">{formatResidentMoney(adj.amount)}</td>
                                <td className="py-2.5 px-3 text-xs">{adj.reason}</td>
                                <td className="py-2.5 px-3 text-right">
                                  <div className="flex justify-end gap-1.5">
                                    <Button
                                      size="sm"
                                      variant="primary"
                                      disabled={!canApproveAdj || isMaker || busy}
                                      onClick={() => setConfirmTarget({ kind: 'adjustment', row: adj })}
                                    >
                                      Phê duyệt
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="danger"
                                      disabled={!canApproveAdj || isMaker || busy}
                                      onClick={() => setRejectTarget({ kind: 'adjustment', row: adj })}
                                    >
                                      Từ chối
                                    </Button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )
                )}

                {approvalTab === 'REVERSALS' && canViewInvoices && (
                  reversals.length === 0 ? (
                    <EmptyState title="Không có yêu cầu đảo giao dịch chờ duyệt" description="Hàng đợi đảo thanh toán đang trống." />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                            <th className="py-2.5 px-3">Mã Đảo / Căn hộ</th>
                            <th className="py-2.5 px-3">Giao dịch gốc</th>
                            <th className="py-2.5 px-3">Số tiền</th>
                            <th className="py-2.5 px-3">Lý do</th>
                            <th className="py-2.5 px-3 text-right">Thao tác</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {reversals.map((rev) => {
                            const isMaker = rev.createdById === currentUserId;
                            return (
                              <tr key={rev.id}>
                                <td className="py-2.5 px-3 text-xs font-mono">#{rev.id} · {rev.roomNumber || `HĐ #${rev.invoiceId}`}</td>
                                <td className="py-2.5 px-3 text-xs font-mono">Payment #{rev.paymentId}</td>
                                <td className="py-2.5 px-3 font-bold tabular-nums">{formatResidentMoney(rev.amount)}</td>
                                <td className="py-2.5 px-3 text-xs">{rev.reason}</td>
                                <td className="py-2.5 px-3 text-right">
                                  <div className="flex justify-end gap-1.5">
                                    <Button
                                      size="sm"
                                      variant="primary"
                                      disabled={!canApproveRev || isMaker || busy}
                                      onClick={() => setConfirmTarget({ kind: 'reversal', row: rev })}
                                    >
                                      Phê duyệt
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="danger"
                                      disabled={!canApproveRev || isMaker || busy}
                                      onClick={() => setRejectTarget({ kind: 'reversal', row: rev })}
                                    >
                                      Từ chối
                                    </Button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )
                )}
              </CardContent>
            </Card>
          )}

          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 text-sm">
            {[
              { label: 'Biểu phí', to: '/finance/tariffs' },
              { label: 'Hóa đơn', to: '/finance/invoices' },
              { label: 'Công nợ', to: '/finance/debt' },
              { label: 'Phiếu chi', to: '/finance/expenses' },
              { label: 'Ngân sách', to: '/finance/budgets' },
              { label: 'Kỳ kế toán', to: '/finance/periods' },
            ].map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="p-3 bg-white border border-slate-200 rounded-xl text-center font-semibold text-slate-700 hover:border-emerald-400 hover:text-emerald-700"
              >
                {item.label}
              </Link>
            ))}
          </div>
        </>
      ) : null}

      <ConfirmDialog
        isOpen={Boolean(confirmTarget)}
        title="Xác nhận phê duyệt chứng từ"
        message={
          confirmTarget?.kind === 'expense'
            ? `Phê duyệt phiếu chi ${confirmTarget.row.voucherNumber} trị giá ${formatResidentMoney(confirmTarget.row.amount)}?`
            : confirmTarget?.kind === 'adjustment'
              ? `Phê duyệt điều chỉnh hóa đơn #${confirmTarget.row.id} (${confirmTarget.row.adjustmentType}) trị giá ${formatResidentMoney(confirmTarget.row.amount)}?`
              : confirmTarget
                ? `Phê duyệt đảo giao dịch #${confirmTarget.row.id} trị giá ${formatResidentMoney(confirmTarget.row.amount)}?`
                : ''
        }
        confirmLabel="Xác nhận phê duyệt"
        onConfirm={() => void handleConfirmApprove()}
        onClose={() => !busy && setConfirmTarget(null)}
        isLoading={busy}
      />

      <ActionPromptModal
        isOpen={Boolean(rejectTarget)}
        onClose={() => !busy && setRejectTarget(null)}
        title={
          rejectTarget?.kind === 'expense'
            ? `Từ chối phiếu chi ${rejectTarget.row.voucherNumber}`
            : rejectTarget?.kind === 'adjustment'
              ? `Từ chối điều chỉnh hóa đơn #${rejectTarget.row.id}`
              : rejectTarget
                ? `Từ chối đảo giao dịch #${rejectTarget.row.id}`
                : ''
        }
        description="Vui lòng nhập lý do từ chối (tối thiểu 5 ký tự) để lưu vào Audit Log."
        fieldLabel="Lý do từ chối *"
        fieldPlaceholder="Nhập lý do từ chối..."
        confirmLabel="Xác nhận từ chối"
        confirmVariant="danger"
        minLength={5}
        isLoading={busy}
        onConfirm={async ({ primary }) => {
          await handleConfirmReject(primary);
        }}
      />
    </div>
  );
};
