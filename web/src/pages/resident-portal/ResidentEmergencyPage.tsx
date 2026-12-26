import React, { useCallback, useEffect, useRef, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope } from '../../utils/auth';
import { formatResidentDateTime } from '../../utils/residentPortal';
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
} from '../../components/common';

export type EmergencyType = 'SOS' | 'FIRE_ALARM';
export type EmergencyStatus = 'ACTIVE' | 'ACKNOWLEDGED' | 'RESPONDING' | 'RESOLVED' | 'FALSE_ALARM';

export interface ResidentEmergencyAlertRecord {
  id: number;
  type: EmergencyType;
  status: EmergencyStatus;
  roomId: number | null;
  room?: { id: number; roomNumber: string; floor?: number } | null;
  locationNote: string | null;
  message: string | null;
  resolutionNote: string | null;
  createdAt: string;
  acknowledgedAt: string | null;
  respondingAt: string | null;
  resolvedAt: string | null;
}

const STATUS_LABEL: Record<EmergencyStatus, string> = {
  ACTIVE: 'Đang chờ tiếp nhận',
  ACKNOWLEDGED: 'BQL đã tiếp nhận',
  RESPONDING: 'Đang xử lý hiện trường',
  RESOLVED: 'Đã xử lý xong',
  FALSE_ALARM: 'Đã đóng (Báo nhầm)',
};

