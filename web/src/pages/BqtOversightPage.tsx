import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axiosClient from '../api/axiosClient';
import { API_ENDPOINTS } from '../api/endpoints';
import { useAuth } from '../contexts/AuthContext';
import { ApiEnvelope, getStoredUser } from '../utils/auth';
import { formatResidentMoney } from '../utils/residentPortal';
import {
  ActionPromptModal,
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ChartContainer,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FormField,
  HorizontalBarChart,
  LoadingSpinner,
  MetricCard,
  Modal,
  PageHeader,
  StatusBadge,
  Tabs,
} from '../components/common';

export interface BqtOversightPageProps {
  embedded?: boolean;
}

type ExpenseQueueTab = 'PENDING_BQT_APPROVAL' | 'ALL_PENDING' | 'HISTORY';
type DecisionQueueTab = 'PENDING' | 'HISTORY';
type ApprovalSectionKey = 'EXPENSES' | 'ADJUSTMENTS' | 'REVERSALS';

interface BqtAdjustmentRow {
  id: number;
  invoiceId: number;
  invoiceMonth: string;
  roomNumber: string;
  originalTotal: string | number;
  adjustmentType: 'DEBIT' | 'CREDIT';
  amount: string | number;
  reason: string;
  status: string;
  createdById: number;
  createdByName?: string;
  approvedByName?: string;
  rejectionReason?: string | null;
  createdAt: string;
  decidedAt?: string | null;
}

interface BqtReversalRow {
  id: number;
  invoiceId: number;
  invoiceMonth: string;
  roomNumber: string;
  paymentId: number;
  paymentAmount: string | number;
  amount: string | number;
  reason: string;
  status: string;
  requestedById: number;
  requestedByName?: string;
  approvedByName?: string;
  rejectionReason?: string | null;
  createdAt: string;
  decidedAt?: string | null;
}

