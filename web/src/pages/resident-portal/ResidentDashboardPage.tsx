// =========================================================================
// TRANG TỔNG QUAN CƯ DÂN (RESIDENT PERSONAL DASHBOARD)
// Hiển thị dữ liệu thực tế cô lập theo cư dân & căn hộ đang đăng nhập.
// =========================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope } from '../../utils/auth';
import {
  RESIDENT_INVOICE_STATUS_LABELS,
  ResidentInvoice,
  ResidentNotice,
  ResidentPaymentRecord,
  ResidentTicket,
  computeResidentRemainingAmount,
  formatResidentDate,
  formatResidentDateTime,
  formatResidentMoney,
  getResidentInvoiceDueInfo,
} from '../../utils/residentPortal';
import {
  AlertBanner,
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  LoadingSpinner,
  StatCard,
  StatusBadge,
} from '../../components/common';

interface MeterSummaryItem {
  id: number;
  meterSerial: string;
  type: 'ELECTRIC' | 'WATER';
  unit: string;
  isActive: boolean;
  readings?: Array<{
    id: number;
    period: string;
    previousReading: string | number;
    currentReading: string | number;
    consumption: string | number;
    status: string;
    recordedAt: string;
  }>;
}

interface BuildingDocumentItem {
  id: number;
  title: string;
  category?: string;
  publishedAt?: string | null;
  createdAt: string;
}

interface PaymentWithInvoice extends ResidentPaymentRecord {
  invoiceMonth: string;
  invoiceId: number;
}

const TICKET_ACTIVE_STATUSES = new Set(['PENDING', 'ASSIGNED', 'IN_PROGRESS']);

const QUICK_SERVICES = [
  {
    to: '/resident/invoices',
    title: 'Hóa đơn & Thanh toán',
    desc: 'Xem phí hàng tháng & mã VietQR',
    accent: 'border-sky-200/80 hover:border-sky-400 bg-sky-50/40',
    iconBg: 'bg-sky-100 text-sky-700',
  },
  {
    to: '/resident/meters',
    title: 'Chỉ số Điện & Nước',
    desc: 'Lịch sử chốt số & sản lượng tiêu thụ',
    accent: 'border-cyan-200/80 hover:border-cyan-400 bg-cyan-50/40',
    iconBg: 'bg-cyan-100 text-cyan-700',
  },
  {
    to: '/resident/tickets',
    title: 'Báo hỏng & Sửa chữa',
    desc: 'Gửi yêu cầu & theo dõi kỹ thuật viên',
    accent: 'border-amber-200/80 hover:border-amber-400 bg-amber-50/40',
    iconBg: 'bg-amber-100 text-amber-700',
  },
  {
    to: '/resident/apartment',
    title: 'Căn hộ, Hộ khẩu & Xe',
    desc: 'Thành viên gia đình & phương tiện',
    accent: 'border-blue-200/80 hover:border-blue-400 bg-blue-50/40',
    iconBg: 'bg-blue-100 text-blue-700',
  },
  {
    to: '/resident/documents',
    title: 'Tài liệu & Nội quy',
    desc: 'Quy định chung cư & biểu mẫu',
    accent: 'border-slate-200/90 hover:border-slate-400 bg-slate-50/70',
    iconBg: 'bg-slate-200/70 text-slate-700',
  },
  {
    to: '/resident/emergency',
    title: 'Khẩn cấp (SOS / Cháy)',
    desc: 'Báo động nhanh cho trực ban an ninh',
    accent: 'border-rose-200/80 hover:border-rose-400 bg-rose-50/50',
    iconBg: 'bg-rose-100 text-rose-700',
  },
];

