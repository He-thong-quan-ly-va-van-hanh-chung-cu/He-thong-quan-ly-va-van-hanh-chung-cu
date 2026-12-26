import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope } from '../../utils/auth';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  FeatureHeader,
  LoadingSpinner,
  Modal,
  Pagination,
} from '../../components/common';

interface VehicleRow {
  id: number;
  roomId: number;
  vehicleType: 'MOTORBIKE' | 'CAR' | 'ELECTRIC_VEHICLE' | 'OTHER';
  licensePlate: string;
  normalizedPlate: string;
  brand?: string | null;
  model?: string | null;
  color?: string | null;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'REVOKED';
  effectiveFrom?: string | null;
  revokedAt?: string | null;
  rejectionReason?: string | null;
  revokeReason?: string | null;
  room?: { id: number; roomNumber: string };
}

const VEHICLE_TYPE_LABELS: Record<string, string> = {
  MOTORBIKE: 'Xe máy',
  CAR: 'Ô tô',
  ELECTRIC_VEHICLE: 'Xe điện',
  OTHER: 'Khác',
};

const VEHICLE_STATUS_BADGE: Record<string, { label: string; variant: 'warning' | 'success' | 'danger' | 'neutral' }> = {
  PENDING_APPROVAL: { label: 'Chờ duyệt', variant: 'warning' },
  APPROVED: { label: 'Đang hoạt động', variant: 'success' },
  REJECTED: { label: 'Từ chối', variant: 'danger' },
  REVOKED: { label: 'Đã thu hồi', variant: 'neutral' },
};

