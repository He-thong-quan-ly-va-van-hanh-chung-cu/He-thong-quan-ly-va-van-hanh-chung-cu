import React, { useCallback, useEffect, useRef, useState } from 'react';
import axiosClient from '../api/axiosClient';
import { API_ENDPOINTS } from '../api/endpoints';
import { useAuth } from '../contexts/AuthContext';
import { useRealtime } from '../contexts/RealtimeContext';
import { ApiEnvelope } from '../utils/auth';
import { formatResidentDateTime } from '../utils/residentPortal';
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
  Modal,
  Pagination,
} from '../components/common';

type EmergencyType = 'SOS' | 'FIRE_ALARM';
type EmergencyStatus = 'ACTIVE' | 'ACKNOWLEDGED' | 'RESPONDING' | 'RESOLVED' | 'FALSE_ALARM';

interface StaffEmergencyAlertRecord {
  id: number;
  type: EmergencyType;
  status: EmergencyStatus;
  roomId: number | null;
  room?: { id: number; roomNumber: string; floor?: number } | null;
  locationNote: string | null;
  message: string | null;
  triggeredById: number;
  triggeredBy?: { id: number; fullName: string; phone?: string | null } | null;
  acknowledgedBy?: { id: number; fullName: string } | null;
  resolvedBy?: { id: number; fullName: string } | null;
  resolutionNote: string | null;
  createdAt: string;
  acknowledgedAt: string | null;
  respondingAt: string | null;
  resolvedAt: string | null;
}

const STATUS_LABEL: Record<EmergencyStatus, string> = {
  ACTIVE: 'Chưa tiếp nhận',
  ACKNOWLEDGED: 'Đã tiếp nhận',
  RESPONDING: 'Đang xử lý',
  RESOLVED: 'Đã giải quyết',
  FALSE_ALARM: 'Báo nhầm',
};

const STATUS_VARIANT: Record<EmergencyStatus, 'warning' | 'info' | 'primary' | 'success' | 'neutral'> = {
  ACTIVE: 'warning',
  ACKNOWLEDGED: 'info',
  RESPONDING: 'primary',
  RESOLVED: 'success',
  FALSE_ALARM: 'neutral',
};

