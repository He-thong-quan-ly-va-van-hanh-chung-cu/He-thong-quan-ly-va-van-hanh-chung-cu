// =========================================================================
// TRANG CHỈ SỐ ĐIỆN & NƯỚC CƯ DÂN (/resident/meters)
// Backend tự động cô lập dữ liệu theo req.user.roomId và ẩn thông tin nội bộ.
// =========================================================================

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope } from '../../utils/auth';
import { formatResidentDateTime, normalizeResidentMonth } from '../../utils/residentPortal';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  LoadingSpinner,
  PageHeader,
  StatCard,
  StatusBadge,
} from '../../components/common';

interface UtilityMeterItem {
  id: number;
  meterSerial: string;
  type: 'ELECTRIC' | 'WATER';
  unit: string;
  areaLabel?: string | null;
  isActive: boolean;
  room?: { id: number; roomNumber: string; floor: number } | null;
  readings?: UtilityReadingSummary[];
}

interface UtilityReadingSummary {
  id: number;
  period: string;
  previousReading: string | number;
  currentReading: string | number;
  consumption: string | number;
  status: string;
  recordedAt: string;
}

interface UtilityReadingItem extends UtilityReadingSummary {
  meterId: number;
  note?: string | null;
  photoAccessPath?: string | null;
  meter: {
    id: number;
    meterSerial: string;
    type: 'ELECTRIC' | 'WATER';
    unit: string;
    room?: { id: number; roomNumber: string; floor: number } | null;
  };
}

