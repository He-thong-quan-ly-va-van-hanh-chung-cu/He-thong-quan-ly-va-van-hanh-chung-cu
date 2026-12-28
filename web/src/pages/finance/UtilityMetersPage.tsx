import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { ApiEnvelope, getStoredUser } from '../../utils/auth';
import { useAuth } from '../../contexts/AuthContext';
import { executeDirectSignedUpload } from '../../utils/mediaUpload';
import {
  ActionPromptModal,
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FeatureHeader,
  LoadingSpinner,
} from '../../components/common';

interface MeterRow {
  id: number;
  meterSerial: string;
  type: 'ELECTRIC' | 'WATER';
  roomId: number | null;
  areaLabel: string | null;
  unit: string;
  isActive: boolean;
  room?: { id: number; roomNumber: string; floor: number } | null;
}

interface ReadingRow {
  id: number;
  meterId: number;
  period: string;
  previousReading: string;
  currentReading: string;
  consumption: string;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  recordedById: number;
  photoAccessPath: string | null;
  rejectionReason: string | null;
  meter: { meterSerial: string; type: string; unit: string; room?: { roomNumber: string } | null };
}

export const UtilityMetersPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const currentUserId = getStoredUser()?.id ?? null;
  const canRead = hasPermission('meters.read');
  const canApprove = hasPermission('meters.approve');
  const canUploadPhoto = hasPermission('media.upload_utility_readings');

  const [meters, setMeters] = useState<MeterRow[]>([]);
  const [readings, setReadings] = useState<ReadingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Create meter form
  const [meterSerial, setMeterSerial] = useState('');
  const [meterType, setMeterType] = useState<'ELECTRIC' | 'WATER'>('ELECTRIC');
  const [meterRoomId, setMeterRoomId] = useState('');
  const [rejectTarget, setRejectTarget] = useState<ReadingRow | null>(null);
  const [rejectBusy, setRejectBusy] = useState(false);
  const [meterAreaLabel, setMeterAreaLabel] = useState('');

  // Create reading form
  const [readingMeterId, setReadingMeterId] = useState('');
  const [readingPeriod, setReadingPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [currentReading, setCurrentReading] = useState('');
  const [initialReading, setInitialReading] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [mRes, rRes] = await Promise.all([
        axiosClient.get(API_ENDPOINTS.METERS.LIST) as Promise<unknown>,
        axiosClient.get(API_ENDPOINTS.METERS.READINGS) as Promise<unknown>,
      ]);
      const mList = (mRes as ApiEnvelope<MeterRow[]>)?.data ?? [];
      setMeters(Array.isArray(mList) ? mList : []);
      setReadings(Array.isArray((rRes as ApiEnvelope<ReadingRow[]>)?.data) ? (rRes as ApiEnvelope<ReadingRow[]>).data : []);
      if (!readingMeterId && mList.length > 0) setReadingMeterId(String(mList[0].id));
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải dữ liệu đồng hồ & chỉ số.');
    } finally {
      setLoading(false);
    }
  }, [readingMeterId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateMeter = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await axiosClient.post(API_ENDPOINTS.METERS.CREATE, {
        meterSerial: meterSerial.trim(),
        type: meterType,
        roomId: meterRoomId ? Number(meterRoomId) : null,
        areaLabel: meterAreaLabel.trim() || null,
      });
      setNotice('Đã tạo đồng hồ mới.');
      setMeterSerial('');
      setMeterRoomId('');
      setMeterAreaLabel('');
      await load();
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Lỗi tạo đồng hồ.');
    }
  };

  const handleRecordReading = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      let photoMediaAssetId: number | undefined;
      if (photoFile && canUploadPhoto) {
        const uploaded = await executeDirectSignedUpload(photoFile, {
          purpose: 'utility_readings',
          apiClient: axiosClient,
        });
        if (uploaded.id) {
          photoMediaAssetId = uploaded.id;
        }
      }
      await axiosClient.post(API_ENDPOINTS.METERS.READING_CREATE, {
        meterId: Number(readingMeterId),
        period: readingPeriod,
        currentReading: Number(currentReading),
        ...(initialReading ? { initialReading: Number(initialReading) } : {}),
        ...(photoMediaAssetId ? { photoMediaAssetId } : {}),
      });
      setNotice('Đã ghi nhận chỉ số điện/nước (chờ phê duyệt).');
      setCurrentReading('');
      setInitialReading('');
      setPhotoFile(null);
      await load();
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể ghi nhận chỉ số.');
    } finally {
      setSubmitting(false);
    }
  };

  const act = async (url: string, msg: string, body?: unknown) => {
    setError('');
    setNotice('');
    try {
      await axiosClient.post(url, body);
      setNotice(msg);
      await load();
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Thao tác thất bại.');
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <FeatureHeader
        accent="cyan"
        eyebrow="Kỹ thuật & Tiện ích"
        title="Đồng Hồ & Chỉ Số Điện / Nước"
        description="Ghi nhận chỉ số định kỳ kèm ảnh minh chứng Cloudinary (purpose: utility_readings) và phê duyệt Maker-Checker trước khi tính hóa đơn."
      />

      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}
      {notice && <AlertBanner type="success" message={notice} onClose={() => setNotice('')} />}

      {canApprove && (
        <Card>
          <CardHeader>
            <CardTitle>Đăng ký đồng hồ mới</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleCreateMeter(e)} className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Số seri *</label>
                <input required value={meterSerial} onChange={(e) => setMeterSerial(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Loại</label>
                <select value={meterType} onChange={(e) => setMeterType(e.target.value as 'ELECTRIC' | 'WATER')} className="w-full min-h-[40px] border rounded-lg px-2 text-sm">
                  <option value="ELECTRIC">Điện (kWh)</option>
                  <option value="WATER">Nước (m³)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Room ID (nếu riêng căn hộ)</label>
                <input type="number" min="1" value={meterRoomId} onChange={(e) => setMeterRoomId(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Khu vực chung</label>
                <input value={meterAreaLabel} onChange={(e) => setMeterAreaLabel(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              <Button type="submit" variant="primary">
                Thêm đồng hồ
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {canRead && meters.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Ghi chỉ số kỳ mới</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleRecordReading(e)} className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Đồng hồ</label>
                <select value={readingMeterId} onChange={(e) => setReadingMeterId(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-2 text-sm">
                  {meters.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.meterSerial} ({m.type}) — {m.room ? `P.${m.room.roomNumber}` : m.areaLabel || 'Chung'}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Kỳ (YYYY-MM)</label>
                <input required type="month" value={readingPeriod} onChange={(e) => setReadingPeriod(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Chỉ số mới *</label>
                <input required type="number" min="0" step="0.01" value={currentReading} onChange={(e) => setCurrentReading(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Chỉ số đầu (nếu lần đầu)</label>
                <input type="number" min="0" step="0.01" value={initialReading} onChange={(e) => setInitialReading(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              {canUploadPhoto && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Ảnh đồng hồ</label>
                  <input type="file" accept="image/*" onChange={(e) => setPhotoFile(e.target.files?.[0] || null)} className="text-xs w-full" />
                </div>
              )}
              <div className="md:col-span-6 flex justify-end">
                <Button type="submit" variant="primary" isLoading={submitting}>
                  Gửi chỉ số chờ duyệt
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Lịch sử chỉ số đã ghi ({readings.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingSpinner text="Đang tải chỉ số..." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                    <th className="py-2.5 px-3">Đồng hồ</th>
                    <th className="py-2.5 px-3">Kỳ</th>
                    <th className="py-2.5 px-3">Cũ → Mới</th>
                    <th className="py-2.5 px-3">Tiêu thụ</th>
                    <th className="py-2.5 px-3">Trạng thái</th>
                    <th className="py-2.5 px-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {readings.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2.5 px-3 text-xs">
                        <div className="font-semibold">{r.meter.meterSerial}</div>
                        <div className="text-slate-500">{r.meter.type} · {r.meter.room ? `P.${r.meter.room.roomNumber}` : 'Chung'}</div>
                      </td>
                      <td className="py-2.5 px-3 font-semibold">{r.period}</td>
                      <td className="py-2.5 px-3 text-xs">{r.previousReading} → {r.currentReading}</td>
                      <td className="py-2.5 px-3 font-bold">{r.consumption} {r.meter.unit}</td>
                      <td className="py-2.5 px-3">
                        <Badge variant={r.status === 'APPROVED' ? 'success' : r.status === 'REJECTED' ? 'danger' : 'warning'}>
                          {r.status}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {r.status === 'PENDING_APPROVAL' && canApprove && (
                          <div className="flex gap-1.5 justify-end">
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={r.recordedById === currentUserId}
                              onClick={() => void act(API_ENDPOINTS.METERS.READING_APPROVE(r.id), 'Đã phê duyệt chỉ số.')}
                            >
                              {r.recordedById === currentUserId ? 'Chờ duyệt' : 'Duyệt'}
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => setRejectTarget(r)}
                            >
                              Từ chối
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <ActionPromptModal
        isOpen={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        title={`Từ chối chỉ số ${rejectTarget?.meter?.meterSerial || ''}`}
        description={rejectTarget ? `Kỳ ${rejectTarget.period} · Tiêu thụ ${rejectTarget.consumption} ${rejectTarget.meter?.unit || ''}` : undefined}
        fieldLabel="Lý do từ chối chỉ số"
        fieldPlaceholder="Nhập lý do tối thiểu 3 ký tự..."
        confirmLabel="Xác nhận từ chối"
        confirmVariant="danger"
        minLength={3}
        isLoading={rejectBusy}
        onConfirm={async ({ primary }) => {
          if (!rejectTarget) return;
          setRejectBusy(true);
          try {
            await act(API_ENDPOINTS.METERS.READING_REJECT(rejectTarget.id), 'Đã từ chối chỉ số.', {
              rejectionReason: primary,
            });
            setRejectTarget(null);
          } finally {
            setRejectBusy(false);
          }
        }}
      />
    </div>
  );
};

export default UtilityMetersPage;
