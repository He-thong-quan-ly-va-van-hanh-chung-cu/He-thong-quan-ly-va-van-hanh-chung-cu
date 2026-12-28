// =========================================================================
// TỔNG QUAN HỆ THỐNG DÀNH CHO QUẢN TRỊ VIÊN (ADMIN SYSTEM OVERVIEW)
// Tách bạch hoàn toàn với Quản lý & tạo tài khoản nhân sự (/admin/staff)
// và tách bạch với thẩm quyền phê duyệt tài chính độc lập của BQT.
// =========================================================================

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope } from '../../utils/auth';
import { formatResidentMoney } from '../../utils/residentPortal';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  FeatureHeader,
  LoadingSpinner,
  StatCard,
} from '../../components/common';
import { AdminSystemSummary } from './types';
import { getRoleDisplayName } from '../../constants/menu';

function getRoleBadgeVariant(role: string) {
  switch (role) {
    case 'ADMIN':
      return 'info' as const;
    case 'STAFF':
      return 'teal' as const;
    case 'BQT':
      return 'violet' as const;
    case 'RESIDENT':
      return 'sky' as const;
    default:
      return 'neutral' as const;
  }
}

interface AdminDashboardViewProps {
  title: string;
  loading: boolean;
  errorMsg: string;
  onDismissError: () => void;
  onRefresh: () => void;
  adminSummary: AdminSystemSummary | null;
}

interface SystemOverviewMetrics {
  roomsTotal: number;
  roomsOccupied: number;
  roomsVacant: number;
  finLoaded: boolean;
  netCashCollected: number;
  totalReceivable: number;
  outstandingDebt: number;
  collectionRatePercent: string;
  paidExpense: number;
  opsLoaded: boolean;
  openTickets: number;
  slaCompliancePercent: string | null;
  assetsLoaded: boolean;
  totalAssets: number;
  activeAssets: number;
  pmOverdueRuns: number;
  expiringContracts: number;
  secLoaded: boolean;
  emergencyTotal: number;
  visitorCount: number;
  auditItems: Array<{
    id: number;
    action: string;
    entityType: string;
    severity: string;
    createdAt: string;
    actor?: { fullName?: string; username?: string; role?: string } | null;
  }>;
  auditCriticalCount: number;
  budgetsTotal: number;
  budgetAllocated: number;
  budgetSpent: number;
}