export const ResidentMetersPage: React.FC = () => {
  const { user, hasPermission } = useAuth();
  const canViewMeters = hasPermission('meters.view');

  const [meters, setMeters] = useState<UtilityMeterItem[]>([]);
  const [readings, setReadings] = useState<UtilityReadingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [typeFilter, setTypeFilter] = useState<'ALL' | 'ELECTRIC' | 'WATER'>('ALL');
  const [periodInput, setPeriodInput] = useState('');
  const [appliedPeriod, setAppliedPeriod] = useState('');
  const [periodError, setPeriodError] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const fetchData = useCallback(async () => {
    if (!canViewMeters) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (appliedPeriod) qs.set('period', appliedPeriod);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      const readingUrl = `${API_ENDPOINTS.METERS.READINGS}${qs.toString() ? `?${qs.toString()}` : ''}`;

      const [metersRes, readingsRes] = await Promise.all([
        axiosClient.get(API_ENDPOINTS.METERS.LIST) as Promise<ApiEnvelope<UtilityMeterItem[]>>,
        axiosClient.get(readingUrl) as Promise<ApiEnvelope<UtilityReadingItem[]>>,
      ]);

      setMeters(Array.isArray(metersRes?.data) ? metersRes.data : []);
      setReadings(Array.isArray(readingsRes?.data) ? readingsRes.data : []);
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải dữ liệu đồng hồ điện/nước.');
    } finally {
      setLoading(false);
    }
  }, [appliedPeriod, canViewMeters, statusFilter]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const filteredReadings = useMemo(() => {
    if (typeFilter === 'ALL') return readings;
    return readings.filter((r) => r.meter?.type === typeFilter);
  }, [readings, typeFilter]);

  const handleApplyPeriod = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = periodInput.trim();
    if (!raw) {
      setPeriodError('');
      setAppliedPeriod('');
      return;
    }
    const normalized = normalizeResidentMonth(raw);
    if (!normalized) {
      setPeriodError('Định dạng kỳ không hợp lệ. Vui lòng nhập YYYY-MM (ví dụ: 2026-12) hoặc MM/YYYY.');
      return;
    }
    setPeriodError('');
    setAppliedPeriod(normalized);
  };

  if (!canViewMeters) {
    return (
      <div className="w-full max-w-6xl mx-auto space-y-5">
        <PageHeader
          accent="sky"
          eyebrow="Tiện ích căn hộ"
          title="Chỉ số Điện & Nước"
          description="Theo dõi lịch sử ghi chỉ số đồng hồ và mức tiêu thụ hàng tháng của căn hộ."
          breadcrumbs={[{ label: 'Tổng quan', to: '/resident/dashboard' }, { label: 'Điện & Nước' }]}
        />
        <AlertBanner
          type="warning"
          message="Tài khoản của bạn chưa được cấp quyền xem chỉ số đồng hồ (meters.view)."
        />
      </div>
    );
  }

  return (
    <div className="w-full max-w-6xl mx-auto space-y-5">
      <PageHeader
        accent="sky"
        eyebrow="Tiện ích căn hộ"
        title="Chỉ số Điện & Nước"
        description={`Lịch sử chốt chỉ số và mức tiêu thụ của căn hộ ${meters.find((m) => m.room?.roomNumber)?.room?.roomNumber || (user?.roomId ? `#${user.roomId}` : '')}`.trim()}
        breadcrumbs={[{ label: 'Tổng quan', to: '/resident/dashboard' }, { label: 'Điện & Nước' }]}
        actions={
          <Button variant="secondary" size="sm" onClick={() => void fetchData()}>
            Làm mới
          </Button>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void fetchData()} />}

      {loading ? (
        <LoadingSpinner text="Đang tải danh sách đồng hồ và lịch sử chỉ số..." />
      ) : (
        <>
          {/* Thẻ tóm tắt từng đồng hồ của căn hộ */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {meters.length === 0 ? (
              <div className="md:col-span-2">
                <Card>
                  <CardContent>
                    <EmptyState
                      title="Chưa có đồng hồ điện / nước gắn với căn hộ"
                      description="Vui lòng liên hệ Ban quản lý tòa nhà để kiểm tra thông tin đồng hồ của căn hộ."
                    />
                  </CardContent>
                </Card>
              </div>
            ) : (
              meters.map((m) => {
                const latest = m.readings?.[0];
                const isElectric = m.type === 'ELECTRIC';
                return (
                  <StatCard
                    key={m.id}
                    title={`${isElectric ? 'Đồng hồ Điện' : 'Đồng hồ Nước'} · ${m.meterSerial}`}
                    value={latest ? `${latest.consumption} ${m.unit}` : 'Chưa có kỳ chốt'}
                    subtitle={
                      latest
                        ? `Kỳ ${latest.period}: ${latest.previousReading} → ${latest.currentReading} · Ghi lúc ${formatResidentDateTime(latest.recordedAt)}`
                        : 'Chưa có dữ liệu ghi chỉ số nào cho đồng hồ này'
                    }
                    badge={latest ? <StatusBadge status={latest.status} /> : <Badge variant="neutral">{m.isActive ? 'Hoạt động' : 'Tạm ngưng'}</Badge>}
                    colorScheme={isElectric ? 'amber' : 'cyan'}
                  />
                );
              })
            )}
          </div>

          {/* Bộ lọc lịch sử chỉ số */}
          <Card>
            <CardHeader>
              <CardTitle>Lịch sử ghi chỉ số ({filteredReadings.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={handleApplyPeriod} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                <div>
                  <label htmlFor="meter-type-filter" className="block text-xs font-semibold text-slate-600 mb-1">
                    Loại đồng hồ
                  </label>
                  <select
                    id="meter-type-filter"
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value as 'ALL' | 'ELECTRIC' | 'WATER')}
                    className="w-full min-h-[44px] sm:min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-sky-500 outline-none"
                  >
                    <option value="ALL">Tất cả</option>
                    <option value="ELECTRIC">Điện (kWh)</option>
                    <option value="WATER">Nước (m³)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="meter-status-filter" className="block text-xs font-semibold text-slate-600 mb-1">
                    Trạng thái
                  </label>
                  <select
                    id="meter-status-filter"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="w-full min-h-[44px] sm:min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-sky-500 outline-none"
                  >
                    <option value="ALL">Tất cả trạng thái</option>
                    <option value="APPROVED">Đã duyệt</option>
                    <option value="PENDING_APPROVAL">Chờ duyệt</option>
                    <option value="REJECTED">Từ chối</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="meter-period-input" className="block text-xs font-semibold text-slate-600 mb-1">
                    Kỳ tính phí (YYYY-MM)
                  </label>
                  <input
                    id="meter-period-input"
                    type="text"
                    value={periodInput}
                    onChange={(e) => setPeriodInput(e.target.value)}
                    placeholder="VD: 2026-12 hoặc 12/2026"
                    className="w-full min-h-[44px] sm:min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-sky-500 outline-none"
                  />
                </div>

                <div className="flex gap-2">
                  <Button type="submit" variant="primary" size="sm" className="flex-1 min-h-[44px] sm:min-h-[40px]">
                    Lọc
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="min-h-[44px] sm:min-h-[40px]"
                    onClick={() => {
                      setTypeFilter('ALL');
                      setStatusFilter('ALL');
                      setPeriodInput('');
                      setAppliedPeriod('');
                      setPeriodError('');
                    }}
                  >
                    Xóa
                  </Button>
                </div>
              </form>

              {periodError && <AlertBanner type="error" message={periodError} onClose={() => setPeriodError('')} />}

              {filteredReadings.length === 0 ? (
                <EmptyState
                  title="Chưa có lịch sử ghi chỉ số"
                  description={
                    appliedPeriod || typeFilter !== 'ALL' || statusFilter !== 'ALL'
                      ? 'Không tìm thấy bản ghi phù hợp với bộ lọc hiện tại.'
                      : 'Khi nhân viên kỹ thuật ghi nhận chỉ số điện/nước cho căn hộ, dữ liệu sẽ hiển thị tại đây.'
                  }
                />
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-sm text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                          <th className="py-2.5 px-3">Kỳ</th>
                          <th className="py-2.5 px-3">Loại & Mã đồng hồ</th>
                          <th className="py-2.5 px-3 text-right">Chỉ số cũ</th>
                          <th className="py-2.5 px-3 text-right">Chỉ số mới</th>
                          <th className="py-2.5 px-3 text-right">Tiêu thụ</th>
                          <th className="py-2.5 px-3">Ngày ghi</th>
                          <th className="py-2.5 px-3">Trạng thái</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredReadings.map((r) => (
                          <tr key={r.id} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-3 font-semibold text-slate-900">{r.period}</td>
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-2">
                                <Badge variant={r.meter?.type === 'ELECTRIC' ? 'warning' : 'sky'}>
                                  {r.meter?.type === 'ELECTRIC' ? 'Điện' : 'Nước'}
                                </Badge>
                                <span className="font-mono text-xs text-slate-700">{r.meter?.meterSerial}</span>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-slate-600">{r.previousReading}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-slate-900">{r.currentReading}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums font-bold text-sky-700">
                              {r.consumption} {r.meter?.unit}
                            </td>
                            <td className="py-2.5 px-3 text-xs text-slate-500">{formatResidentDateTime(r.recordedAt)}</td>
                            <td className="py-2.5 px-3"><StatusBadge status={r.status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Card List */}
                  <div className="md:hidden space-y-3">
                    {filteredReadings.map((r) => (
                      <div key={r.id} className="rounded-xl border border-slate-200 p-3.5 space-y-2 bg-white">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Badge variant={r.meter?.type === 'ELECTRIC' ? 'warning' : 'sky'}>
                              {r.meter?.type === 'ELECTRIC' ? 'Điện' : 'Nước'}
                            </Badge>
                            <span className="font-bold text-slate-900 text-sm">Kỳ {r.period}</span>
                          </div>
                          <StatusBadge status={r.status} />
                        </div>
                        <p className="font-mono text-xs text-slate-500">Mã đồng hồ: {r.meter?.meterSerial}</p>
                        <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
                          <div>
                            <span className="text-slate-500">Cũ</span>
                            <p className="font-semibold text-slate-700 tabular-nums">{r.previousReading}</p>
                          </div>
                          <div>
                            <span className="text-slate-500">Mới</span>
                            <p className="font-semibold text-slate-900 tabular-nums">{r.currentReading}</p>
                          </div>
                          <div>
                            <span className="text-slate-500">Tiêu thụ</span>
                            <p className="font-bold text-sky-700 tabular-nums">
                              {r.consumption} {r.meter?.unit}
                            </p>
                          </div>
                        </div>
                        <p className="text-[11px] text-slate-400">Ghi lúc: {formatResidentDateTime(r.recordedAt)}</p>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
};

export default ResidentMetersPage;
