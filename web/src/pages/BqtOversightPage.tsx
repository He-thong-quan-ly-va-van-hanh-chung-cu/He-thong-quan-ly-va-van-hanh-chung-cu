import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axiosClient from '../api/axiosClient';
import { API_ENDPOINTS } from '../api/endpoints';
import { useAuth } from '../contexts/AuthContext';
import { ApiEnvelope, getStoredUser } from '../utils/auth';
import { formatResidentMoney } from '../utils/residentPortal';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ChartContainer,
  EmptyState,
  ErrorState,
  FormField,
  HorizontalBarChart,
  LoadingSpinner,
  MetricCard,
  Modal,
  PageHeader,
  StatusBadge,
} from '../components/common';

export interface BqtOversightPageProps {
  embedded?: boolean;
}

type ExpenseQueueTab = 'PENDING_BQT_APPROVAL' | 'ALL_PENDING' | 'HISTORY';

export const BqtOversightPage: React.FC<BqtOversightPageProps> = ({ embedded = false }) => {
  const { hasPermission } = useAuth();
  const currentUserId = getStoredUser()?.id ?? null;
  const canApprove = hasPermission('expenses.approve') && hasPermission('finance.approve');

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
      ]);
      setDashboard(dashRes?.data ?? null);
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải bảng giám sát Ban Quản Trị.');
    } finally {
      setLoading(false);
    }
  }, [auditPage, auditSeverity, loadAuditSummary, loadQueue, queueTab]);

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
            <Link
              to="/reports"
              className="inline-flex items-center justify-center min-h-[40px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold shadow-sm transition"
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

          {/* Above-Threshold Expense Approval Queue */}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Hàng đợi phê duyệt phiếu chi ({queue.length})</CardTitle>
                {serverThreshold && (
                  <Badge variant="violet">Ngưỡng máy chủ: &gt; {formatResidentMoney(serverThreshold)}</Badge>
                )}
              </div>
              <div className="flex flex-wrap gap-2 pt-2" role="tablist" aria-label="Hàng đợi phiếu chi BQT">
                {(
                  [
                    { key: 'PENDING_BQT_APPROVAL', label: 'Chờ BQT duyệt' },
                    { key: 'ALL_PENDING', label: 'Tất cả chờ duyệt' },
                    { key: 'HISTORY', label: 'Lịch sử' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    aria-selected={queueTab === t.key}
                    onClick={() => setQueueTab(t.key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition min-h-[36px] ${
                      queueTab === t.key
                        ? 'bg-violet-600 text-white border-violet-600'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </CardHeader>
            <CardContent>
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
                                    variant="primary"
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
            </CardContent>
          </Card>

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
                    className="min-h-[34px] border border-slate-300 rounded-lg px-2.5 text-xs bg-white"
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
            <Button variant="primary" size="sm" isLoading={busyId !== null} onClick={() => void handleConfirmApprove()}>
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
    </div>
  );
};

export default BqtOversightPage;
