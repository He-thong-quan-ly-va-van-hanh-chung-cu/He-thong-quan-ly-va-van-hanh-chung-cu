import React, { useCallback, useEffect, useMemo, useState } from 'react';
import axiosClient from '../api/axiosClient';
import { API_ENDPOINTS } from '../api/endpoints';
import { useAuth } from '../contexts/AuthContext';
import { ApiEnvelope } from '../utils/auth';
import { formatResidentMoney } from '../utils/residentPortal';
import {
  AlertBanner,
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ChartContainer,
  DateRangePicker,
  EmptyState,
  ErrorState,
  HorizontalBarChart,
  LoadingSpinner,
  MetricCard,
  PageHeader,
  PageToolbar,
  Pagination,
  StatusBadge,
  Tabs,
} from '../components/common';
import { ExportActionBar, type ReportExportType } from './reports/ExportActionBar';
import { ExportJobsPanel } from './reports/ExportJobsPanel';

type ReportTab = 'financial' | 'debt-aging' | 'operations' | 'assets' | 'security';

export const ReportsCenterPage: React.FC = () => {
  const { hasPermission, activeRole } = useAuth();
  const reportAccent = activeRole === 'BQT' ? 'violet' : activeRole === 'ADMIN' ? 'blue' : 'teal';
  const reportBarColor =
    activeRole === 'BQT'
      ? 'bg-violet-600'
      : activeRole === 'ADMIN'
        ? 'bg-blue-700'
        : 'bg-teal-600';
  const canFinView = hasPermission('reports.financial.view');
  const canFinExport = hasPermission('reports.financial.export');
  const canOpsView = hasPermission('reports.operations.view');
  const canOpsExport = hasPermission('reports.operations.export');
  const canSecView = hasPermission('reports.security.view');
  const canSecExport = hasPermission('reports.security.export');

  const availableTabs = useMemo<Array<{ key: ReportTab; label: string }>>(() => {
    const list: Array<{ key: ReportTab; label: string }> = [];
    if (canFinView) {
      list.push({ key: 'financial', label: 'Tài chính' });
      list.push({ key: 'debt-aging', label: 'Tuổi nợ' });
    }
    if (canOpsView) {
      list.push({ key: 'operations', label: 'Vận hành & SLA' });
      list.push({ key: 'assets', label: 'Tài sản & Kho' });
    }
    if (canSecView) {
      list.push({ key: 'security', label: 'An ninh' });
    }
    return list;
  }, [canFinView, canOpsView, canSecView]);

  const [tab, setTab] = useState<ReportTab>(() => availableTabs[0]?.key ?? 'operations');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [cutoffDate, setCutoffDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<Record<string, any> | null>(null);
  const [secondaryData, setSecondaryData] = useState<Record<string, any> | null>(null);
  const [exportJobsRefresh, setExportJobsRefresh] = useState(0);

  useEffect(() => {
    if (availableTabs.length > 0 && !availableTabs.some((t) => t.key === tab)) {
      setTab(availableTabs[0].key);
    }
  }, [availableTabs, tab]);

  const filters = useMemo(
    () => ({
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(cutoffDate ? { cutoffDate } : {}),
      page,
      limit: 20,
    }),
    [from, to, cutoffDate, page]
  );

  const loadTab = useCallback(async () => {
    if (availableTabs.length === 0) return;
    setLoading(true);
    setError('');
    setSecondaryData(null);
    try {
      const qs = new URLSearchParams();
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      if (cutoffDate) qs.set('cutoffDate', cutoffDate);
      qs.set('page', String(page));
      qs.set('limit', '20');
      const suffix = qs.toString() ? `?${qs.toString()}` : '';

      if (tab === 'financial') {
        const res = (await axiosClient.get(`${API_ENDPOINTS.REPORTS.FINANCIAL}${suffix}`)) as unknown as ApiEnvelope<any>;
        setData(res?.data ?? null);
      } else if (tab === 'debt-aging') {
        const res = (await axiosClient.get(`${API_ENDPOINTS.REPORTS.DEBT_AGING}${suffix}`)) as unknown as ApiEnvelope<any>;
        setData(res?.data ?? null);
      } else if (tab === 'operations') {
        const [opsRes, tktRes] = await Promise.all([
          axiosClient.get(`${API_ENDPOINTS.REPORTS.OPERATIONS}${suffix}`) as unknown as Promise<ApiEnvelope<any>>,
          axiosClient.get(`${API_ENDPOINTS.REPORTS.TICKETS}${suffix}`) as unknown as Promise<ApiEnvelope<any>>,
        ]);
        setData(opsRes?.data ?? null);
        setSecondaryData(tktRes?.data ?? null);
      } else if (tab === 'assets') {
        const [aRes, iRes] = await Promise.all([
          axiosClient.get(`${API_ENDPOINTS.REPORTS.ASSETS}${suffix}`) as unknown as Promise<ApiEnvelope<any>>,
          axiosClient.get(`${API_ENDPOINTS.REPORTS.INVENTORY}${suffix}`) as unknown as Promise<ApiEnvelope<any>>,
        ]);
        setData(aRes?.data ?? null);
        setSecondaryData(iRes?.data ?? null);
      } else if (tab === 'security') {
        const res = (await axiosClient.get(`${API_ENDPOINTS.REPORTS.SECURITY}${suffix}`)) as unknown as ApiEnvelope<any>;
        setData(res?.data ?? null);
      }
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải dữ liệu báo cáo.');
    } finally {
      setLoading(false);
    }
  }, [availableTabs.length, tab, from, to, cutoffDate, page]);

  useEffect(() => {
    void loadTab();
  }, [loadTab]);

  const currentExportType: ReportExportType = tab;
  const canExportCurrent =
    tab === 'financial' || tab === 'debt-aging'
      ? canFinExport
      : tab === 'security'
        ? canSecExport
        : canOpsExport;

  if (availableTabs.length === 0) {
    return (
      <div className="max-w-5xl mx-auto space-y-6">
        <PageHeader
          accent={reportAccent}
          eyebrow="Báo cáo & Phân tích"
          title="Trung Tâm Báo Cáo"
          description="Tài khoản hiện tại chưa được cấp quyền xem phân hệ báo cáo nào."
          breadcrumbs={[{ label: 'Tổng quan', to: '/dashboard' }, { label: 'Báo cáo' }]}
        />
        <AlertBanner type="warning" message="Bạn không có quyền truy cập dữ liệu báo cáo nội bộ." />
      </div>
    );
  }

  return (
    <div className="w-full max-w-7xl mx-auto space-y-5">
      <PageHeader
        accent={reportAccent}
        eyebrow="Báo cáo & Xuất dữ liệu"
        title="Trung Tâm Báo Cáo Tòa Nhà"
        description="Số liệu tổng hợp trực tiếp từ PostgreSQL (loại trừ hóa đơn nháp/VOIDED, trừ đảo giao dịch POSTED, tách rõ SLA thiếu timestamp)."
        breadcrumbs={[{ label: 'Tổng quan', to: '/dashboard' }, { label: 'Báo cáo' }]}
        actions={
          <ExportActionBar
            reportType={currentExportType}
            filters={filters}
            canExport={canExportCurrent}
            onJobCreated={() => setExportJobsRefresh((prev) => prev + 1)}
          />
        }
      />

      {/* Tabs */}
      <Tabs<ReportTab>
        accent={reportAccent}
        ariaLabel="Nhóm báo cáo"
        activeKey={tab}
        onChange={(k) => { setTab(k); setPage(1); }}
        items={availableTabs}
      />

      {/* Filters */}
      <PageToolbar
        left={
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full">
            <DateRangePicker
              from={from}
              to={to}
              onChangeFrom={(v) => { setFrom(v); setPage(1); }}
              onChangeTo={(v) => { setTo(v); setPage(1); }}
              className="sm:col-span-2"
            />
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Ngày chốt (Cutoff)</label>
              <input
                type="date"
                value={cutoffDate}
                onChange={(e) => { setCutoffDate(e.target.value); setPage(1); }}
                className="w-full min-h-[40px] rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
              />
            </div>
          </div>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void loadTab()} />}
      {loading && <LoadingSpinner text="Đang tổng hợp báo cáo từ máy chủ..." />}

      {!loading && !error && data && tab === 'financial' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard label="Tổng phải thu (ISSUED)" value={formatResidentMoney(data.summary?.totalReceivable || 0)} accent="blue" />
            <MetricCard label="Thực thu ròng (trừ đảo GD)" value={formatResidentMoney(data.summary?.netCashCollected || 0)} accent="emerald" />
            <MetricCard label="Công nợ còn lại" value={formatResidentMoney(data.summary?.outstandingDebt || 0)} accent="rose" />
            <MetricCard label="Tỷ lệ thu hồi" value={`${data.summary?.collectionRatePercent || '0.00'}%`} accent="indigo" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ChartContainer title="Doanh thu theo loại phí (VND)" subtitle={`Nguồn: ${data.revenueByFeeType?.source || 'N/A'}`}>
              <HorizontalBarChart
                data={[
                  { label: 'Phí quản lý', value: Number(data.revenueByFeeType?.managementFee || 0), colorClass: reportBarColor },
                  { label: 'Phí gửi xe', value: Number(data.revenueByFeeType?.parkingFee || 0), colorClass: 'bg-indigo-600' },
                  { label: 'Tiền nước', value: Number(data.revenueByFeeType?.waterFee || 0), colorClass: 'bg-cyan-600' },
                  { label: 'Tiền điện', value: Number(data.revenueByFeeType?.electricFee || 0), colorClass: 'bg-amber-500' },
                  { label: 'Sửa chữa có phí', value: Number(data.revenueByFeeType?.repairFee || 0), colorClass: 'bg-orange-500' },
                  { label: 'Phí khác', value: Number(data.revenueByFeeType?.otherFee || 0), colorClass: 'bg-slate-500' },
                ]}
                formatValue={(v) => formatResidentMoney(v)}
              />
            </ChartContainer>

            <ChartContainer title="Dòng tiền theo tháng" subtitle="Thực thu ròng vs Chi đã giải ngân">
              <HorizontalBarChart
                data={(data.monthlySeries || []).map((m: any) => ({
                  label: `${m.month} (Thu: ${formatResidentMoney(m.netCashCollected)} / Chi: ${formatResidentMoney(m.paidExpense)})`,
                  value: Math.max(0, Number(m.netCashCollected || 0)),
                  colorClass: activeRole === 'BQT' ? 'bg-violet-600' : 'bg-emerald-600',
                }))}
                formatValue={(v) => formatResidentMoney(v)}
              />
            </ChartContainer>
          </div>
          {data.definitions && (
            <AlertBanner type="info" message={`${data.definitions.accrualBasis} ${data.definitions.cashBasis}`} />
          )}
        </div>
      )}

      {!loading && !error && data && tab === 'debt-aging' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {Object.entries(data.buckets || {}).map(([key, b]: any) => (
              <MetricCard key={key} label={b.label} value={formatResidentMoney(b.amount)} subtitle={`${b.count} hóa đơn`} accent={key === 'over90' ? 'rose' : key === 'notDue' ? 'emerald' : 'amber'} />
            ))}
          </div>
          <Card>
            <CardHeader><CardTitle>Chi tiết công nợ tại cutoff ({data.pagination?.total || 0})</CardTitle></CardHeader>
            <CardContent>
              {(data.items || []).length === 0 ? (
                <EmptyState title="Không có hóa đơn tồn nợ" description="Tất cả hóa đơn đã phát hành trước ngày chốt đều đã thanh toán." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                        <th className="py-2.5 px-3">Căn hộ</th>
                        <th className="py-2.5 px-3">Kỳ</th>
                        <th className="py-2.5 px-3">Hạn TT</th>
                        <th className="py-2.5 px-3">Quá hạn</th>
                        <th className="py-2.5 px-3 text-right">Còn nợ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {(data.items || []).map((item: any) => (
                        <tr key={item.invoiceId}>
                          <td className="py-2.5 px-3 font-semibold">{item.roomNumber}</td>
                          <td className="py-2.5 px-3">{item.month}</td>
                          <td className="py-2.5 px-3 text-xs">{String(item.dueDate).slice(0, 10)}</td>
                          <td className="py-2.5 px-3"><Badge variant={item.overdueDays > 60 ? 'danger' : item.overdueDays > 0 ? 'warning' : 'success'}>{item.overdueDays} ngày</Badge></td>
                          <td className="py-2.5 px-3 text-right font-bold text-rose-700">{formatResidentMoney(item.outstandingAtCutoff)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {data.pagination && data.pagination.totalPages > 1 && (
                <div className="mt-4">
                  <Pagination currentPage={data.pagination.page} totalPages={data.pagination.totalPages} totalRecords={data.pagination.total} onPageChange={setPage} />
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {!loading && !error && data && tab === 'operations' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard label="Ticket SLA đạt" value={data.tickets?.slaCompliancePercent ? `${data.tickets.slaCompliancePercent}%` : 'N/A'} subtitle={`Thiếu timestamp: ${data.tickets?.slaSkippedNoTimestampCount ?? 0}`} accent="emerald" />
            <MetricCard label="WorkOrder hoàn tất" value={`${data.workOrders?.completed ?? 0}/${data.workOrders?.total ?? 0}`} accent="blue" />
            <MetricCard label="Checklist hoàn thành" value={`${data.checklists?.completed ?? 0}/${data.checklists?.total ?? 0}`} accent="cyan" />
            <MetricCard label="Bao phủ ca trực" value={`${data.shifts?.coveredAssignments ?? 0}/${data.shifts?.totalAssignments ?? 0}`} accent="indigo" />
          </div>
          {secondaryData?.items && (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>Danh sách Ticket & SLA ({secondaryData.pagination?.total ?? 0})</CardTitle>
                  {canOpsExport && <ExportActionBar reportType="tickets" filters={filters} canExport />}
                </div>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                        <th className="py-2 px-3">Mã</th>
                        <th className="py-2 px-3">Hạng mục</th>
                        <th className="py-2 px-3">Căn hộ</th>
                        <th className="py-2 px-3">Trạng thái</th>
                        <th className="py-2 px-3">Hạn SLA</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {(secondaryData.items || []).map((t: any) => (
                        <tr key={t.id}>
                          <td className="py-2 px-3 font-mono text-xs">#{t.id}</td>
                          <td className="py-2 px-3">{t.category}</td>
                          <td className="py-2 px-3">{t.roomNumber || 'Chung'}</td>
                          <td className="py-2 px-3"><StatusBadge status={t.status} /></td>
                          <td className="py-2 px-3 text-xs">{t.slaDueAt ? String(t.slaDueAt).slice(0, 16).replace('T', ' ') : 'Chưa đặt'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {!loading && !error && data && tab === 'assets' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard label="Tài sản đang dùng" value={data.summary?.activeAssets ?? 0} subtitle={`Tổng: ${data.summary?.totalAssets ?? 0}`} accent="emerald" />
            <MetricCard label="PM sắp đến hạn (30d)" value={data.summary?.pmDueWithin30Days ?? 0} accent="amber" />
            <MetricCard label="Hợp đồng sắp hết (60d)" value={data.summary?.expiringContractsWithin60Days ?? 0} accent="indigo" />
            <MetricCard label="Vật tư dưới định mức" value={secondaryData?.summary?.lowStockItems ?? 0} accent="rose" />
          </div>
          {secondaryData?.valuation && !secondaryData.valuation.available && (
            <AlertBanner type="info" message={`Định giá tồn kho chưa khả dụng: ${secondaryData.valuation.reason}`} />
          )}
          {canOpsExport && (
            <Card>
              <CardHeader><CardTitle>Xuất báo cáo kho vật tư</CardTitle></CardHeader>
              <CardContent><ExportActionBar reportType="inventory" filters={filters} canExport /></CardContent>
            </Card>
          )}
        </div>
      )}

      {!loading && !error && data && tab === 'security' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard label="Nhật ký an ninh" value={data.summary?.securityLogCount ?? 0} accent="slate" />
            <MetricCard label="Lượt khách ra/vào" value={data.summary?.visitorCount ?? 0} accent="amber" />
            <MetricCard label="Cảnh báo khẩn cấp" value={data.summary?.emergencyTotal ?? 0} subtitle={`SOS: ${data.summary?.sosCount ?? 0} · Cháy: ${data.summary?.fireAlarmCount ?? 0}`} accent="rose" />
            <MetricCard label="TB xác nhận khẩn cấp" value={data.summary?.avgAcknowledgeMinutes !== null ? `${data.summary.avgAcknowledgeMinutes} phút` : 'N/A'} accent="indigo" />
          </div>
          {!data.sensitiveLogsIncluded && (
            <AlertBanner type="info" message="Các nhật ký an ninh nhạy cảm (isSensitive=true) đã được ẩn do thiếu quyền security_logs.view_sensitive." />
          )}
        </div>
      )}

      {(canFinExport || canOpsExport || canSecExport) && (
        <ExportJobsPanel refreshToken={exportJobsRefresh} />
      )}
    </div>
  );
};

export default ReportsCenterPage;