function formatElapsed(createdAt: string, nowMs: number): string {
  const start = new Date(createdAt).getTime();
  if (Number.isNaN(start)) return '—';
  const diffSec = Math.max(0, Math.floor((nowMs - start) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  if (mins >= 60) {
    const hours = Math.floor(mins / 60);
    return `${hours}g ${mins % 60}p ${secs}s`;
  }
  return `${mins}p ${String(secs).padStart(2, '0')}s`;
}

export const EmergencyCenterPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const { connected, activeEmergencies, soundEnabled, setSoundEnabled, refreshActiveEmergencies } = useRealtime();
  const isMountedRef = useRef(true);
  const seqRef = useRef(0);

  const canAck = hasPermission('emergency.acknowledge');
  const canRespond = hasPermission('emergency.respond');
  const canResolve = hasPermission('emergency.resolve');

  const [tab, setTab] = useState<'active' | 'history'>('active');
  const [alerts, setAlerts] = useState<StaffEmergencyAlertRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyId, setBusyId] = useState<number | null>(null);

  const [resolveTarget, setResolveTarget] = useState<{
    alert: StaffEmergencyAlertRecord;
    mode: 'RESOLVED' | 'FALSE_ALARM';
  } | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const [resolveError, setResolveError] = useState('');
  const [resolveSubmitting, setResolveSubmitting] = useState(false);

  const fetchAlerts = useCallback(async (targetPage: number, currentTab: 'active' | 'history', silent = false) => {
    const seq = ++seqRef.current;
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const qs = new URLSearchParams();
      qs.set('page', String(targetPage));
      qs.set('limit', '20');
      if (currentTab === 'active') {
        qs.set('activeOnly', 'true');
      }
      const res = (await axiosClient.get(
        `${API_ENDPOINTS.EMERGENCY.LIST}?${qs.toString()}`
      )) as unknown as ApiEnvelope<StaffEmergencyAlertRecord[]>;
      if (seq !== seqRef.current || !isMountedRef.current) return;
      setAlerts(Array.isArray(res?.data) ? res.data : []);
      setPage(res?.pagination?.page ?? targetPage);
      setTotal(res?.pagination?.total ?? 0);
      setTotalPages(Math.max(1, res?.pagination?.totalPages ?? 1));
    } catch (err: unknown) {
      if (seq !== seqRef.current || !isMountedRef.current || silent) return;
      setError((err as { message?: string })?.message || 'Không thể tải danh sách cảnh báo khẩn cấp.');
    } finally {
      if (seq === seqRef.current && isMountedRef.current && !silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    const tick = setInterval(() => {
      if (isMountedRef.current) setNowMs(Date.now());
    }, 1000);
    return () => {
      isMountedRef.current = false;
      clearInterval(tick);
    };
  }, []);

  useEffect(() => {
    void fetchAlerts(page, tab);
  }, [fetchAlerts, page, tab]);

  // Đồng bộ lại danh sách khi nhận tín hiệu realtime mới/cập nhật
  const liveSignature = activeEmergencies.map((a) => `${a.id}:${a.status}:${a.updatedAt}`).join('|');
  useEffect(() => {
    if (tab === 'active') {
      void fetchAlerts(page, 'active', true);
    }
  }, [liveSignature, tab, page, fetchAlerts]);

  const handleAction = async (alertId: number, action: 'acknowledge' | 'respond') => {
    if (busyId !== null) return;
    setBusyId(alertId);
    setNotice(null);
    try {
      const endpoint =
        action === 'acknowledge'
          ? API_ENDPOINTS.EMERGENCY.ACKNOWLEDGE(alertId)
          : API_ENDPOINTS.EMERGENCY.RESPOND(alertId);
      await axiosClient.patch(endpoint, {});
      if (!isMountedRef.current) return;
      setNotice({
        type: 'success',
        text:
          action === 'acknowledge'
            ? `Đã xác nhận tiếp nhận cảnh báo #${alertId}.`
            : `Đã chuyển cảnh báo #${alertId} sang trạng thái Đang xử lý.`,
      });
      await Promise.all([fetchAlerts(page, tab, true), refreshActiveEmergencies()]);
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      setNotice({
        type: 'error',
        text: (err as { message?: string })?.message || 'Thao tác cảnh báo thất bại.',
      });
    } finally {
      if (isMountedRef.current) setBusyId(null);
    }
  };

  const openResolveModal = (alert: StaffEmergencyAlertRecord, mode: 'RESOLVED' | 'FALSE_ALARM') => {
    setResolveTarget({ alert, mode });
    setResolutionNote('');
    setResolveError('');
  };

  const handleConfirmResolve = async () => {
    if (!resolveTarget || resolveSubmitting) return;
    const trimmed = resolutionNote.trim();
    if (resolveTarget.mode === 'FALSE_ALARM' && trimmed.length < 5) {
      setResolveError('Đánh dấu báo nhầm (FALSE_ALARM) bắt buộc nhập lý do xác minh tối thiểu 5 ký tự.');
      return;
    }

    setResolveSubmitting(true);
    setResolveError('');
    try {
      await axiosClient.patch(API_ENDPOINTS.EMERGENCY.RESOLVE(resolveTarget.alert.id), {
        status: resolveTarget.mode,
        resolutionNote: trimmed || undefined,
      });
      if (!isMountedRef.current) return;
      const doneId = resolveTarget.alert.id;
      const doneMode = resolveTarget.mode;
      setResolveTarget(null);
      setNotice({
        type: 'success',
        text:
          doneMode === 'FALSE_ALARM'
            ? `Đã đóng cảnh báo #${doneId} (Báo nhầm kèm lý do xác minh).`
            : `Đã hoàn tất xử lý cảnh báo #${doneId}.`,
      });
      await Promise.all([fetchAlerts(page, tab, true), refreshActiveEmergencies()]);
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      setResolveError((err as { message?: string })?.message || 'Không thể kết thúc cảnh báo.');
    } finally {
      if (isMountedRef.current) setResolveSubmitting(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <FeatureHeader
        accent="rose"
        eyebrow="Trực ban & An toàn"
        title="Trung tâm Cảnh báo Khẩn cấp"
        description="Tiếp nhận, điều phối và theo dõi lịch sử cảnh báo SOS / Báo cháy nội bộ theo thời gian thực"
      />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs sm:text-sm text-red-900">
        <div>
          <strong>Lưu ý:</strong> Hệ thống KHÔNG tự động gọi 114 / 113 / 115 hoặc tủ báo cháy vật lý. Luôn phối hợp trực tiếp với lực lượng chức năng khi xảy ra sự cố nghiêm trọng.
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <span
            className={`px-2.5 py-1 rounded-full text-xs font-bold border ${
              connected
                ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                : 'bg-amber-100 text-amber-800 border-amber-300'
            }`}
          >
            {connected ? 'Realtime: Đã kết nối' : 'Realtime: Đang kết nối lại'}
          </span>
          <Button
            variant={soundEnabled ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setSoundEnabled(!soundEnabled)}
          >
            {soundEnabled ? 'Âm báo: Bật' : 'Âm báo: Tắt'}
          </Button>
        </div>
      </div>

      {notice && (
        <AlertBanner
          type={notice.type}
          message={notice.text}
          onClose={() => setNotice(null)}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'active'}
            onClick={() => {
              setTab('active');
              setPage(1);
            }}
            className={`px-4 py-2 rounded-lg text-sm font-semibold min-h-[44px] border cursor-pointer ${
              tab === 'active'
                ? 'bg-red-600 text-white border-red-600'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            Đang hoạt động ({activeEmergencies.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'history'}
            onClick={() => {
              setTab('history');
              setPage(1);
            }}
            className={`px-4 py-2 rounded-lg text-sm font-semibold min-h-[44px] border cursor-pointer ${
              tab === 'history'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            Lịch sử tất cả
          </button>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void fetchAlerts(page, tab)}>
          Làm mới dữ liệu
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            {tab === 'active' ? 'Hàng đợi cảnh báo đang hoạt động' : `Lịch sử cảnh báo (${total})`}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {error && <AlertBanner type="error" message={error} />}
          {loading ? (
            <div className="py-10 flex justify-center">
              <LoadingSpinner size="lg" text="Đang tải danh sách cảnh báo..." />
            </div>
          ) : alerts.length === 0 ? (
            <EmptyState
              title={tab === 'active' ? 'Hiện không có cảnh báo đang hoạt động' : 'Chưa có dữ liệu cảnh báo'}
              description={
                tab === 'active'
                  ? 'Hệ thống sẽ tự động hiển thị biểu ngữ đỏ và âm báo (nếu bật) ngay khi có tín hiệu mới.'
                  : 'Mọi cảnh báo SOS và Báo cháy sẽ được lưu trữ vĩnh viễn tại đây (không cho phép xóa).'
              }
            />
          ) : (
            <div className="space-y-4">
              {alerts.map((alert) => {
                const isFire = alert.type === 'FIRE_ALARM';
                const isActive = alert.status === 'ACTIVE';
                const isClosed = alert.status === 'RESOLVED' || alert.status === 'FALSE_ALARM';
                return (
                  <div
                    key={alert.id}
                    className={`rounded-xl border-2 p-4 space-y-3 ${
                      isActive
                        ? isFire
                          ? 'border-red-500 bg-red-50/70'
                          : 'border-amber-500 bg-amber-50/70'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold ${
                              isFire ? 'bg-red-600 text-white' : 'bg-amber-600 text-white'
                            }`}
                          >
                            {isFire ? 'BÁO CHÁY' : 'SOS'}
                          </span>
                          <span className="font-bold text-slate-900">
                            #{alert.id} ·{' '}
                            {alert.room?.roomNumber
                              ? `Phòng ${alert.room.roomNumber} (Tầng ${alert.room.floor ?? '?'})`
                              : 'Khu vực chung'}
                          </span>
                          {isActive && (
                            <span className="px-2 py-0.5 rounded-md bg-red-900 text-white text-xs font-mono font-bold">
                              Chờ: {formatElapsed(alert.createdAt, nowMs)}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-600">
                          Người phát: <strong>{alert.triggeredBy?.fullName || `Cư dân #${alert.triggeredById}`}</strong>
                          {alert.triggeredBy?.phone && (
                            <>
                              {' · '}
                              <a href={`tel:${alert.triggeredBy.phone}`} className="text-blue-700 font-semibold">
                                {alert.triggeredBy.phone}
                              </a>
                            </>
                          )}
                          {' · '}Lúc: {formatResidentDateTime(alert.createdAt)}
                        </div>
                      </div>
                      <Badge variant={STATUS_VARIANT[alert.status]} dot>
                        {STATUS_LABEL[alert.status] || alert.status}
                      </Badge>
                    </div>

                    {(alert.locationNote || alert.message) && (
                      <div className="text-sm text-slate-800 bg-white/80 rounded-lg border border-slate-200 px-3 py-2 space-y-1">
                        {alert.locationNote && <div>Vị trí cụ thể: <strong>{alert.locationNote}</strong></div>}
                        {alert.message && <div>Nội dung: {alert.message}</div>}
                      </div>
                    )}

                    {alert.resolutionNote && (
                      <div className="text-xs text-slate-700 bg-slate-50 rounded-lg border border-slate-200 px-3 py-2">
                        Ghi chú xử lý: {alert.resolutionNote}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="text-xs text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
                        {alert.acknowledgedBy && <span>Tiếp nhận: {alert.acknowledgedBy.fullName}</span>}
                        {alert.resolvedBy && <span>Kết thúc: {alert.resolvedBy.fullName}</span>}
                      </div>

                      {!isClosed && (
                        <div className="flex flex-wrap gap-2">
                          {isActive && canAck && (
                            <Button
                              variant="primary"
                              size="sm"
                              isLoading={busyId === alert.id}
                              onClick={() => void handleAction(alert.id, 'acknowledge')}
                            >
                              Tiếp nhận
                            </Button>
                          )}
                          {(alert.status === 'ACTIVE' || alert.status === 'ACKNOWLEDGED') && canRespond && (
                            <Button
                              variant="secondary"
                              size="sm"
                              isLoading={busyId === alert.id}
                              onClick={() => void handleAction(alert.id, 'respond')}
                            >
                              Đang xử lý
                            </Button>
                          )}
                          {canResolve && (
                            <>
                              <Button
                                variant="primary"
                                size="sm"
                                disabled={busyId === alert.id}
                                onClick={() => openResolveModal(alert, 'RESOLVED')}
                              >
                                Đã xử lý xong
                              </Button>
                              <Button
                                variant="danger"
                                size="sm"
                                disabled={busyId === alert.id}
                                onClick={() => openResolveModal(alert, 'FALSE_ALARM')}
                              >
                                Báo nhầm
                              </Button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {totalPages > 1 && (
            <div className="pt-4">
              <Pagination
                currentPage={page}
                totalPages={totalPages}
                totalRecords={total}
                onPageChange={(next) => setPage(next)}
              />
            </div>
          )}
        </CardContent>
      </Card>

      <Modal
        isOpen={resolveTarget !== null}
        onClose={() => !resolveSubmitting && setResolveTarget(null)}
        title={
          resolveTarget?.mode === 'FALSE_ALARM'
            ? `Đánh dấu báo nhầm — Cảnh báo #${resolveTarget.alert.id}`
            : `Hoàn tất xử lý — Cảnh báo #${resolveTarget?.alert.id}`
        }
        maxWidth="md"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              disabled={resolveSubmitting}
              onClick={() => setResolveTarget(null)}
            >
              Hủy
            </Button>
            <Button
              variant={resolveTarget?.mode === 'FALSE_ALARM' ? 'danger' : 'primary'}
              isLoading={resolveSubmitting}
              onClick={() => void handleConfirmResolve()}
            >
              {resolveTarget?.mode === 'FALSE_ALARM' ? 'Xác nhận báo nhầm' : 'Xác nhận đã xử lý'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {resolveError && <AlertBanner type="error" message={resolveError} />}
          <p className="text-sm text-slate-600 m-0">
            {resolveTarget?.mode === 'FALSE_ALARM'
              ? 'Vui lòng nhập lý do xác minh (tối thiểu 5 ký tự) để lưu vào Audit Log bất biến.'
              : 'Ghi nhận ngắn gọn kết quả xử lý hiện trường (không bắt buộc).'}
          </p>
          <textarea
            rows={3}
            maxLength={1000}
            value={resolutionNote}
            onChange={(e) => setResolutionNote(e.target.value)}
            disabled={resolveSubmitting}
            placeholder={
              resolveTarget?.mode === 'FALSE_ALARM'
                ? 'Ví dụ: Đã gọi xác nhận cư dân bấm nhầm, hiện trường an toàn...'
                : 'Ví dụ: Đã hỗ trợ y tế và đưa cư dân đi kiểm tra an toàn...'
            }
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      </Modal>
    </div>
  );
};

export default EmergencyCenterPage;
