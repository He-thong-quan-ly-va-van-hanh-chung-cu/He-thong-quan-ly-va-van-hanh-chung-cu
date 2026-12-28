import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope } from '../../utils/auth';
import {
  ActionPromptModal,
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  FeatureHeader,
  LoadingSpinner,
  Modal,
} from '../../components/common';

export const VisitorsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canRegister = hasPermission('visitors.register');
  const canApprove = hasPermission('visitors.approve');
  const canCheckIn = hasPermission('visitors.check_in');
  const canCheckOut = hasPermission('visitors.check_out');
  const canDeny = hasPermission('visitors.deny');
  const canVerifyVehicle = hasPermission('visitors.verify_vehicle');

  const [visitors, setVisitors] = useState<any[]>([]);
  const [insideOnly, setInsideOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [plateQuery, setPlateQuery] = useState('');
  const [plateResult, setPlateResult] = useState<any | null>(null);

  const [regOpen, setRegOpen] = useState(false);
  const [denyTarget, setDenyTarget] = useState<any | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({ fullName: '', phone: '', company: '', purpose: '', hostRoomId: '', vehiclePlate: '' });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const url = insideOnly ? API_ENDPOINTS.VISITORS.CURRENTLY_INSIDE : `${API_ENDPOINTS.VISITORS.LIST}?limit=50`;
      const res = (await axiosClient.get(url)) as unknown as ApiEnvelope<any[]>;
      setVisitors(Array.isArray(res?.data) ? res.data : []);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải danh sách khách ra vào.');
    } finally {
      setLoading(false);
    }
  }, [insideOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      await axiosClient.post(API_ENDPOINTS.VISITORS.REGISTER, {
        fullName: form.fullName.trim(),
        phone: form.phone.trim() || undefined,
        company: form.company.trim() || undefined,
        purpose: form.purpose.trim(),
        hostRoomId: form.hostRoomId ? Number(form.hostRoomId) : undefined,
        vehiclePlate: form.vehiclePlate.trim() || undefined,
      });
      setRegOpen(false);
      setForm({ fullName: '', phone: '', company: '', purpose: '', hostRoomId: '', vehiclePlate: '' });
      setNotice({ type: 'success', text: 'Đã đăng ký khách đến.' });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Đăng ký khách thất bại.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyPlate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!plateQuery.trim()) return;
    setPlateResult(null);
    try {
      const res = (await axiosClient.get(API_ENDPOINTS.VISITORS.VERIFY_VEHICLE(plateQuery.trim()))) as unknown as ApiEnvelope<any>;
      setPlateResult(res?.data || null);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể xác minh biển số.' });
    }
  };

  const act = async (url: string, msg: string, body?: any) => {
    setNotice(null);
    try {
      await axiosClient.post(url, body);
      setNotice({ type: 'success', text: msg });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Thao tác thất bại.' });
    }
  };

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="amber"
        eyebrow="Ca trực & An ninh"
        title="Quản Lý Khách Ra / Vào"
        description="Ghi nhận check-in/check-out không lưu CCCD/hộ chiếu; đối chiếu biển số trực tiếp với Vehicle APPROVED phía server."
      />

      {notice && <AlertBanner type={notice.type} message={notice.text} onClose={() => setNotice(null)} />}
      {error && <AlertBanner type="error" message={error} />}

      {canVerifyVehicle && (
        <Card>
          <form onSubmit={handleVerifyPlate} className="p-4 flex flex-wrap gap-3 items-center">
            <input value={plateQuery} onChange={(e) => setPlateQuery(e.target.value)} placeholder="Tra cứu biển số xe (VD: 30A-123.45)" className="flex-1 min-w-[200px] h-10 px-3 border rounded-lg text-sm" />
            <Button type="submit" size="sm" variant="secondary">Xác minh biển số</Button>
            {plateResult && (
              <div className="text-xs flex items-center gap-2">
                <Badge variant={plateResult.matchStatus === 'REGISTERED_ACTIVE_APARTMENT_VEHICLE' ? 'success' : plateResult.matchStatus === 'INVALID_OR_REVOKED_REGISTRATION' ? 'danger' : 'neutral'}>
                  {plateResult.matchStatus}
                </Badge>
                {plateResult.roomNumber && <span>Căn hộ: <b>{plateResult.roomNumber}</b> ({plateResult.vehicleType})</span>}
              </div>
            )}
          </form>
        </Card>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <Button size="sm" variant={!insideOnly ? 'primary' : 'secondary'} onClick={() => setInsideOnly(false)}>Tất cả khách</Button>
          <Button size="sm" variant={insideOnly ? 'primary' : 'secondary'} onClick={() => setInsideOnly(true)}>Đang ở trong tòa nhà</Button>
        </div>
        {canRegister && <Button size="sm" variant="primary" onClick={() => setRegOpen(true)}>+ Đăng ký khách</Button>}
      </div>

      {loading ? (
        <LoadingSpinner text="Đang tải danh sách khách..." />
      ) : visitors.length === 0 ? (
        <EmptyState title="Chưa có hồ sơ khách" description="Không có lượt khách phù hợp bộ lọc." />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="bg-slate-50 border-b text-xs font-bold uppercase text-slate-600">
                  <th className="px-4 py-3">Mã / Họ tên</th>
                  <th className="px-4 py-3">Mục đích / Căn hộ</th>
                  <th className="px-4 py-3">Biển số xe</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visitors.map((v) => (
                  <tr key={v.id}>
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs font-bold text-amber-700">{v.visitorCode}</div>
                      <div className="font-semibold">{v.fullName}</div>
                      {v.phone && <div className="text-xs text-slate-500">{v.phone}</div>}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div>{v.purpose}</div>
                      {v.hostRoom && <div className="text-slate-500">Phòng {v.hostRoom.roomNumber}</div>}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">{v.vehiclePlate || '—'}</td>
                    <td className="px-4 py-3">
                      <Badge variant={v.status === 'CHECKED_IN' ? 'success' : v.status === 'DENIED' ? 'danger' : v.status === 'CHECKED_OUT' ? 'neutral' : 'warning'}>
                        {v.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                      {canApprove && v.status === 'EXPECTED' && (
                        <Button size="sm" variant="secondary" onClick={() => void act(API_ENDPOINTS.VISITORS.APPROVE(v.id), 'Đã xác nhận.')}>Duyệt</Button>
                      )}
                      {canCheckIn && (v.status === 'EXPECTED' || v.status === 'APPROVED') && (
                        <Button size="sm" variant="primary" onClick={() => void act(API_ENDPOINTS.VISITORS.CHECK_IN(v.id), 'Đã check-in.')}>Check-in</Button>
                      )}
                      {canCheckOut && v.status === 'CHECKED_IN' && (
                        <Button size="sm" variant="secondary" onClick={() => void act(API_ENDPOINTS.VISITORS.CHECK_OUT(v.id), 'Đã check-out.')}>Check-out</Button>
                      )}
                      {canDeny && (v.status === 'EXPECTED' || v.status === 'APPROVED') && (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => setDenyTarget(v)}
                        >
                          Từ chối
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal isOpen={regOpen} onClose={() => setRegOpen(false)} title="Đăng Ký Khách Đến">
        <form onSubmit={handleRegister} className="space-y-3">
          <input required placeholder="Họ tên khách *" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <input required placeholder="Mục đích đến (VD: Giao hàng, Thăm cư dân) *" value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <div className="grid grid-cols-2 gap-3">
            <input placeholder="SĐT (tùy chọn)" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            <input type="number" min="1" placeholder="ID phòng tiếp đón" value={form.hostRoomId} onChange={(e) => setForm({ ...form, hostRoomId: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
          </div>
          <input placeholder="Biển số xe (tùy chọn)" value={form.vehiclePlate} onChange={(e) => setForm({ ...form, vehiclePlate: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRegOpen(false)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Đăng ký</Button>
          </div>
        </form>
      </Modal>

      <ActionPromptModal
        isOpen={Boolean(denyTarget)}
        onClose={() => setDenyTarget(null)}
        title={`Từ chối khách vào cổng${denyTarget?.fullName ? ` — ${denyTarget.fullName}` : ''}`}
        description="Vui lòng nhập lý do từ chối để lưu nhật ký an ninh."
        fieldLabel="Lý do từ chối vào cổng"
        fieldPlaceholder="Nhập lý do tối thiểu 3 ký tự..."
        confirmLabel="Xác nhận từ chối"
        confirmVariant="danger"
        minLength={3}
        isLoading={submitting}
        onConfirm={async ({ primary }) => {
          if (!denyTarget) return;
          setSubmitting(true);
          try {
            await act(API_ENDPOINTS.VISITORS.DENY(denyTarget.id), 'Đã từ chối.', { reason: primary });
            setDenyTarget(null);
          } finally {
            setSubmitting(false);
          }
        }}
      />
    </div>
  );
};