const INITIAL_METRICS: SystemOverviewMetrics = {
  roomsTotal: 0,
  roomsOccupied: 0,
  roomsVacant: 0,
  finLoaded: false,
  netCashCollected: 0,
  totalReceivable: 0,
  outstandingDebt: 0,
  collectionRatePercent: '0.00',
  paidExpense: 0,
  opsLoaded: false,
  openTickets: 0,
  slaCompliancePercent: null,
  assetsLoaded: false,
  totalAssets: 0,
  activeAssets: 0,
  pmOverdueRuns: 0,
  expiringContracts: 0,
  secLoaded: false,
  emergencyTotal: 0,
  visitorCount: 0,
  auditItems: [],
  auditCriticalCount: 0,
  budgetsTotal: 0,
  budgetAllocated: 0,
  budgetSpent: 0,
};

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({
  title,
  loading,
  errorMsg,
  onDismissError,
  onRefresh,
  adminSummary,
}) => {
  const { hasPermission } = useAuth();
  const isMountedRef = useRef(true);

  const canViewRooms = hasPermission('rooms.view');
  const canViewFinReport = hasPermission('reports.financial.view');
  const canViewOpsReport = hasPermission('reports.operations.view');
  const canViewSecReport = hasPermission('reports.security.view');
  const canViewAudit = hasPermission('audit_logs.view');
  const canViewBudgets = hasPermission('budgets.view');

  const [metricsLoading, setMetricsLoading] = useState(false);
  const [metrics, setMetrics] = useState<SystemOverviewMetrics>(INITIAL_METRICS);
  const [metricsError, setMetricsError] = useState('');

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadSystemOverview = useCallback(async () => {
    const tasks: Array<{ key: string; promise: Promise<unknown> }> = [];
    if (canViewRooms) {
      tasks.push({ key: 'rooms', promise: axiosClient.get(`${API_ENDPOINTS.ROOMS.LIST}?page=1&limit=100`) });
    }
    if (canViewFinReport) {
      tasks.push({ key: 'fin', promise: axiosClient.get(API_ENDPOINTS.REPORTS.FINANCIAL) });
    }
    if (canViewOpsReport) {
      tasks.push({ key: 'ops', promise: axiosClient.get(API_ENDPOINTS.REPORTS.OPERATIONS) });
      tasks.push({ key: 'assets', promise: axiosClient.get(API_ENDPOINTS.REPORTS.ASSETS) });
    }
    if (canViewSecReport) {
      tasks.push({ key: 'sec', promise: axiosClient.get(API_ENDPOINTS.REPORTS.SECURITY) });
    }
    if (canViewAudit) {
      tasks.push({ key: 'audit', promise: axiosClient.get(`${API_ENDPOINTS.AUDIT.LOGS}?page=1&limit=6`) });
    }
    if (canViewBudgets) {
      tasks.push({ key: 'budgets', promise: axiosClient.get(`${API_ENDPOINTS.FINANCE.BUDGETS}?limit=50`) });
    }

    if (tasks.length === 0) return;
    setMetricsLoading(true);
    setMetricsError('');

    const settled = await Promise.allSettled(tasks.map((t) => t.promise));
    if (!isMountedRef.current) return;

    const next: SystemOverviewMetrics = { ...INITIAL_METRICS };
    let failed = 0;

    tasks.forEach((task, idx) => {
      const r = settled[idx];
      if (r.status !== 'fulfilled') {
        failed += 1;
        return;
      }
      const env = r.value as ApiEnvelope<any>;
      const data = env?.data;

      switch (task.key) {
        case 'rooms': {
          const list = Array.isArray(data) ? data : [];
          const total = env?.pagination?.total ?? list.length;
          const occupied = list.filter((rm: any) => rm.status === 'OCCUPIED').length;
          const vacant = list.filter((rm: any) => rm.status === 'VACANT' || rm.status === 'AVAILABLE').length;
          next.roomsTotal = total;
          next.roomsOccupied = occupied;
          next.roomsVacant = vacant;
          break;
        }
        case 'fin': {
          if (data?.summary) {
            next.finLoaded = true;
            next.netCashCollected = Number(data.summary.netCashCollected || 0);
            next.totalReceivable = Number(data.summary.totalReceivable || 0);
            next.outstandingDebt = Number(data.summary.outstandingDebt || 0);
            next.collectionRatePercent = String(data.summary.collectionRatePercent || '0.00');
          }
          const series = Array.isArray(data?.monthlySeries) ? data.monthlySeries : [];
          next.paidExpense = series.reduce((sum: number, m: any) => sum + Number(m.paidExpense || 0), 0);
          break;
        }
        case 'ops': {
          next.opsLoaded = true;
          next.openTickets = Number(
            (data?.tickets?.pending ?? 0) + (data?.tickets?.assigned ?? 0) + (data?.tickets?.inProgress ?? 0)
          );
          next.slaCompliancePercent = data?.tickets?.slaCompliancePercent ?? null;
          break;
        }
        case 'assets': {
          next.assetsLoaded = true;
          next.totalAssets = Number(data?.summary?.totalAssets ?? 0);
          next.activeAssets = Number(data?.summary?.activeAssets ?? 0);
          next.pmOverdueRuns = Number(data?.summary?.pmOverdueRuns ?? 0);
          next.expiringContracts = Number(data?.summary?.expiringContractsWithin60Days ?? 0);
          break;
        }
        case 'sec': {
          next.secLoaded = true;
          next.emergencyTotal = Number(data?.summary?.emergencyTotal ?? 0);
          next.visitorCount = Number(data?.summary?.visitorCount ?? 0);
          break;
        }
        case 'audit': {
          const items = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
          next.auditItems = items.slice(0, 6);
          next.auditCriticalCount = next.auditItems.filter((a: any) => a.severity === 'CRITICAL').length;
          break;
        }
        case 'budgets': {
          const bList = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
          next.budgetsTotal = bList.length;
          next.budgetAllocated = bList.reduce((s: number, b: any) => s + Number(b.allocatedAmount || b.amount || 0), 0);
          next.budgetSpent = bList.reduce((s: number, b: any) => s + Number(b.spentAmount || 0), 0);
          break;
        }
        default:
          break;
      }
    });

    setMetrics(next);
    if (failed > 0) {
      setMetricsError(`Một số chỉ số báo cáo chưa tải được (${failed}/${tasks.length}).`);
    }
    setMetricsLoading(false);
  }, [canViewAudit, canViewBudgets, canViewFinReport, canViewOpsReport, canViewRooms, canViewSecReport]);

  useEffect(() => {
    void loadSystemOverview();
  }, [loadSystemOverview]);

  const handleRefreshAll = () => {
    onRefresh();
    void loadSystemOverview();
  };

  const totalStaffCount =
    adminSummary?.byRole?.STAFF ??
    ((adminSummary?.byRole?.BQL ?? 0) + (adminSummary?.byRole?.TECHNICIAN ?? 0));
  const unassignedCount = adminSummary?.unassignedStaffCount ?? 0;
  const inactiveCount = adminSummary?.inactiveUsers ?? 0;
  const budgetUtilPct =
    metrics.budgetAllocated > 0 ? Math.min(999, (metrics.budgetSpent / metrics.budgetAllocated) * 100) : 0;

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="blue"
        eyebrow="Quản trị hệ thống · Tổng quan điều hành"
        title={title}
        description="Bức tranh toàn cảnh tòa nhà, tài chính, vận hành, tài sản và bảo mật. Quản lý & tạo tài khoản nhân sự được tách riêng tại phân hệ Nhân sự & Phòng ban."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              to="/admin/staff"
              className="inline-flex items-center justify-center min-h-[44px] sm:min-h-[40px] px-4 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold shadow-sm transition"
            >
              Quản lý nhân sự & tạo tài khoản
            </Link>
            <Button variant="secondary" size="sm" onClick={handleRefreshAll}>
              Làm mới
            </Button>
          </div>
        }
      />

      {errorMsg && <AlertBanner type="error" message={errorMsg} onClose={onDismissError} />}
      {metricsError && <AlertBanner type="warning" message={metricsError} onClose={() => setMetricsError('')} />}

      {unassignedCount > 0 && (
        <AlertBanner
          type="warning"
          message={`Cảnh báo: Có ${unassignedCount} nhân viên chưa được phân phòng ban (UNASSIGNED). Vui lòng mở trang Nhân sự & Phòng ban để gán bộ phận.`}
        />
      )}
      {metrics.pmOverdueRuns > 0 && (
        <AlertBanner
          type="warning"
          message={`Có ${metrics.pmOverdueRuns} lịch bảo trì định kỳ (PM) đang quá hạn cần đội Kỹ thuật kiểm tra.`}
        />
      )}

      {/* Hàng KPI chính: 4 nhóm chỉ số cốt lõi toàn tòa nhà */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard
          title="Căn hộ & Lấp đầy"
          value={canViewRooms ? `${metrics.roomsOccupied}/${metrics.roomsTotal}` : '—'}
          subtitle={canViewRooms ? `${metrics.roomsVacant} căn hộ còn trống` : 'Cần quyền rooms.view'}
          colorScheme="blue"
        />
        <StatCard
          title="Cư dân & Nhân sự"
          value={adminSummary?.byRole?.RESIDENT ?? '—'}
          subtitle={`Nhân sự: ${totalStaffCount} · Đã khóa: ${inactiveCount}`}
          colorScheme="sky"
        />
        <StatCard
          title="Thực thu ròng hệ thống"
          value={metrics.finLoaded ? formatResidentMoney(metrics.netCashCollected) : metricsLoading ? '...' : '—'}
          subtitle={metrics.finLoaded ? `Công nợ: ${formatResidentMoney(metrics.outstandingDebt)}` : 'Theo báo cáo tài chính'}
          colorScheme="emerald"
        />
        <StatCard
          title="Sự cố & Bảo trì"
          value={metrics.opsLoaded ? metrics.openTickets : metricsLoading ? '...' : '—'}
          subtitle={
            metrics.opsLoaded
              ? `SLA đạt: ${metrics.slaCompliancePercent ?? 'N/A'}% · PM quá hạn: ${metrics.pmOverdueRuns}`
              : 'Đang chờ dữ liệu vận hành'
          }
          colorScheme={metrics.pmOverdueRuns > 0 ? 'amber' : 'teal'}
        />
      </div>

      {/* Hàng 2: Tài chính & Ngân sách (chỉ giám sát) + Tài sản, Vận hành & An ninh */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle>Tài chính & Ngân sách tòa nhà</CardTitle>
              <p className="text-xs text-slate-500 mt-0.5">
                Phê duyệt chi vượt ngưỡng do Ban Quản Trị (BQT) thực hiện độc lập
              </p>
            </div>
            <Link to="/reports" className="text-xs font-semibold text-blue-700 hover:underline shrink-0">
              Báo cáo →
            </Link>
          </CardHeader>
          <CardContent className="space-y-4">
            {!canViewFinReport ? (
              <EmptyState title="Chưa có quyền báo cáo tài chính" description="Cần quyền reports.financial.view." />
            ) : (
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-xl bg-slate-50 border border-slate-100 p-3">
                  <span className="text-xs text-slate-500">Tổng phải thu</span>
                  <p className="font-bold text-slate-900 mt-0.5 tabular-nums">
                    {formatResidentMoney(metrics.totalReceivable)}
                  </p>
                </div>
                <div className="rounded-xl bg-emerald-50/60 border border-emerald-100 p-3">
                  <span className="text-xs text-emerald-700">Tỷ lệ thu hồi</span>
                  <p className="font-bold text-emerald-800 mt-0.5 tabular-nums">
                    {metrics.collectionRatePercent}%
                  </p>
                </div>
                <div className="rounded-xl bg-rose-50/60 border border-rose-100 p-3">
                  <span className="text-xs text-rose-700">Công nợ còn lại</span>
                  <p className="font-bold text-rose-800 mt-0.5 tabular-nums">
                    {formatResidentMoney(metrics.outstandingDebt)}
                  </p>
                </div>
                <div className="rounded-xl bg-blue-50/60 border border-blue-100 p-3">
                  <span className="text-xs text-blue-700">Chi phí đã giải ngân</span>
                  <p className="font-bold text-blue-900 mt-0.5 tabular-nums">
                    {formatResidentMoney(metrics.paidExpense)}
                  </p>
                </div>
              </div>
            )}

            {canViewBudgets && (
              <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">
                    Sử dụng ngân sách ({metrics.budgetsTotal} hạng mục)
                  </span>
                  <span className="font-bold text-blue-700 tabular-nums">{budgetUtilPct.toFixed(1)}%</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${budgetUtilPct > 90 ? 'bg-rose-500' : budgetUtilPct > 75 ? 'bg-amber-500' : 'bg-blue-600'}`}
                    style={{ width: `${Math.min(100, budgetUtilPct)}%` }}
                  />
                </div>
                <div className="flex justify-between text-[11px] text-slate-500 tabular-nums">
                  <span>Đã chi: {formatResidentMoney(metrics.budgetSpent)}</span>
                  <span>Dự toán: {formatResidentMoney(metrics.budgetAllocated)}</span>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle>Tài sản, Vận hành & An ninh</CardTitle>
              <p className="text-xs text-slate-500 mt-0.5">Tình trạng thiết bị, hợp đồng & cảnh báo an toàn</p>
            </div>
            <Link to="/assets" className="text-xs font-semibold text-blue-700 hover:underline shrink-0">
              Tài sản →
            </Link>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl bg-slate-50 border border-slate-100 p-3">
              <span className="text-xs text-slate-500">Tài sản hoạt động</span>
              <p className="font-bold text-slate-900 mt-0.5 tabular-nums">
                {metrics.assetsLoaded ? `${metrics.activeAssets} / ${metrics.totalAssets}` : '—'}
              </p>
            </div>
            <div className="rounded-xl bg-amber-50/60 border border-amber-100 p-3">
              <span className="text-xs text-amber-800">Hợp đồng sắp hết (60d)</span>
              <p className="font-bold text-amber-900 mt-0.5 tabular-nums">
                {metrics.assetsLoaded ? metrics.expiringContracts : '—'}
              </p>
            </div>
            <div className="rounded-xl bg-rose-50/60 border border-rose-100 p-3">
              <span className="text-xs text-rose-700">Cảnh báo khẩn cấp</span>
              <p className="font-bold text-rose-800 mt-0.5 tabular-nums">
                {metrics.secLoaded ? metrics.emergencyTotal : '—'}
              </p>
            </div>
            <div className="rounded-xl bg-sky-50/60 border border-sky-100 p-3">
              <span className="text-xs text-sky-700">Lượt khách ra/vào</span>
              <p className="font-bold text-sky-900 mt-0.5 tabular-nums">
                {metrics.secLoaded ? metrics.visitorCount : '—'}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Nhiệm vụ quản trị & lối tắt phân hệ */}
      <Card>
        <CardHeader>
          <CardTitle>Tác vụ quản trị & Phân hệ trọng yếu</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              {
                to: '/admin/staff',
                label: 'Nhân sự & Phòng ban',
                desc: unassignedCount > 0 ? `${unassignedCount} nhân sự chờ phân bộ phận` : 'Tạo, khóa & gán phòng ban',
                highlight: unassignedCount > 0,
              },
              {
                to: '/admin/staff/permissions',
                label: 'Phân quyền chi tiết (RBAC)',
                desc: 'Quản lý quyền ghi đè theo nhân sự',
                highlight: false,
              },
              {
                to: '/residents',
                label: 'Căn hộ & Cư dân',
                desc: `${metrics.roomsVacant} căn trống · ${adminSummary?.pendingResidents ?? 0} chờ duyệt`,
                highlight: (adminSummary?.pendingResidents ?? 0) > 0,
              },
              {
                to: '/admin/settings',
                label: 'Cấu hình tòa nhà',
                desc: 'Ngưỡng duyệt BQT & tham số chung',
                highlight: false,
              },
            ].map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className={`group p-4 rounded-2xl border transition flex items-center justify-between gap-2 ${
                  item.highlight
                    ? 'bg-amber-50/60 border-amber-300 hover:border-amber-400'
                    : 'bg-slate-50/60 border-slate-200/85 hover:border-blue-300 hover:bg-blue-50/30'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate">{item.label}</p>
                  <p className="text-[11px] text-slate-600 mt-0.5 truncate">{item.desc}</p>
                </div>
                <span className="text-slate-400 group-hover:text-blue-700 group-hover:translate-x-0.5 transition shrink-0" aria-hidden="true">→</span>
              </Link>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Hàng cuối: Hoạt động kiểm toán gần đây + Tài khoản tạo gần đây */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle>Hoạt động kiểm toán & bảo mật</CardTitle>
              <p className="text-xs text-slate-500 mt-0.5">6 sự kiện gần nhất trên toàn hệ thống</p>
            </div>
            <Link to="/admin/audit-logs" className="text-xs font-semibold text-blue-700 hover:underline shrink-0">
              Xem tất cả →
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {metricsLoading ? (
              <LoadingSpinner text="Đang tải nhật ký kiểm toán..." />
            ) : metrics.auditItems.length === 0 ? (
              <div className="p-6 text-center text-slate-500 text-sm">Chưa có bản ghi kiểm toán nào.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {metrics.auditItems.map((a) => (
                  <div key={a.id} className="p-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition">
                    <div className="min-w-0">
                      <div className="text-xs font-mono font-semibold text-slate-900 truncate">
                        {a.action} <span className="font-sans font-normal text-slate-500">· {a.entityType}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">
                        {new Date(a.createdAt).toLocaleString('vi-VN')}
                        {a.actor?.fullName ? ` · ${a.actor.fullName}` : ''}
                      </div>
                    </div>
                    <Badge
                      variant={
                        a.severity === 'CRITICAL'
                          ? 'danger'
                          : a.severity === 'WARNING'
                            ? 'warning'
                            : 'neutral'
                      }
                    >
                      {a.severity}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle>Tài khoản tạo gần đây</CardTitle>
              <p className="text-xs text-slate-500 mt-0.5">5 tài khoản mới nhất trên toàn hệ thống</p>
            </div>
            <Link to="/admin/staff" className="text-xs font-semibold text-blue-700 hover:underline shrink-0">
              Quản lý →
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <LoadingSpinner text="Đang tải thống kê tài khoản..." />
            ) : !adminSummary || adminSummary.recentUsers.length === 0 ? (
              <div className="p-6 text-center text-slate-500 text-sm">Chưa có tài khoản nào.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {adminSummary.recentUsers.map((u) => (
                  <div key={u.id} className="p-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition">
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 truncate">
                        {u.fullName} <span className="font-mono text-xs text-slate-500">({u.username})</span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Tạo lúc: {new Date(u.createdAt).toLocaleString('vi-VN')}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Badge variant={getRoleBadgeVariant(u.role)}>{getRoleDisplayName(u.role)}</Badge>
                      <Badge variant={u.isActive ? 'success' : 'danger'}>
                        {u.isActive ? 'Hoạt động' : 'Đã khóa'}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