const STATUS_VARIANT: Record<EmergencyStatus, 'warning' | 'info' | 'primary' | 'success' | 'neutral'> = {
  ACTIVE: 'warning',
  ACKNOWLEDGED: 'info',
  RESPONDING: 'primary',
  RESOLVED: 'success',
  FALSE_ALARM: 'neutral',
};

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `emr-${crypto.randomUUID()}`;
  }
  return `emr-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export const ResidentEmergencyPage: React.FC = () => {
  const { activeUser } = useAuth();
  const isMountedRef = useRef(true);
  const submitLockRef = useRef(false);
  const modalIdempotencyKeyRef = useRef<string | null>(null);

  const [alerts, setAlerts] = useState<ResidentEmergencyAlertRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');

  const [confirmType, setConfirmType] = useState<EmergencyType | null>(null);
  const [locationNote, setLocationNote] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);

  const fetchMyAlerts = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setListError('');
    }
    try {
      const res = (await axiosClient.get(
        `${API_ENDPOINTS.EMERGENCY.LIST}?page=1&limit=20`
      )) as unknown as ApiEnvelope<ResidentEmergencyAlertRecord[]>;
      if (!isMountedRef.current) return;
      setAlerts(Array.isArray(res?.data) ? res.data : []);
    } catch (err: unknown) {
      if (!isMountedRef.current || silent) return;
      setListError((err as { message?: string })?.message || 'Không thể tải lịch sử cảnh báo khẩn cấp.');
    } finally {
      if (isMountedRef.current && !silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    void fetchMyAlerts();
    const timer = setInterval(() => {
      void fetchMyAlerts(true);
    }, 10000);
    return () => {
      isMountedRef.current = false;
      clearInterval(timer);
    };
  }, [fetchMyAlerts]);

  const openTriggerModal = (type: EmergencyType) => {
    modalIdempotencyKeyRef.current = generateIdempotencyKey();
    setConfirmType(type);
    setLocationNote('');
    setMessage('');
    setSubmitError('');
  };

  const closeTriggerModal = () => {
    if (submitting) return;
    modalIdempotencyKeyRef.current = null;
    setConfirmType(null);
    setSubmitError('');
  };

  const handleConfirmTrigger = async () => {
    if (!confirmType || submitLockRef.current || submitting) return;
    submitLockRef.current = true;
    setSubmitting(true);
    setSubmitError('');

    const idempotencyKey = modalIdempotencyKeyRef.current || generateIdempotencyKey();
    modalIdempotencyKeyRef.current = idempotencyKey;

    try {
      const payload = {
        type: confirmType,
        locationNote: locationNote.trim() || null,
        message: message.trim() || null,
      };
      const res = (await axiosClient.post(API_ENDPOINTS.EMERGENCY.TRIGGER, payload, {
        headers: { 'Idempotency-Key': idempotencyKey },
      })) as unknown as ApiEnvelope<ResidentEmergencyAlertRecord>;

      if (!isMountedRef.current) return;
      modalIdempotencyKeyRef.current = null;
      setConfirmType(null);
      setNotice({
        type: 'warning',
        text:
          res?.message ||
          (confirmType === 'FIRE_ALARM'
            ? 'Đã phát cảnh báo BÁO CHÁY nội bộ. Hệ thống KHÔNG tự động gọi 114 — vui lòng gọi trực tiếp 114 nếu cần.'
            : 'Đã phát cảnh báo SOS nội bộ. Hệ thống KHÔNG tự động gọi 113/115.'),
      });
      void fetchMyAlerts(true);
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      const apiErr = err as { status?: number; message?: string };
      if (apiErr?.status === 429) {
        setSubmitError(
          'Bạn đã gửi quá nhiều cảnh báo trong thời gian ngắn. Vui lòng đợi ít giây hoặc gọi trực tiếp 114 / 113 / 115.'
        );
      } else {
        setSubmitError(
          apiErr?.message || 'Không thể gửi cảnh báo nội bộ. Nếu nguy cấp, hãy gọi trực tiếp 114 / 113 / 115.'
        );
      }
    } finally {
      submitLockRef.current = false;
      if (isMountedRef.current) {
        setSubmitting(false);
      }
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <FeatureHeader
        accent="rose"
        eyebrow="An toàn cư dân"
        title="Cảnh báo khẩn cấp (SOS / Báo cháy)"
        description="Gửi tín hiệu khẩn cấp nội bộ trực tiếp tới Ban quản lý, An ninh và Kỹ thuật tòa nhà"
      />

      {/* LƯU Ý BẮT BUỘC VỀ PHẠM VI HỆ THỐNG */}
      <div
        role="alert"
        className="rounded-2xl border-2 border-red-300 bg-red-50 p-4 sm:p-5 space-y-3"
      >
        <div className="text-sm sm:text-base font-bold text-red-900">
          Lưu ý quan trọng: Hệ thống KHÔNG tự động gọi 114 / 113 / 115 hoặc tủ báo cháy vật lý
        </div>
        <p className="text-xs sm:text-sm text-red-800 leading-relaxed m-0">
          Tính năng này chỉ phát cảnh báo nội bộ tới Ban quản lý / An ninh (và bộ phận Kỹ thuật đối với Báo cháy).
          Trong tình huống đe dọa tính mạng hoặc cháy nổ thực tế, hãy chủ động gọi trực tiếp số khẩn cấp bên dưới và nhấn nút báo cháy vật lý tại hành lang.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
          <a
            href="tel:114"
            className="min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-red-600 text-white font-bold text-sm hover:bg-red-700 transition px-4 no-underline"
          >
            <span>Gọi 114 (Chữa cháy)</span>
          </a>
          <a
            href="tel:113"
            className="min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-slate-900 text-white font-bold text-sm hover:bg-slate-800 transition px-4 no-underline"
          >
            <span>Gọi 113 (Công an)</span>
          </a>
          <a
            href="tel:115"
            className="min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-emerald-700 text-white font-bold text-sm hover:bg-emerald-800 transition px-4 no-underline"
          >
            <span>Gọi 115 (Cấp cứu)</span>
          </a>
        </div>
      </div>

      {notice && (
        <AlertBanner
          type={notice.type}
          message={notice.text}
          onClose={() => setNotice(null)}
        />
      )}

      {/* HAI NÚT KÍCH HOẠT TÁCH BIỆT RÕ RÀNG */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="border-2 border-amber-300 bg-amber-50/40">
          <CardContent className="space-y-4">
            <div className="space-y-1">
              <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-900 border border-amber-300">
                HỖ TRỢ KHẨN CẤP
              </span>
              <h2 className="text-lg font-extrabold text-amber-950 m-0">
                SOS — Cần hỗ trợ khẩn
              </h2>
              <p className="text-sm text-amber-900/90 m-0">
                Gửi tới <strong>Quản trị, An ninh và Lễ tân</strong> khi cần hỗ trợ y tế, an ninh, mắc kẹt hoặc sự cố nguy hiểm tại căn hộ.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openTriggerModal('SOS')}
              className="w-full min-h-[64px] rounded-xl bg-amber-600 hover:bg-amber-700 active:bg-amber-800 text-white font-extrabold text-base tracking-wide shadow-sm transition cursor-pointer border-0"
            >
              GỬI CẢNH BÁO SOS
            </button>
          </CardContent>
        </Card>

        <Card className="border-2 border-red-400 bg-red-50/50">
          <CardContent className="space-y-4">
            <div className="space-y-1">
              <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-900 border border-red-300">
                CHÁY / KHÓI / NGUY CẤP
              </span>
              <h2 className="text-lg font-extrabold text-red-950 m-0">
                Báo cháy nội bộ
              </h2>
              <p className="text-sm text-red-900/90 m-0">
                Gửi đồng thời tới <strong>Quản trị, An ninh, Lễ tân và Kỹ thuật</strong> khi phát hiện khói, lửa, mùi khét hoặc chập điện nghiêm trọng.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openTriggerModal('FIRE_ALARM')}
              className="w-full min-h-[64px] rounded-xl bg-red-600 hover:bg-red-700 active:bg-red-800 text-white font-extrabold text-base tracking-wide shadow-sm transition cursor-pointer border-0"
            >
              KÍCH HOẠT BÁO CHÁY
            </button>
          </CardContent>
        </Card>
      </div>

      {/* THÔNG TIN VỊ TRÍ MẶC ĐỊNH */}
      <div className="text-xs text-slate-600 px-1">
        Tài khoản gửi: <strong>{activeUser?.fullName || activeUser?.username}</strong>
        {activeUser?.roomId ? ' · Hệ thống tự động đính kèm căn hộ của bạn.' : ' · Chưa gắn căn hộ; bạn nên ghi rõ vị trí trong ghi chú.'}
      </div>

      {/* LỊCH SỬ CẢNH BÁO CỦA BẠN */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Lịch sử cảnh báo khẩn cấp của bạn</CardTitle>
            <Button variant="secondary" size="sm" onClick={() => void fetchMyAlerts()}>
              Làm mới
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {listError && <AlertBanner type="error" message={listError} />}
          {loading ? (
            <div className="py-8 flex justify-center">
              <LoadingSpinner text="Đang tải lịch sử cảnh báo..." />
            </div>
          ) : alerts.length === 0 ? (
            <EmptyState
              title="Chưa có cảnh báo nào"
              description="Các tín hiệu SOS hoặc Báo cháy bạn đã gửi sẽ hiển thị trạng thái tiếp nhận tại đây."
            />
          ) : (
            <div className="space-y-3">
              {alerts.map((alert) => {
                const isFire = alert.type === 'FIRE_ALARM';
                return (
                  <div
                    key={alert.id}
                    className={`rounded-xl border p-4 space-y-2 ${
                      isFire ? 'border-red-200 bg-red-50/30' : 'border-amber-200 bg-amber-50/30'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold ${
                            isFire ? 'bg-red-600 text-white' : 'bg-amber-600 text-white'
                          }`}
                        >
                          {isFire ? 'BÁO CHÁY' : 'SOS'}
                        </span>
                        <strong className="text-sm text-slate-900">
                          #{alert.id} · {alert.room?.roomNumber ? `Phòng ${alert.room.roomNumber}` : 'Khu vực chung'}
                        </strong>
                      </div>
                      <Badge variant={STATUS_VARIANT[alert.status]} dot>
                        {STATUS_LABEL[alert.status] || alert.status}
                      </Badge>
                    </div>
                    {(alert.locationNote || alert.message) && (
                      <div className="text-sm text-slate-700 space-y-0.5">
                        {alert.locationNote && <div>Vị trí: <strong>{alert.locationNote}</strong></div>}
                        {alert.message && <div>Nội dung: {alert.message}</div>}
                      </div>
                    )}
                    {alert.resolutionNote && (
                      <div className="text-xs text-slate-600 bg-white/80 rounded-lg border border-slate-200 px-3 py-2">
                        Ghi chú xử lý từ BQL: {alert.resolutionNote}
                      </div>
                    )}
                    <div className="text-xs text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
                      <span>Gửi lúc: {formatResidentDateTime(alert.createdAt)}</span>
                      {alert.acknowledgedAt && <span>Tiếp nhận: {formatResidentDateTime(alert.acknowledgedAt)}</span>}
                      {alert.resolvedAt && <span>Kết thúc: {formatResidentDateTime(alert.resolvedAt)}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* MODAL XÁC NHẬN GỬI CẢNH BÁO */}
      <Modal
        isOpen={confirmType !== null}
        onClose={closeTriggerModal}
        title={
          confirmType === 'FIRE_ALARM'
            ? 'Xác nhận phát cảnh báo BÁO CHÁY nội bộ'
            : 'Xác nhận gửi cảnh báo SOS khẩn cấp'
        }
        maxWidth="md"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" disabled={submitting} onClick={closeTriggerModal}>
              Hủy bỏ
            </Button>
            <Button
              variant="danger"
              isLoading={submitting}
              onClick={() => void handleConfirmTrigger()}
            >
              {confirmType === 'FIRE_ALARM' ? 'Xác nhận BÁO CHÁY ngay' : 'Xác nhận gửi SOS ngay'}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
            Cảnh báo chỉ gửi nội bộ trong tòa nhà và <strong>KHÔNG tự động gọi {confirmType === 'FIRE_ALARM' ? '114' : '113/115'}</strong>.
          </div>

          {submitError && <AlertBanner type="error" message={submitError} />}

          <div>
            <label htmlFor="emr-location" className="block text-sm font-semibold text-slate-700 mb-1">
              Vị trí cụ thể (không bắt buộc, tối đa 200 ký tự)
            </label>
            <input
              id="emr-location"
              type="text"
              maxLength={200}
              value={locationNote}
              onChange={(e) => setLocationNote(e.target.value)}
              disabled={submitting}
              placeholder="Ví dụ: Phòng khách gần cửa ban công, hành lang tầng 5..."
              className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>

          <div>
            <label htmlFor="emr-message" className="block text-sm font-semibold text-slate-700 mb-1">
              Mô tả tình huống (không bắt buộc, tối đa 500 ký tự)
            </label>
            <textarea
              id="emr-message"
              rows={3}
              maxLength={500}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              disabled={submitting}
              placeholder={
                confirmType === 'FIRE_ALARM'
                  ? 'Ví dụ: Có khói đen từ khu bếp, mùi khét mạnh...'
                  : 'Ví dụ: Có người ngất xỉu cần hỗ trợ y tế gấp...'
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default ResidentEmergencyPage;