export const ResidentDashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const { user, hasPermission } = useAuth();
  const canViewMeters = hasPermission('meters.view');
  const isMountedRef = useRef(true);

  const [loading, setLoading] = useState(true);
  const [partialError, setPartialError] = useState('');
  const [roomDetail, setRoomDetail] = useState<{ roomNumber?: string; floor?: number; area?: string | number } | null>(null);
  const [membersCount, setMembersCount] = useState<number>(0);
  const [vehiclesCount, setVehiclesCount] = useState<number>(0);
  const [invoices, setInvoices] = useState<ResidentInvoice[]>([]);
  const [meters, setMeters] = useState<MeterSummaryItem[]>([]);
  const [tickets, setTickets] = useState<ResidentTicket[]>([]);
  const [notices, setNotices] = useState<ResidentNotice[]>([]);
  const [documents, setDocuments] = useState<BuildingDocumentItem[]>([]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setPartialError('');

    const requests: Array<{ key: string; promise: Promise<unknown> }> = [
      { key: 'households', promise: axiosClient.get(API_ENDPOINTS.HOUSEHOLDS.LIST) },
      { key: 'vehicles', promise: axiosClient.get(API_ENDPOINTS.VEHICLES.LIST) },
      { key: 'invoices', promise: axiosClient.get(`${API_ENDPOINTS.INVOICES.MY_INVOICE}?page=1&limit=5`) },
      { key: 'tickets', promise: axiosClient.get(`${API_ENDPOINTS.TICKETS.MY_TICKETS}?page=1&limit=5`) },
      { key: 'notices', promise: axiosClient.get(`${API_ENDPOINTS.NOTIFICATIONS.LIST}?page=1&limit=5`) },
      { key: 'documents', promise: axiosClient.get(`${API_ENDPOINTS.DOCUMENTS.LIST}?page=1&limit=4`) },
    ];

    if (user?.roomId) {
      requests.push({ key: 'room', promise: axiosClient.get(API_ENDPOINTS.ROOMS.DETAIL(user.roomId)) });
    }
    if (canViewMeters) {
      requests.push({ key: 'meters', promise: axiosClient.get(API_ENDPOINTS.METERS.LIST) });
    }

    const settled = await Promise.allSettled(requests.map((r) => r.promise));
    if (!isMountedRef.current) return;

    let failedCount = 0;
    requests.forEach((req, idx) => {
      const result = settled[idx];
      if (result.status !== 'fulfilled') {
        failedCount += 1;
        return;
      }
      const env = result.value as ApiEnvelope<any>;
      switch (req.key) {
        case 'room':
          setRoomDetail(env?.data ?? null);
          break;
        case 'households':
          setMembersCount(Array.isArray(env?.data) ? env.data.length : 0);
          break;
        case 'vehicles':
          setVehiclesCount(Array.isArray(env?.data) ? env.data.length : 0);
          break;
        case 'invoices':
          setInvoices(Array.isArray(env?.data) ? env.data : []);
          break;
        case 'meters':
          setMeters(Array.isArray(env?.data) ? env.data : []);
          break;
        case 'tickets':
          setTickets(Array.isArray(env?.data) ? env.data : []);
          break;
        case 'notices':
          setNotices(Array.isArray(env?.data) ? env.data : []);
          break;
        case 'documents':
          setDocuments(Array.isArray(env?.data) ? env.data : []);
          break;
        default:
          break;
      }
    });

    if (failedCount === requests.length) {
      setPartialError('Không thể tải dữ liệu tổng quan căn hộ từ máy chủ. Vui lòng thử lại.');
    } else if (failedCount > 0) {
      setPartialError(`Một số mục tạm thời chưa tải được (${failedCount}/${requests.length}). Các mục còn lại vẫn cập nhật đầy đủ.`);
    }
    setLoading(false);
  }, [canViewMeters, user?.roomId]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const outstandingSummary = useMemo(() => {
    let totalRemaining = 0;
    let unpaidInvoices = 0;
    for (const inv of invoices) {
      if (inv.status !== 'PAID') {
        const rem = Number(computeResidentRemainingAmount(inv.totalAmount, inv.paidAmount) ?? 0);
        if (rem > 0) {
          totalRemaining += rem;
          unpaidInvoices += 1;
        }
      }
    }
    return { totalRemaining, unpaidInvoices };
  }, [invoices]);

  const latestInvoice = invoices[0] ?? null;
  const latestInvoiceDue = latestInvoice ? getResidentInvoiceDueInfo(latestInvoice) : null;

  const recentPayments = useMemo<PaymentWithInvoice[]>(() => {
    const items: PaymentWithInvoice[] = [];
    for (const inv of invoices) {
      if (Array.isArray(inv.payments)) {
        for (const p of inv.payments) {
          items.push({ ...p, invoiceMonth: inv.month, invoiceId: inv.id });
        }
      }
    }
    return items
      .sort((a, b) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime())
      .slice(0, 4);
  }, [invoices]);

  const activeTicketCount = useMemo(
    () => tickets.filter((t) => TICKET_ACTIVE_STATUSES.has(t.status)).length,
    [tickets]
  );

  const roomLabel =
    roomDetail?.roomNumber || (user?.roomId ? `#${user.roomId}` : 'Chưa gán căn hộ');

  return (
    <div className="w-full max-w-6xl mx-auto space-y-5">
      {/* Banner chào mừng cư dân (Sky/Cyan identity) */}
      <section className="rounded-2xl bg-gradient-to-br from-sky-600 via-sky-500 to-cyan-500 text-white p-5 sm:p-6 shadow-md">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-white/20 text-[11px] font-semibold tracking-wide uppercase">
              Cổng cư dân · Phòng {roomLabel}
            </span>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
              Xin chào, {user?.fullName || user?.username || 'Cư dân'}!
            </h1>
            <p className="text-xs sm:text-sm text-sky-50/95">
              {roomDetail?.floor ? `Tầng ${roomDetail.floor}` : ''}
              {roomDetail?.area ? ` · Diện tích ${roomDetail.area} m²` : ''}
              {roomDetail?.floor || roomDetail?.area ? ' · ' : ''}
              {membersCount} thành viên hộ gia đình · {vehiclesCount} phương tiện đã đăng ký
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <Link
              to="/resident/invoices"
              className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-xl bg-white text-sky-700 hover:bg-sky-50 text-sm font-bold shadow-sm transition"
            >
              Xem & thanh toán hóa đơn
            </Link>
            <Link
              to="/resident/tickets"
              className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-xl bg-sky-700/40 hover:bg-sky-700/60 border border-white/30 text-white text-sm font-semibold transition"
            >
              Báo sự cố
            </Link>
          </div>
        </div>
      </section>

      {partialError && (
        <AlertBanner type="warning" message={partialError} onClose={() => setPartialError('')} />
      )}

      {loading ? (
        <LoadingSpinner text="Đang tải tổng quan căn hộ của bạn..." />
      ) : (
        <>
          {/* 4 KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <StatCard
              title="Công nợ hiện tại"
              value={formatResidentMoney(outstandingSummary.totalRemaining)}
              subtitle={
                outstandingSummary.unpaidInvoices > 0
                  ? `${outstandingSummary.unpaidInvoices} hóa đơn chưa tất toán`
                  : 'Không có nợ quá hạn trong 5 kỳ gần nhất'
              }
              colorScheme={outstandingSummary.totalRemaining > 0 ? 'rose' : 'emerald'}
            />
            <StatCard
              title="Hóa đơn kỳ mới nhất"
              value={latestInvoice ? formatResidentMoney(latestInvoice.totalAmount) : 'Chưa có'}
              subtitle={
                latestInvoice
                  ? `Kỳ ${latestInvoice.month} · ${RESIDENT_INVOICE_STATUS_LABELS[latestInvoice.status] || latestInvoice.status}`
                  : 'Ban quản lý chưa phát hành hóa đơn'
              }
              colorScheme="sky"
            />
            <StatCard
              title="Yêu cầu đang xử lý"
              value={activeTicketCount}
              subtitle={`Tổng ${tickets.length} phiếu gần nhất`}
              colorScheme={activeTicketCount > 0 ? 'amber' : 'teal'}
            />
            <StatCard
              title="Căn hộ & Hộ khẩu"
              value={`P.${roomLabel}`}
              subtitle={`${membersCount} thành viên · ${vehiclesCount} xe`}
              colorScheme="cyan"
            />
          </div>

          {/* Tiện ích nhanh (mobile-first cards) */}
          <section aria-label="Dịch vụ cư dân nhanh" className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Tiện ích & Dịch vụ nhanh</h2>
              <button
                type="button"
                onClick={() => void loadDashboard()}
                className="text-xs font-semibold text-sky-700 hover:text-sky-800 min-h-[36px] px-2 cursor-pointer"
              >
                Làm mới số liệu
              </button>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {QUICK_SERVICES.filter((s) => s.to !== '/resident/meters' || canViewMeters).map((svc) => (
                <Link
                  key={svc.to}
                  to={svc.to}
                  className={`min-h-[72px] rounded-2xl border p-3.5 transition flex items-start gap-3 shadow-xs ${svc.accent}`}
                >
                  <span className={`w-9 h-9 rounded-xl shrink-0 flex items-center justify-center text-xs font-bold ${svc.iconBg}`} aria-hidden="true">
                    →
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 leading-snug">{svc.title}</p>
                    <p className="text-xs text-slate-600 mt-0.5 leading-snug">{svc.desc}</p>
                  </div>
                </Link>
              ))}
            </div>
          </section>

          {/* Hóa đơn hiện tại & Thanh toán gần đây + Điện / Nước */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
                <CardTitle>Hóa đơn & Thanh toán gần đây</CardTitle>
                <Link to="/resident/invoices" className="text-xs font-semibold text-sky-700 hover:underline shrink-0">
                  Xem tất cả →
                </Link>
              </CardHeader>
              <CardContent className="space-y-4">
                {!latestInvoice ? (
                  <EmptyState
                    title="Chưa có hóa đơn phát hành"
                    description="Khi Ban quản lý phát hành hóa đơn tháng cho căn hộ, thông tin sẽ hiển thị tại đây."
                  />
                ) : (
                  <div
                    className={`rounded-xl border p-4 space-y-2 ${
                      latestInvoiceDue?.isAlert
                        ? 'border-rose-300 bg-rose-50/50'
                        : 'border-sky-200 bg-sky-50/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-sm font-bold text-slate-900">Hóa đơn kỳ {latestInvoice.month}</span>
                      <Badge
                        variant={
                          latestInvoiceDue?.isAlert
                            ? 'danger'
                            : latestInvoice.status === 'PAID'
                              ? 'success'
                              : latestInvoice.status === 'PARTIALLY_PAID'
                                ? 'sky'
                                : 'warning'
                        }
                      >
                        {RESIDENT_INVOICE_STATUS_LABELS[latestInvoice.status] || latestInvoice.status}
                      </Badge>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <span className="text-slate-500">Tổng tiền</span>
                        <p className="font-bold text-slate-900 text-sm tabular-nums">
                          {formatResidentMoney(latestInvoice.totalAmount)}
                        </p>
                      </div>
                      <div>
                        <span className="text-slate-500">Còn thiếu</span>
                        {(() => {
                          const remStr = computeResidentRemainingAmount(latestInvoice.totalAmount, latestInvoice.paidAmount);
                          const remNum = Number(remStr ?? 0);
                          return (
                            <p className={`font-bold text-sm tabular-nums ${remNum > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                              {formatResidentMoney(remStr ?? 0)}
                            </p>
                          );
                        })()}
                      </div>
                    </div>
                    {latestInvoice.dueDate && (
                      <p className="text-xs text-slate-600">
                        Hạn thanh toán: <strong>{formatResidentDate(latestInvoice.dueDate)}</strong>
                      </p>
                    )}
                  </div>
                )}

                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Giao dịch thanh toán gần nhất
                  </h3>
                  {recentPayments.length === 0 ? (
                    <p className="text-xs text-slate-500">Chưa có giao dịch thanh toán nào được ghi nhận.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100 border border-slate-100 rounded-xl overflow-hidden">
                      {recentPayments.map((p) => (
                        <li key={p.id} className="p-3 flex items-center justify-between gap-2 text-xs bg-white">
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate">
                              Thanh toán kỳ {p.invoiceMonth} · {p.paymentMethod}
                            </p>
                            <p className="text-slate-500">{formatResidentDateTime(p.paidAt)}</p>
                          </div>
                          <span className="font-bold text-emerald-700 tabular-nums shrink-0">
                            +{formatResidentMoney(p.amount)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
                <CardTitle>Chỉ số Điện & Nước căn hộ</CardTitle>
                {canViewMeters && (
                  <Link to="/resident/meters" className="text-xs font-semibold text-sky-700 hover:underline shrink-0">
                    Lịch sử chi tiết →
                  </Link>
                )}
              </CardHeader>
              <CardContent>
                {!canViewMeters ? (
                  <EmptyState
                    title="Chưa được cấp quyền xem đồng hồ"
                    description="Vui lòng liên hệ Ban quản lý tòa nhà nếu cần xem lịch sử chỉ số điện/nước."
                  />
                ) : meters.length === 0 ? (
                  <EmptyState
                    title="Chưa có đồng hồ gắn với căn hộ"
                    description="Khi Ban quản lý cấu hình đồng hồ điện/nước cho căn hộ của bạn, chỉ số mới nhất sẽ hiển thị tại đây."
                  />
                ) : (
                  <div className="space-y-3">
                    {meters.map((m) => {
                      const latest = m.readings?.[0];
                      const isElectric = m.type === 'ELECTRIC';
                      return (
                        <div
                          key={m.id}
                          className={`rounded-xl border p-4 space-y-2 ${
                            isElectric ? 'border-amber-200/80 bg-amber-50/40' : 'border-cyan-200/80 bg-cyan-50/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                                {isElectric ? 'Đồng hồ Điện' : 'Đồng hồ Nước'}
                              </span>
                              <p className="text-sm font-mono font-bold text-slate-900">{m.meterSerial}</p>
                            </div>
                            <Badge variant={isElectric ? 'warning' : 'sky'}>{m.unit}</Badge>
                          </div>
                          {latest ? (
                            <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
                              <div>
                                <span className="text-slate-500">Kỳ {latest.period}</span>
                                <p className="font-semibold text-slate-800 tabular-nums">
                                  {latest.previousReading} → {latest.currentReading}
                                </p>
                              </div>
                              <div>
                                <span className="text-slate-500">Tiêu thụ</span>
                                <p className="font-bold text-slate-900 tabular-nums">
                                  {latest.consumption} {m.unit}
                                </p>
                              </div>
                              <div className="flex flex-col items-end justify-center">
                                <StatusBadge status={latest.status} />
                              </div>
                            </div>
                          ) : (
                            <p className="text-xs text-slate-500">Chưa có kỳ chốt chỉ số nào cho đồng hồ này.</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Yêu cầu sửa chữa + Bảng tin & Tài liệu */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
                <CardTitle>Sự cố & Yêu cầu của tôi</CardTitle>
                <Link to="/resident/tickets" className="text-xs font-semibold text-sky-700 hover:underline shrink-0">
                  Mở danh sách →
                </Link>
              </CardHeader>
              <CardContent>
                {tickets.length === 0 ? (
                  <EmptyState
                    title="Chưa có yêu cầu sửa chữa nào"
                    description="Bạn có thể gửi báo hỏng thiết bị hoặc phản ánh kỹ thuật bất cứ lúc nào."
                    actionLabel="Gửi yêu cầu mới"
                    onAction={() => navigate('/resident/tickets')}
                  />
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {tickets.map((t) => (
                      <li key={t.id} className="py-3 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            #{t.id} · {t.category}
                          </p>
                          <p className="text-xs text-slate-600 line-clamp-1 mt-0.5">{t.description}</p>
                          <p className="text-[11px] text-slate-400 mt-0.5">{formatResidentDateTime(t.createdAt)}</p>
                        </div>
                        <StatusBadge status={t.status} />
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
                <CardTitle>Thông báo & Tài liệu tòa nhà</CardTitle>
                <Link to="/resident/notifications" className="text-xs font-semibold text-sky-700 hover:underline shrink-0">
                  Bảng tin →
                </Link>
              </CardHeader>
              <CardContent className="space-y-4">
                {notices.length === 0 ? (
                  <EmptyState
                    title="Chưa có thông báo mới"
                    description="Thông báo từ Ban quản lý sẽ hiển thị tại đây."
                  />
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {notices.slice(0, 3).map((n) => (
                      <li key={n.id} className="py-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-semibold text-slate-900 line-clamp-1">{n.title}</p>
                          {n.isRead === false && <Badge variant="sky">Mới</Badge>}
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">{formatResidentDateTime(n.createdAt)}</p>
                      </li>
                    ))}
                  </ul>
                )}

                {documents.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Tài liệu & Hoạt động tòa nhà
                      </h3>
                      <Link to="/resident/documents" className="text-xs font-semibold text-sky-700 hover:underline">
                        Tất cả →
                      </Link>
                    </div>
                    <ul className="space-y-1.5">
                      {documents.slice(0, 3).map((d) => (
                        <li key={d.id} className="text-xs flex items-center justify-between gap-2">
                          <span className="text-slate-700 truncate font-medium">{d.title}</span>
                          <span className="text-slate-400 shrink-0">
                            {formatResidentDate(d.publishedAt || d.createdAt)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
};

export default ResidentDashboardPage;