export const BqtOversightPage: React.FC<BqtOversightPageProps> = ({ embedded = false }) => {
  const { hasPermission } = useAuth();
  const currentUserId = getStoredUser()?.id ?? null;
  const canApprove = hasPermission('expenses.approve') && hasPermission('finance.approve');
  const canViewInvoices = hasPermission('invoices.view_all');
  const canApproveAdjustments = hasPermission('invoices.adjust_approve');
  const canApproveReversals = hasPermission('payment_reversals.approve');
  const canViewBudgets = hasPermission('budgets.view');

  const [dashboard, setDashboard] = useState<any>(null);
  const [queueTab, setQueueTab] = useState<ExpenseQueueTab>('PENDING_BQT_APPROVAL');
  const [queue, setQueue] = useState<any[]>([]);
  const [serverThreshold, setServerThreshold] = useState<string | null>(null);
  const [auditItems, setAuditItems] = useState<any[]>([]);
  const [auditSeverity, setAuditSeverity] = useState('');
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotalPages, setAuditTotalPages] = useState(1);
  const [auditTotal, setAuditTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [approveTarget, setApproveTarget] = useState<any | null>(null);
  const [allowOverBudget, setAllowOverBudget] = useState(false);
  const [overBudgetReason, setOverBudgetReason] = useState('');
  const [allowUnbudgeted, setAllowUnbudgeted] = useState(false);
  const [unbudgetedReason, setUnbudgetedReason] = useState('');
  const [rejectTarget, setRejectTarget] = useState<any | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Budget monitoring summary
  const [budgets, setBudgets] = useState<any[]>([]);

  // InvoiceAdjustment & PaymentReversal oversight
  const [approvalSection, setApprovalSection] = useState<ApprovalSectionKey>('EXPENSES');
  const [adjTab, setAdjTab] = useState<DecisionQueueTab>('PENDING');
  const [adjustments, setAdjustments] = useState<BqtAdjustmentRow[]>([]);
  const [revTab, setRevTab] = useState<DecisionQueueTab>('PENDING');
  const [reversals, setReversals] = useState<BqtReversalRow[]>([]);
  const [adjApproveTarget, setAdjApproveTarget] = useState<BqtAdjustmentRow | null>(null);
  const [adjRejectTarget, setAdjRejectTarget] = useState<BqtAdjustmentRow | null>(null);
  const [revApproveTarget, setRevApproveTarget] = useState<BqtReversalRow | null>(null);
  const [revRejectTarget, setRevRejectTarget] = useState<BqtReversalRow | null>(null);
  const [decisionBusy, setDecisionBusy] = useState(false);

  const loadBudgetsSummary = useCallback(async () => {
    if (!canViewBudgets) return;
    try {
      const res = (await axiosClient.get(`${API_ENDPOINTS.FINANCE.BUDGETS}?limit=20`)) as unknown as ApiEnvelope<any>;
      const list = Array.isArray(res?.data) ? res.data : Array.isArray(res?.data?.items) ? res.data.items : [];
      setBudgets(list);
    } catch {
      setBudgets([]);
    }
  }, [canViewBudgets]);

  const loadInvoiceOversight = useCallback(async () => {
    if (!canViewInvoices) return;
    try {
      const res = (await axiosClient.get(`${API_ENDPOINTS.INVOICES.LIST}?workflowStatus=ISSUED&limit=100`)) as unknown as ApiEnvelope<any[]>;
      const invList = Array.isArray(res?.data) ? res.data : [];
      const nextAdj: BqtAdjustmentRow[] = [];
      const nextRev: BqtReversalRow[] = [];

      for (const inv of invList) {
        const roomLabel = inv.room?.roomNumber || (inv.roomId ? `#${inv.roomId}` : '—');
        if (Array.isArray(inv.adjustments)) {
          for (const adj of inv.adjustments) {
            nextAdj.push({
              id: adj.id,
              invoiceId: inv.id,
              invoiceMonth: inv.month,
              roomNumber: roomLabel,
              originalTotal: inv.totalAmount,
              adjustmentType: adj.adjustmentType,
              amount: adj.amount,
              reason: adj.reason,
              status: adj.status,
              createdById: adj.createdById,
              createdByName: adj.createdBy?.fullName,
              approvedByName: adj.approvedBy?.fullName,
              rejectionReason: adj.rejectionReason ?? null,
              createdAt: adj.createdAt,
              decidedAt: adj.approvedAt || adj.postedAt || adj.updatedAt || null,
            });
          }
        }
        if (Array.isArray(inv.payments)) {
          for (const p of inv.payments) {
            if (Array.isArray(p.reversals)) {
              for (const rev of p.reversals) {
                nextRev.push({
                  id: rev.id,
                  invoiceId: inv.id,
                  invoiceMonth: inv.month,
                  roomNumber: roomLabel,
                  paymentId: p.id,
                  paymentAmount: p.amount,
                  amount: rev.amount ?? p.amount,
                  reason: rev.reason,
                  status: rev.status,
                  requestedById: rev.requestedById ?? rev.createdById,
                  requestedByName: rev.requestedBy?.fullName ?? rev.createdBy?.fullName,
                  approvedByName: rev.approvedBy?.fullName,
                  rejectionReason: rev.rejectionReason ?? null,
                  createdAt: rev.createdAt,
                  decidedAt: rev.approvedAt || rev.postedAt || rev.updatedAt || null,
                });
              }
            }
          }
        }
      }

      setAdjustments(nextAdj.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
      setReversals(nextRev.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
    } catch {
      setAdjustments([]);
      setReversals([]);
    }
  }, [canViewInvoices]);

  const loadQueue = useCallback(async (tab: ExpenseQueueTab) => {
    const qRes = (await axiosClient.get(
      `${API_ENDPOINTS.BQT.APPROVALS_EXPENSES}?status=${encodeURIComponent(tab)}`
    )) as unknown as ApiEnvelope<any>;
    setQueue(Array.isArray(qRes?.data?.items) ? qRes.data.items : []);
    setServerThreshold(qRes?.data?.serverThresholdAmount ?? null);
  }, []);

  const loadAuditSummary = useCallback(async (page: number, severity: string) => {
    const params: Record<string, string | number> = { page, limit: 10 };
    if (severity) params.severity = severity;
    const res = (await axiosClient.get(API_ENDPOINTS.BQT.AUDIT_SUMMARY, {
      params,
    })) as unknown as ApiEnvelope<any>;
    setAuditItems(Array.isArray(res?.data?.items) ? res.data.items : []);
    setAuditTotal(res?.data?.pagination?.total ?? 0);
    setAuditTotalPages(Math.max(1, res?.data?.pagination?.totalPages ?? 1));
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [dashRes] = await Promise.all([
        axiosClient.get(API_ENDPOINTS.BQT.DASHBOARD) as unknown as Promise<ApiEnvelope<any>>,
        loadQueue(queueTab),
        loadAuditSummary(auditPage, auditSeverity),
        loadBudgetsSummary(),
        loadInvoiceOversight(),
      ]);
      setDashboard(dashRes?.data ?? null);
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải bảng giám sát Ban Quản Trị.');
    } finally {
      setLoading(false);
    }
  }, [auditPage, auditSeverity, loadAuditSummary, loadBudgetsSummary, loadInvoiceOversight, loadQueue, queueTab]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleConfirmApprove = async () => {
    if (!approveTarget || !canApprove || busyId !== null) return;
    if (allowOverBudget && overBudgetReason.trim().length < 5) {
      setActionMsg({ type: 'error', text: 'Vui lòng nhập lý do duyệt vượt ngân sách tối thiểu 5 ký tự.' });
      return;
    }
    if (allowUnbudgeted && unbudgetedReason.trim().length < 5) {
      setActionMsg({ type: 'error', text: 'Vui lòng nhập lý do duyệt khoản ngoài ngân sách tối thiểu 5 ký tự.' });
      return;
    }
    setBusyId(approveTarget.id);
    setActionMsg(null);
    try {
      await axiosClient.post(API_ENDPOINTS.BQT.APPROVE_EXPENSE(approveTarget.id), {
        ...(allowOverBudget ? { allowOverBudget: true, overBudgetReason: overBudgetReason.trim() } : {}),
        ...(allowUnbudgeted ? { allowUnbudgeted: true, unbudgetedReason: unbudgetedReason.trim() } : {}),
      });
      setActionMsg({ type: 'success', text: `Đã phê duyệt phiếu chi ${approveTarget.voucherNumber} thành công.` });
      setApproveTarget(null);
      setAllowOverBudget(false);
      setOverBudgetReason('');
      setAllowUnbudgeted(false);
      setUnbudgetedReason('');
      await loadAll();
    } catch (err: unknown) {
      setActionMsg({
        type: 'error',
        text: (err as { message?: string })?.message || 'Không thể phê duyệt phiếu chi (kiểm tra Maker-Checker hoặc trạng thái).',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async () => {
    if (!rejectTarget || busyId !== null) return;
    if (rejectReason.trim().length < 3) {
      setActionMsg({ type: 'error', text: 'Vui lòng nhập lý do từ chối tối thiểu 3 ký tự.' });
      return;
    }
    setBusyId(rejectTarget.id);
    setActionMsg(null);
    try {
      await axiosClient.post(API_ENDPOINTS.BQT.REJECT_EXPENSE(rejectTarget.id), {
        rejectionReason: rejectReason.trim(),
      });
      setActionMsg({ type: 'success', text: `Đã từ chối phiếu chi ${rejectTarget.voucherNumber}.` });
      setRejectTarget(null);
      setRejectReason('');
      await loadAll();
    } catch (err: unknown) {
      setActionMsg({ type: 'error', text: (err as { message?: string })?.message || 'Không thể từ chối phiếu chi.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveAdjustment = async () => {
    if (!adjApproveTarget || decisionBusy) return;
    setDecisionBusy(true);
    setActionMsg(null);
    try {
      await axiosClient.post(
        API_ENDPOINTS.INVOICES.ADJUSTMENT_APPROVE(adjApproveTarget.invoiceId, adjApproveTarget.id),
        {}
      );
      setActionMsg({
        type: 'success',
        text: `Đã phê duyệt điều chỉnh hóa đơn #${adjApproveTarget.id} (Phòng ${adjApproveTarget.roomNumber}).`,
      });
      setAdjApproveTarget(null);
      await loadAll();
    } catch (err: unknown) {
      setActionMsg({
        type: 'error',
        text: (err as { message?: string })?.message || 'Không thể phê duyệt phiếu điều chỉnh hóa đơn.',
      });
    } finally {
      setDecisionBusy(false);
    }
  };

  const handleRejectAdjustment = async (reason: string) => {
    if (!adjRejectTarget || decisionBusy) return;
    setDecisionBusy(true);
    setActionMsg(null);
    try {
      await axiosClient.post(
        API_ENDPOINTS.INVOICES.ADJUSTMENT_REJECT(adjRejectTarget.invoiceId, adjRejectTarget.id),
        { reason }
      );
      setActionMsg({
        type: 'success',
        text: `Đã từ chối điều chỉnh hóa đơn #${adjRejectTarget.id}.`,
      });
      setAdjRejectTarget(null);
      await loadAll();
    } catch (err: unknown) {
      setActionMsg({
        type: 'error',
        text: (err as { message?: string })?.message || 'Không thể từ chối phiếu điều chỉnh hóa đơn.',
      });
    } finally {
      setDecisionBusy(false);
    }
  };

  const handleApproveReversal = async () => {
    if (!revApproveTarget || decisionBusy) return;
    setDecisionBusy(true);
    setActionMsg(null);
    try {
      await axiosClient.post(
        API_ENDPOINTS.INVOICES.PAYMENT_REVERSAL_APPROVE(
          revApproveTarget.invoiceId,
          revApproveTarget.paymentId,
          revApproveTarget.id
        ),
        {}
      );
      setActionMsg({
        type: 'success',
        text: `Đã phê duyệt đảo giao dịch #${revApproveTarget.id} (Phòng ${revApproveTarget.roomNumber}).`,
      });
      setRevApproveTarget(null);
      await loadAll();
    } catch (err: unknown) {
      setActionMsg({
        type: 'error',
        text: (err as { message?: string })?.message || 'Không thể phê duyệt đảo giao dịch.',
      });
    } finally {
      setDecisionBusy(false);
    }
  };

  const handleRejectReversal = async (reason: string) => {
    if (!revRejectTarget || decisionBusy) return;
    setDecisionBusy(true);
    setActionMsg(null);
    try {
      await axiosClient.post(
        API_ENDPOINTS.INVOICES.PAYMENT_REVERSAL_REJECT(
          revRejectTarget.invoiceId,
          revRejectTarget.paymentId,
          revRejectTarget.id
        ),
        { reason }
      );
      setActionMsg({
        type: 'success',
        text: `Đã từ chối đảo giao dịch #${revRejectTarget.id}.`,
      });
      setRevRejectTarget(null);
      await loadAll();
    } catch (err: unknown) {
      setActionMsg({
        type: 'error',
        text: (err as { message?: string })?.message || 'Không thể từ chối đảo giao dịch.',
      });
    } finally {
      setDecisionBusy(false);
    }
  };

  const pendingAdjustments = adjustments.filter((a) => a.status === 'PENDING_APPROVAL');
  const historyAdjustments = adjustments.filter((a) => a.status !== 'PENDING_APPROVAL');
  const visibleAdjustments = adjTab === 'PENDING' ? pendingAdjustments : historyAdjustments;

  const pendingReversals = reversals.filter((r) => r.status === 'PENDING_APPROVAL');
  const historyReversals = reversals.filter((r) => r.status !== 'PENDING_APPROVAL');
  const visibleReversals = revTab === 'PENDING' ? pendingReversals : historyReversals;

  return (
    <div className="w-full max-w-7xl mx-auto space-y-5">
      <PageHeader
        accent="violet"
        eyebrow="Ban Quản Trị · Giám sát độc lập"
        title="Bảng Giám Sát & Phê Duyệt BQT"
        description="Giám sát tài chính, vận hành, an ninh, tài sản, kiểm toán tóm tắt và phê duyệt khoản chi vượt ngưỡng (tuân thủ nghiêm Maker-Checker)."
        breadcrumbs={embedded ? undefined : [{ label: 'Tổng quan', to: '/dashboard' }, { label: 'Giám sát BQT' }]}
        actions={
          <div className="flex flex-wrap gap-2">
            {canViewBudgets && (
              <Link
                to="/finance/budgets"
                className="inline-flex items-center justify-center min-h-[44px] sm:min-h-[40px] px-4 rounded-xl bg-white border border-violet-300 hover:bg-violet-50 text-violet-700 text-sm font-semibold transition"
              >
                Ngân sách
              </Link>
            )}
            <Link
              to="/reports"
              className="inline-flex items-center justify-center min-h-[44px] sm:min-h-[40px] px-4 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-sm font-semibold shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2"
            >
              Mở Trung tâm báo cáo
            </Link>
            <Button variant="secondary" size="sm" onClick={() => void loadAll()}>
              Làm mới
            </Button>
          </div>
        }
      />

      {actionMsg && (
        <AlertBanner type={actionMsg.type} message={actionMsg.text} onClose={() => setActionMsg(null)} />
      )}
      {error && <ErrorState message={error} onRetry={() => void loadAll()} />}
      {loading && <LoadingSpinner text="Đang tải dữ liệu giám sát Ban Quản Trị..." />}

      {!loading && !error && dashboard && (
        <>
          {/* 5 Oversight Panels KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
            <MetricCard
              label="Thực thu ròng"
              value={formatResidentMoney(dashboard.financial?.summary?.netCashCollected || 0)}
              subtitle={`Tỷ lệ thu: ${dashboard.financial?.summary?.collectionRatePercent || '0.00'}%`}
              accent="emerald"
            />
            <MetricCard
              label="Chờ BQT duyệt chi"
              value={dashboard.financial?.pendingBqtExpenseCount ?? 0}
              subtitle={serverThreshold ? `Ngưỡng > ${formatResidentMoney(serverThreshold)}` : 'Theo BuildingConfig'}
              accent="violet"
            />
            <MetricCard
              label="SLA Ticket đạt chuẩn"
              value={dashboard.operations?.tickets?.slaCompliancePercent ? `${dashboard.operations.tickets.slaCompliancePercent}%` : 'N/A'}
              subtitle={`Quá hạn PM: ${dashboard.assets?.summary?.pmOverdueRuns ?? 0}`}
              accent="blue"
            />
            <MetricCard
              label="Cảnh báo khẩn cấp"
              value={dashboard.security?.summary?.emergencyTotal ?? 0}
              subtitle={`Lượt khách: ${dashboard.security?.summary?.visitorCount ?? 0}`}
              accent="rose"
            />
            <MetricCard
              label="Audit (30 ngày)"
              value={dashboard.audit?.totalCount ?? 0}
              subtitle={`Critical: ${dashboard.audit?.criticalCount ?? 0} · Duyệt TC: ${dashboard.audit?.financialApprovalsCount ?? 0}`}
              accent="slate"
            />
          </div>

          {/* Unified Approval Hub (reduces excessive vertical height while keeping every queue 1 click away) */}
          <Card>
            <CardHeader className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Trung tâm phê duyệt BQT</CardTitle>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Phiếu chi vượt ngưỡng, điều chỉnh hóa đơn (DEBIT/CREDIT) và đảo giao dịch thanh toán — bắt buộc Maker-Checker &amp; lý do
                  </p>
                </div>
                {serverThreshold && (
                  <Badge variant="violet">Ngưỡng máy chủ: &gt; {formatResidentMoney(serverThreshold)}</Badge>
                )}
              </div>
              <Tabs<ApprovalSectionKey>
                accent="violet"
                ariaLabel="Nhóm phê duyệt BQT"
                activeKey={approvalSection}
                onChange={(k) => setApprovalSection(k)}
                items={[
                  { key: 'EXPENSES', label: `Phiếu chi (${dashboard.financial?.pendingBqtExpenseCount ?? 0})` },
                  ...(canViewInvoices
                    ? [{ key: 'ADJUSTMENTS' as ApprovalSectionKey, label: `Điều chỉnh hóa đơn (${pendingAdjustments.length})` }]
                    : []),
                  ...(canViewInvoices && (reversals.length > 0 || canApproveReversals)
                    ? [{ key: 'REVERSALS' as ApprovalSectionKey, label: `Đảo giao dịch (${pendingReversals.length})` }]
                    : []),
                ]}
              />
            </CardHeader>
            <CardContent className="space-y-3">
              {approvalSection === 'EXPENSES' && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                    <Tabs<ExpenseQueueTab>
                      accent="violet"
                      ariaLabel="Hàng đợi phiếu chi BQT"
                      activeKey={queueTab}
                      onChange={(k) => setQueueTab(k)}
                      items={[
                        { key: 'PENDING_BQT_APPROVAL', label: 'Chờ BQT duyệt' },
                        { key: 'ALL_PENDING', label: 'Tất cả chờ duyệt' },
                        { key: 'HISTORY', label: 'Lịch sử' },
                      ]}
                    />
                  </div>
                  {queue.length === 0 ? (
                    <EmptyState
                      title="Không có phiếu chi trong mục này"
                      description="Các phiếu chi phù hợp với bộ lọc trạng thái sẽ tự động xuất hiện tại đây."
                    />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                            <th className="py-2.5 px-3">Số phiếu</th>
                            <th className="py-2.5 px-3">Nội dung</th>
                            <th className="py-2.5 px-3">Người lập</th>
                            <th className="py-2.5 px-3 text-right">Số tiền</th>
                            <th className="py-2.5 px-3">Trạng thái</th>
                            <th className="py-2.5 px-3 text-right">Quyết định</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {queue.map((item) => {
                            const isSelf = item.createdById === currentUserId;
                            const isPendingStatus =
                              item.status === 'PENDING_BQT_APPROVAL' || item.status === 'PENDING_APPROVAL';
                            return (
                              <tr key={item.id}>
                                <td className="py-2.5 px-3 font-mono text-xs font-semibold">{item.voucherNumber}</td>
                                <td className="py-2.5 px-3 text-xs">
                                  <div className="font-medium text-slate-900">{item.description}</div>
                                  <div className="text-slate-500">{item.period} · {item.category}</div>
                                </td>
                                <td className="py-2.5 px-3 text-xs">{item.createdBy?.fullName || `#${item.createdById}`}</td>
                                <td className="py-2.5 px-3 text-right font-bold text-slate-900">{formatResidentMoney(item.amount)}</td>
                                <td className="py-2.5 px-3"><StatusBadge status={item.status} /></td>
                                <td className="py-2.5 px-3 text-right">
                                  {isPendingStatus ? (
                                    <div className="flex flex-wrap gap-1.5 justify-end">
                                      <Button
                                        size="sm"
                                        variant="violet"
                                        disabled={!canApprove || isSelf || busyId !== null}
                                        isLoading={busyId === item.id}
                                        onClick={() => {
                                          setApproveTarget(item);
                                          setAllowOverBudget(false);
                                          setOverBudgetReason('');
                                          setAllowUnbudgeted(false);
                                          setUnbudgetedReason('');
                                        }}
                                      >
                                        {isSelf ? 'Không tự duyệt' : 'Phê duyệt'}
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="secondary"
                                        disabled={!canApprove || isSelf || busyId !== null}
                                        onClick={() => { setRejectTarget(item); setRejectReason(''); }}
                                      >
                                        Từ chối
                                      </Button>
                                    </div>
                                  ) : (
                                    <span className="text-xs text-slate-400">Đã xử lý</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}

              {approvalSection === 'ADJUSTMENTS' && canViewInvoices && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                    <Tabs<DecisionQueueTab>
                      accent="violet"
                      ariaLabel="Hàng đợi điều chỉnh hóa đơn BQT"
                      activeKey={adjTab}
                      onChange={(k) => setAdjTab(k)}
                      items={[
                        { key: 'PENDING', label: `Chờ duyệt (${pendingAdjustments.length})` },
                        { key: 'HISTORY', label: `Lịch sử quyết định (${historyAdjustments.length})` },
                      ]}
                    />
                  </div>
                  {visibleAdjustments.length === 0 ? (
                    <EmptyState
                      title={adjTab === 'PENDING' ? 'Không có đề xuất điều chỉnh nào chờ duyệt' : 'Chưa có lịch sử điều chỉnh hóa đơn'}
                      description="Mọi đề xuất điều chỉnh DEBIT/CREDIT trên hóa đơn đã phát hành sẽ hiển thị tại đây."
                    />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                            <th className="py-2.5 px-3">Hóa đơn</th>
                            <th className="py-2.5 px-3">Loại</th>
                            <th className="py-2.5 px-3 text-right">HĐ gốc</th>
                            <th className="py-2.5 px-3 text-right">Điều chỉnh</th>
                            <th className="py-2.5 px-3">Lý do &amp; Người lập</th>
                            <th className="py-2.5 px-3">Trạng thái</th>
                            <th className="py-2.5 px-3 text-right">Quyết định</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {visibleAdjustments.map((adj) => {
                            const isSelf = adj.createdById === currentUserId;
                            const isPending = adj.status === 'PENDING_APPROVAL';
                            return (
                              <tr key={`${adj.invoiceId}-${adj.id}`} className="hover:bg-slate-50/70">
                                <td className="py-2.5 px-3 text-xs">
                                  <div className="font-mono font-semibold text-slate-900">HĐ #{adj.invoiceId} · P.{adj.roomNumber}</div>
                                  <div className="text-slate-500">Kỳ {adj.invoiceMonth}</div>
                                </td>
                                <td className="py-2.5 px-3">
                                  <Badge variant={adj.adjustmentType === 'CREDIT' ? 'sky' : 'warning'}>
                                    {adj.adjustmentType === 'CREDIT' ? 'Giảm (CREDIT)' : 'Tăng (DEBIT)'}
                                  </Badge>
                                </td>
                                <td className="py-2.5 px-3 text-right text-xs tabular-nums text-slate-600">
                                  {formatResidentMoney(adj.originalTotal)}
                                </td>
                                <td className="py-2.5 px-3 text-right text-xs tabular-nums font-bold text-slate-900">
                                  {adj.adjustmentType === 'CREDIT' ? '-' : '+'}
                                  {formatResidentMoney(adj.amount)}
                                </td>
                                <td className="py-2.5 px-3 text-xs max-w-[260px]">
                                  <div className="font-medium text-slate-800 break-words">{adj.reason}</div>
                                  <div className="text-slate-500 mt-0.5">
                                    Lập: {adj.createdByName || `#${adj.createdById}`} · {new Date(adj.createdAt).toLocaleString('vi-VN')}
                                  </div>
                                  {adj.rejectionReason && (
                                    <div className="text-rose-600 mt-0.5">Lý do từ chối: {adj.rejectionReason}</div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3">
                                  <StatusBadge status={adj.status} />
                                  {!isPending && adj.approvedByName && (
                                    <div className="text-[11px] text-slate-500 mt-0.5">
                                      {adj.approvedByName}
                                      {adj.decidedAt ? ` · ${new Date(adj.decidedAt).toLocaleDateString('vi-VN')}` : ''}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-right">
                                  {isPending ? (
                                    <div className="flex flex-wrap gap-1.5 justify-end">
                                      <Button
                                        size="sm"
                                        variant="violet"
                                        disabled={!canApproveAdjustments || isSelf || decisionBusy}
                                        onClick={() => setAdjApproveTarget(adj)}
                                      >
                                        {isSelf ? 'Không tự duyệt' : 'Phê duyệt'}
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="secondary"
                                        disabled={!canApproveAdjustments || isSelf || decisionBusy}
                                        onClick={() => setAdjRejectTarget(adj)}
                                      >
                                        Từ chối
                                      </Button>
                                    </div>
                                  ) : (
                                    <span className="text-xs text-slate-400">Đã quyết định</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}

              {approvalSection === 'REVERSALS' && canViewInvoices && (reversals.length > 0 || canApproveReversals) && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                    <Tabs<DecisionQueueTab>
                      accent="violet"
                      ariaLabel="Hàng đợi đảo giao dịch BQT"
                      activeKey={revTab}
                      onChange={(k) => setRevTab(k)}
                      items={[
                        { key: 'PENDING', label: `Chờ duyệt (${pendingReversals.length})` },
                        { key: 'HISTORY', label: `Lịch sử quyết định (${historyReversals.length})` },
                      ]}
                    />
                  </div>
                  {visibleReversals.length === 0 ? (
                    <EmptyState
                      title="Không có yêu cầu đảo giao dịch nào"
                      description="Mọi yêu cầu đảo giao dịch thanh toán sẽ hiển thị tại đây để BQT kiểm soát."
                    />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                            <th className="py-2.5 px-3">Giao dịch / HĐ</th>
                            <th className="py-2.5 px-3 text-right">Số tiền đảo</th>
                            <th className="py-2.5 px-3">Lý do &amp; Người đề xuất</th>
                            <th className="py-2.5 px-3">Trạng thái</th>
                            <th className="py-2.5 px-3 text-right">Quyết định</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {visibleReversals.map((rev) => {
                            const isSelf = rev.requestedById === currentUserId;
                            const isPending = rev.status === 'PENDING_APPROVAL';
                            return (
                              <tr key={`${rev.paymentId}-${rev.id}`} className="hover:bg-slate-50/70">
                                <td className="py-2.5 px-3 text-xs">
                                  <div className="font-mono font-semibold text-slate-900">
                                    GD #{rev.paymentId} · HĐ #{rev.invoiceId}
                                  </div>
                                  <div className="text-slate-500">P.{rev.roomNumber} · Kỳ {rev.invoiceMonth}</div>
                                </td>
                                <td className="py-2.5 px-3 text-right text-xs tabular-nums font-bold text-rose-700">
                                  {formatResidentMoney(rev.amount)}
                                </td>
                                <td className="py-2.5 px-3 text-xs max-w-[260px]">
                                  <div className="font-medium text-slate-800 break-words">{rev.reason}</div>
                                  <div className="text-slate-500 mt-0.5">
                                    Đề xuất: {rev.requestedByName || `#${rev.requestedById}`}
                                  </div>
                                  {rev.rejectionReason && (
                                    <div className="text-rose-600 mt-0.5">Lý do từ chối: {rev.rejectionReason}</div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3"><StatusBadge status={rev.status} /></td>
                                <td className="py-2.5 px-3 text-right">
                                  {isPending ? (
                                    <div className="flex flex-wrap gap-1.5 justify-end">
                                      <Button
                                        size="sm"
                                        variant="violet"
                                        disabled={!canApproveReversals || isSelf || decisionBusy}
                                        onClick={() => setRevApproveTarget(rev)}
                                      >
                                        {isSelf ? 'Không tự duyệt' : 'Phê duyệt'}
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="secondary"
                                        disabled={!canApproveReversals || isSelf || decisionBusy}
                                        onClick={() => setRevRejectTarget(rev)}
                                      >
                                        Từ chối
                                      </Button>
                                    </div>
                                  ) : (
                                    <span className="text-xs text-slate-400">Đã quyết định</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          {/* Budget Monitoring Summary */}
          {canViewBudgets && (
            <Card>
              <CardHeader className="flex flex-wrap items-center justify-between gap-2 pb-3">
                <div>
                  <CardTitle>Giám sát ngân sách ({budgets.length} hạng mục)</CardTitle>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Theo dõi tỷ lệ giải ngân so với dự toán đã phê duyệt
                  </p>
                </div>
                <Link
                  to="/finance/budgets"
                  className="text-xs font-semibold text-violet-700 hover:underline"
                >
                  Xem chi tiết ngân sách →
                </Link>
              </CardHeader>
              <CardContent>
                {budgets.length === 0 ? (
                  <EmptyState
                    title="Chưa có hạng mục ngân sách nào"
                    description="Các hạn mức ngân sách sẽ hiển thị tại đây khi Ban quản lý thiết lập."
                  />
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {budgets.slice(0, 6).map((b: any) => {
                      const allocated = Number(b.allocatedAmount || b.amount || 0);
                      const spent = Number(b.spentAmount || 0);
                      const pct = allocated > 0 ? Math.min(999, (spent / allocated) * 100) : 0;
                      const periodLabel = b.period || (b.fiscalYear ? `Năm ${b.fiscalYear}` : '—');
                      return (
                        <div key={b.id} className="rounded-xl border border-slate-200 p-3.5 space-y-2 bg-white">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">{b.category || b.name || `Ngân sách #${b.id}`}</p>
                              <p className="text-[11px] text-slate-500">{periodLabel}</p>
                            </div>
                            <StatusBadge status={b.status || 'APPROVED'} />
                          </div>
                          <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${pct > 100 ? 'bg-rose-500' : pct > 80 ? 'bg-amber-500' : 'bg-violet-600'}`}
                              style={{ width: `${Math.min(100, pct)}%` }}
                            />
                          </div>
                          <div className="flex justify-between text-[11px] text-slate-600 tabular-nums">
                            <span>Chi: {formatResidentMoney(spent)}</span>
                            <span className="font-semibold text-violet-700">{pct.toFixed(0)}%</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ChartContainer title="Xu hướng dòng tiền 6 tháng gần nhất" subtitle="Số liệu tổng hợp thực thu ròng">
              <HorizontalBarChart
                data={(dashboard.financial?.monthlySeries || []).map((m: any) => ({
                  label: `${m.month} · Thu: ${formatResidentMoney(m.netCashCollected)} · Chi: ${formatResidentMoney(m.paidExpense)}`,
                  value: Math.max(0, Number(m.netCashCollected || 0)),
                  colorClass: 'bg-violet-600',
                }))}
                formatValue={(v) => formatResidentMoney(v)}
              />
            </ChartContainer>

            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>Nhật ký kiểm toán tóm tắt ({auditTotal}) — đã ẩn PII/IP</CardTitle>
                  <select
                    aria-label="Lọc mức độ nhật ký kiểm toán"
                    value={auditSeverity}
                    onChange={(e) => {
                      setAuditSeverity(e.target.value);
                      setAuditPage(1);
                    }}
                    className="min-h-[40px] sm:min-h-[36px] border border-slate-300 rounded-lg px-2.5 text-xs bg-white focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 outline-none"
                  >
                    <option value="">Mọi mức độ</option>
                    <option value="INFO">INFO</option>
                    <option value="WARNING">WARNING</option>
                    <option value="CRITICAL">CRITICAL</option>
                  </select>
                </div>
              </CardHeader>
              <CardContent>
                {auditItems.length === 0 ? (
                  <EmptyState title="Chưa có nhật ký" description="Không có sự kiện kiểm toán phù hợp bộ lọc." />
                ) : (
                  <>
                    <ul className="divide-y text-xs">
                      {auditItems.map((a: any) => (
                        <li key={a.id} className="py-2 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div>
                              <span className="font-mono font-semibold text-slate-800">{a.action}</span>
                              <span className="text-slate-500"> · {a.entityType}</span>
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {new Date(a.createdAt).toLocaleString('vi-VN')}
                              {a.actorName ? ` · ${a.actorName}` : ''}
                              {a.actorRole ? ` (${a.actorRole})` : ''}
                            </div>
                          </div>
                          <Badge variant={a.severity === 'CRITICAL' ? 'danger' : a.severity === 'WARNING' ? 'warning' : 'neutral'}>
                            {a.severity}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                    {auditTotalPages > 1 && (
                      <div className="flex items-center justify-between pt-3 mt-2 border-t border-slate-100 text-xs text-slate-600">
                        <span>Trang {auditPage} / {auditTotalPages}</span>
                        <div className="flex gap-1.5">
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={auditPage <= 1}
                            onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                          >
                            Trước
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={auditPage >= auditTotalPages}
                            onClick={() => setAuditPage((p) => Math.min(auditTotalPages, p + 1))}
                          >
                            Sau
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}

      {/* Approve Modal with Over-Budget / Unbudgeted Override Options */}
      <Modal
        isOpen={Boolean(approveTarget)}
        onClose={() => {
          if (busyId === null) {
            setApproveTarget(null);
            setAllowOverBudget(false);
            setOverBudgetReason('');
            setAllowUnbudgeted(false);
            setUnbudgetedReason('');
          }
        }}
        title={`Phê duyệt phiếu chi ${approveTarget?.voucherNumber || ''}`}
        description={
          approveTarget
            ? `Số tiền: ${formatResidentMoney(approveTarget.amount)} · Kỳ ${approveTarget.period} · ${approveTarget.category}`
            : undefined
        }
        footer={
          <div className="flex gap-2 justify-end">
            <Button variant="secondary" size="sm" disabled={busyId !== null} onClick={() => setApproveTarget(null)}>
              Hủy
            </Button>
            <Button variant="violet" size="sm" isLoading={busyId !== null} onClick={() => void handleConfirmApprove()}>
              Xác nhận phê duyệt
            </Button>
          </div>
        }
      >
        <div className="space-y-4 text-sm">
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700">
            {approveTarget?.description}
          </div>
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={allowOverBudget}
              onChange={(e) => setAllowOverBudget(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-slate-300 text-violet-600"
            />
            <span>Cho phép duyệt <strong>vượt ngân sách</strong> (yêu cầu ghi rõ lý do)</span>
          </label>
          {allowOverBudget && (
            <FormField label="Lý do duyệt vượt ngân sách" required>
              <textarea
                value={overBudgetReason}
                onChange={(e) => setOverBudgetReason(e.target.value)}
                rows={2}
                placeholder="Nhập lý do tối thiểu 5 ký tự..."
                className="w-full rounded-lg border border-slate-200 p-2 text-sm focus:border-violet-500 outline-none"
              />
            </FormField>
          )}
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={allowUnbudgeted}
              onChange={(e) => setAllowUnbudgeted(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-slate-300 text-violet-600"
            />
            <span>Cho phép duyệt khoản chi <strong>ngoài ngân sách</strong> (yêu cầu ghi rõ lý do)</span>
          </label>
          {allowUnbudgeted && (
            <FormField label="Lý do duyệt ngoài ngân sách" required>
              <textarea
                value={unbudgetedReason}
                onChange={(e) => setUnbudgetedReason(e.target.value)}
                rows={2}
                placeholder="Nhập lý do tối thiểu 5 ký tự..."
                className="w-full rounded-lg border border-slate-200 p-2 text-sm focus:border-violet-500 outline-none"
              />
            </FormField>
          )}
        </div>
      </Modal>

      {/* Reject Modal */}
      <Modal
        isOpen={Boolean(rejectTarget)}
        onClose={() => { setRejectTarget(null); setRejectReason(''); }}
        title={`Từ chối phiếu chi ${rejectTarget?.voucherNumber || ''}`}
        description="Bắt buộc nhập lý do từ chối (tối thiểu 3 ký tự) để lưu vào AuditLog."
        footer={
          <div className="flex gap-2 justify-end">
            <Button variant="secondary" size="sm" onClick={() => setRejectTarget(null)}>Hủy</Button>
            <Button variant="danger" size="sm" isLoading={busyId !== null} onClick={() => void handleReject()}>Xác nhận từ chối</Button>
          </div>
        }
      >
        <FormField label="Lý do từ chối" required>
          <textarea
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            rows={3}
            placeholder="Nhập lý do từ chối rõ ràng..."
            className="w-full rounded-lg border border-slate-200 p-2.5 text-sm focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 outline-none"
          />
        </FormField>
      </Modal>
      {/* Confirm & Reject Dialogs for InvoiceAdjustment / PaymentReversal */}
      <ConfirmDialog
        isOpen={Boolean(adjApproveTarget)}
        onClose={() => !decisionBusy && setAdjApproveTarget(null)}
        onConfirm={() => void handleApproveAdjustment()}
        title={`Phê duyệt điều chỉnh hóa đơn #${adjApproveTarget?.id || ''}`}
        message={
          adjApproveTarget
            ? `Xác nhận duyệt điều chỉnh ${adjApproveTarget.adjustmentType === 'CREDIT' ? 'GIẢM' : 'TĂNG'} ${formatResidentMoney(adjApproveTarget.amount)} cho HĐ #${adjApproveTarget.invoiceId} (Phòng ${adjApproveTarget.roomNumber}, kỳ ${adjApproveTarget.invoiceMonth}). Lý do: "${adjApproveTarget.reason}".`
            : ''
        }
        confirmLabel="Xác nhận phê duyệt"
        confirmVariant="primary"
        isLoading={decisionBusy}
      />

      <ActionPromptModal
        isOpen={Boolean(adjRejectTarget)}
        onClose={() => !decisionBusy && setAdjRejectTarget(null)}
        onConfirm={({ primary }) => void handleRejectAdjustment(primary)}
        title={`Từ chối điều chỉnh hóa đơn #${adjRejectTarget?.id || ''}`}
        description="Bắt buộc nhập lý do từ chối (tối thiểu 5 ký tự) để lưu AuditLog."
        fieldLabel="Lý do từ chối điều chỉnh"
        minLength={5}
        confirmLabel="Xác nhận từ chối"
        confirmVariant="danger"
        isLoading={decisionBusy}
      />

      <ConfirmDialog
        isOpen={Boolean(revApproveTarget)}
        onClose={() => !decisionBusy && setRevApproveTarget(null)}
        onConfirm={() => void handleApproveReversal()}
        title={`Phê duyệt đảo giao dịch #${revApproveTarget?.id || ''}`}
        message={
          revApproveTarget
            ? `Xác nhận đảo giao dịch thanh toán #${revApproveTarget.paymentId} số tiền ${formatResidentMoney(revApproveTarget.amount)} (HĐ #${revApproveTarget.invoiceId}, Phòng ${revApproveTarget.roomNumber}). Lý do: "${revApproveTarget.reason}".`
            : ''
        }
        confirmLabel="Xác nhận đảo giao dịch"
        confirmVariant="danger"
        isLoading={decisionBusy}
      />

      <ActionPromptModal
        isOpen={Boolean(revRejectTarget)}
        onClose={() => !decisionBusy && setRevRejectTarget(null)}
        onConfirm={({ primary }) => void handleRejectReversal(primary)}
        title={`Từ chối đảo giao dịch #${revRejectTarget?.id || ''}`}
        description="Bắt buộc nhập lý do từ chối (tối thiểu 5 ký tự) để lưu AuditLog."
        fieldLabel="Lý do từ chối đảo giao dịch"
        minLength={5}
        confirmLabel="Xác nhận từ chối"
        confirmVariant="danger"
        isLoading={decisionBusy}
      />
    </div>
  );
};

export default BqtOversightPage;