export const VehiclesPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('vehicles.create');
  const canApprove = hasPermission('vehicles.approve');
  const canRevoke = hasPermission('vehicles.revoke');

  const [items, setItems] = useState<VehicleRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ roomId: '', licensePlate: '', vehicleType: 'MOTORBIKE', brand: '', model: '', color: '' });
  const [submitting, setSubmitting] = useState(false);

  const [reasonModal, setReasonModal] = useState<{ mode: 'reject' | 'revoke'; vehicle: VehicleRow } | null>(null);
  const [reasonText, setReasonText] = useState('');

  const load = useCallback(async (targetPage = 1) => {
    setLoading(true);
    setError('');
    try {
      const p = new URLSearchParams({ page: String(targetPage), limit: '15' });
      if (search.trim()) p.set('search', search.trim());
      if (statusFilter) p.set('status', statusFilter);
      if (typeFilter) p.set('vehicleType', typeFilter);
      const res = (await axiosClient.get(`${API_ENDPOINTS.VEHICLES.LIST}?${p.toString()}`)) as unknown as ApiEnvelope<VehicleRow[]>;
      setItems(Array.isArray(res?.data) ? res.data : []);
      setPage(res?.pagination?.page || targetPage);
      setTotalPages(res?.pagination?.totalPages || 1);
      setTotal(res?.pagination?.total || 0);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải danh sách phương tiện.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, typeFilter]);

  useEffect(() => {
    void load(1);
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      await axiosClient.post(API_ENDPOINTS.VEHICLES.CREATE, {
        roomId: Number(form.roomId),
        licensePlate: form.licensePlate.trim(),
        vehicleType: form.vehicleType,
        brand: form.brand.trim() || undefined,
        model: form.model.trim() || undefined,
        color: form.color.trim() || undefined,
      });
      setCreateOpen(false);
      setForm({ roomId: '', licensePlate: '', vehicleType: 'MOTORBIKE', brand: '', model: '', color: '' });
      setNotice({ type: 'success', text: 'Đã đăng ký phương tiện (chờ duyệt).' });
      await load(1);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể đăng ký phương tiện.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleApprove = async (id: number) => {
    setNotice(null);
    try {
      await axiosClient.post(API_ENDPOINTS.VEHICLES.APPROVE(id));
      setNotice({ type: 'success', text: 'Đã phê duyệt phương tiện.' });
      await load(page);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể phê duyệt phương tiện.' });
    }
  };

  const handleReasonSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reasonModal || reasonText.trim().length < 3) return;
    try {
      if (reasonModal.mode === 'reject') {
        await axiosClient.post(API_ENDPOINTS.VEHICLES.REJECT(reasonModal.vehicle.id), { reason: reasonText.trim() });
      } else {
        await axiosClient.post(API_ENDPOINTS.VEHICLES.REVOKE(reasonModal.vehicle.id), { reason: reasonText.trim() });
      }
      setNotice({ type: 'success', text: reasonModal.mode === 'reject' ? 'Đã từ chối đăng ký xe.' : 'Đã thu hồi đăng ký xe.' });
      setReasonModal(null);
      setReasonText('');
      await load(page);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Thao tác thất bại.' });
    }
  };

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="indigo"
        eyebrow="Vận hành tòa nhà"
        title="Quản Lý Phương Tiện"
        description="Kiểm soát đăng ký biển số xe (chống trùng DB-level) và tự động tích hợp phí gửi xe theo kỳ hóa đơn."
      />

      {notice && <AlertBanner type={notice.type} message={notice.text} onClose={() => setNotice(null)} />}

      <div className="bg-white p-4 rounded-xl border border-slate-200 flex flex-col md:flex-row gap-3">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm biển số xe hoặc số phòng..." className="flex-1 h-11 px-3 border rounded-lg text-sm" />
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="h-11 px-3 border rounded-lg text-sm bg-white">
          <option value="">-- Loại xe --</option>
          {Object.entries(VEHICLE_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-11 px-3 border rounded-lg text-sm bg-white">
          <option value="">-- Trạng thái --</option>
          {Object.entries(VEHICLE_STATUS_BADGE).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        {canCreate && <Button variant="primary" onClick={() => setCreateOpen(true)}>+ Đăng ký xe</Button>}
      </div>

      {error && <AlertBanner type="error" message={error} />}

      {loading ? (
        <LoadingSpinner text="Đang tải danh sách phương tiện..." />
      ) : items.length === 0 ? (
        <EmptyState title="Chưa có phương tiện" description="Không có phương tiện phù hợp với bộ lọc." />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="bg-slate-50 border-b text-xs font-bold uppercase text-slate-600">
                  <th className="px-4 py-3">Căn hộ</th>
                  <th className="px-4 py-3">Biển số</th>
                  <th className="px-4 py-3">Loại / Hãng</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((v) => {
                  const st = VEHICLE_STATUS_BADGE[v.status] || { label: v.status, variant: 'neutral' as const };
                  return (
                    <tr key={v.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-bold">{v.room?.roomNumber || `#${v.roomId}`}</td>
                      <td className="px-4 py-3 font-mono font-bold text-slate-900">{v.licensePlate}</td>
                      <td className="px-4 py-3 text-xs">
                        <div>{VEHICLE_TYPE_LABELS[v.vehicleType] || v.vehicleType}</div>
                        <div className="text-slate-500">{[v.brand, v.model, v.color].filter(Boolean).join(' · ') || '-'}</div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={st.variant} dot>{st.label}</Badge>
                        {(v.rejectionReason || v.revokeReason) && (
                          <div className="text-[11px] text-slate-500 mt-1">{v.rejectionReason || v.revokeReason}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-2">
                          {canApprove && v.status === 'PENDING_APPROVAL' && (
                            <>
                              <Button size="sm" variant="primary" onClick={() => void handleApprove(v.id)}>Duyệt</Button>
                              <Button size="sm" variant="danger" onClick={() => { setReasonModal({ mode: 'reject', vehicle: v }); setReasonText(''); }}>Từ chối</Button>
                            </>
                          )}
                          {canRevoke && v.status === 'APPROVED' && (
                            <Button size="sm" variant="danger" onClick={() => { setReasonModal({ mode: 'revoke', vehicle: v }); setReasonText(''); }}>Thu hồi</Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="p-4 border-t">
            <Pagination currentPage={page} totalPages={totalPages} totalRecords={total} onPageChange={(p) => void load(p)} />
          </div>
        </Card>
      )}

      <Modal isOpen={createOpen} onClose={() => !submitting && setCreateOpen(false)} title="Đăng Ký Phương Tiện Mới">
        <form onSubmit={handleCreate} className="space-y-3">
          <div><label className="block text-xs font-bold mb-1">ID Căn hộ *</label><input type="number" min="1" required value={form.roomId} onChange={(e) => setForm({ ...form, roomId: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="block text-xs font-bold mb-1">Biển số xe *</label><input required value={form.licensePlate} onChange={(e) => setForm({ ...form, licensePlate: e.target.value })} placeholder="VD: 30A-123.45" className="w-full h-10 px-3 border rounded-lg text-sm" /></div>
            <div><label className="block text-xs font-bold mb-1">Loại xe</label><select value={form.vehicleType} onChange={(e) => setForm({ ...form, vehicleType: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm bg-white">{Object.entries(VEHICLE_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <input value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} placeholder="Hãng" className="h-10 px-3 border rounded-lg text-sm" />
            <input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="Dòng xe" className="h-10 px-3 border rounded-lg text-sm" />
            <input value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} placeholder="Màu" className="h-10 px-3 border rounded-lg text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Lưu đăng ký</Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={reasonModal !== null}
        onClose={() => setReasonModal(null)}
        title={reasonModal?.mode === 'reject' ? `Từ chối xe ${reasonModal.vehicle.licensePlate}` : `Thu hồi xe ${reasonModal?.vehicle.licensePlate}`}
      >
        <form onSubmit={handleReasonSubmit} className="space-y-3">
          <textarea required minLength={3} rows={3} value={reasonText} onChange={(e) => setReasonText(e.target.value)} placeholder="Nhập lý do..." className="w-full p-3 border rounded-lg text-sm" />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setReasonModal(null)}>Hủy</Button>
            <Button variant="danger" type="submit">Xác nhận</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
