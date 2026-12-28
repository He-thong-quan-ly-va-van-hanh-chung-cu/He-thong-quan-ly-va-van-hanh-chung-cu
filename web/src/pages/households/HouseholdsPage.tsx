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

interface HouseholdMemberRow {
  id: number;
  roomId: number;
  fullName: string;
  relationship: string;
  memberType: string;
  phone?: string | null;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'MOVED_OUT';
  moveInDate: string;
  moveOutDate?: string | null;
  rejectionReason?: string | null;
  room?: { id: number; roomNumber: string; floor: number };
  linkedUser?: { id: number; username: string; fullName: string } | null;
}

const STATUS_BADGE: Record<string, { label: string; variant: 'warning' | 'success' | 'danger' | 'neutral' }> = {
  PENDING_APPROVAL: { label: 'Chờ duyệt', variant: 'warning' },
  APPROVED: { label: 'Đang cư trú', variant: 'success' },
  REJECTED: { label: 'Từ chối', variant: 'danger' },
  MOVED_OUT: { label: 'Đã chuyển đi', variant: 'neutral' },
};

const REL_LABELS: Record<string, string> = {
  OWNER: 'Chủ hộ',
  SPOUSE: 'Vợ/Chồng',
  CHILD: 'Con',
  RELATIVE: 'Người thân',
  TENANT: 'Người thuê',
  CO_RESIDENT: 'Ở ghép',
  OTHER: 'Khác',
};

const TYPE_LABELS: Record<string, string> = {
  PERMANENT: 'Thường trú',
  TEMPORARY: 'Tạm trú',
  TENANT: 'Thuê căn hộ',
};

export const HouseholdsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('households.create');
  const canApprove = hasPermission('households.approve');

  const [items, setItems] = useState<HouseholdMemberRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ roomId: '', fullName: '', relationship: 'RELATIVE', memberType: 'PERMANENT', phone: '' });
  const [submitting, setSubmitting] = useState(false);

  const [rejectTarget, setRejectTarget] = useState<HouseholdMemberRow | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const load = useCallback(async (targetPage = 1) => {
    setLoading(true);
    setError('');
    try {
      const p = new URLSearchParams({ page: String(targetPage), limit: '15' });
      if (search.trim()) p.set('search', search.trim());
      if (statusFilter) p.set('status', statusFilter);
      const res = (await axiosClient.get(`${API_ENDPOINTS.HOUSEHOLDS.LIST}?${p.toString()}`)) as unknown as ApiEnvelope<HouseholdMemberRow[]>;
      setItems(Array.isArray(res?.data) ? res.data : []);
      setPage(res?.pagination?.page || targetPage);
      setTotalPages(res?.pagination?.totalPages || 1);
      setTotal(res?.pagination?.total || 0);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải danh sách thành viên hộ gia đình.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    void load(1);
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      await axiosClient.post(API_ENDPOINTS.HOUSEHOLDS.CREATE, {
        roomId: Number(form.roomId),
        fullName: form.fullName.trim(),
        relationship: form.relationship,
        memberType: form.memberType,
        phone: form.phone.trim() || undefined,
      });
      setCreateOpen(false);
      setForm({ roomId: '', fullName: '', relationship: 'RELATIVE', memberType: 'PERMANENT', phone: '' });
      setNotice({ type: 'success', text: 'Đã đăng ký thành viên hộ gia đình (chờ duyệt).' });
      await load(1);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể đăng ký thành viên hộ.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleAction = async (id: number, action: 'approve' | 'move-out') => {
    setNotice(null);
    try {
      if (action === 'approve') await axiosClient.post(API_ENDPOINTS.HOUSEHOLDS.APPROVE(id));
      else await axiosClient.post(API_ENDPOINTS.HOUSEHOLDS.MOVE_OUT(id));
      setNotice({ type: 'success', text: action === 'approve' ? 'Đã phê duyệt thành viên.' : 'Đã xác nhận chuyển đi.' });
      await load(page);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Thao tác thất bại.' });
    }
  };

  const handleReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget || rejectReason.trim().length < 3) return;
    try {
      await axiosClient.post(API_ENDPOINTS.HOUSEHOLDS.REJECT(rejectTarget.id), { reason: rejectReason.trim() });
      setRejectTarget(null);
      setRejectReason('');
      setNotice({ type: 'success', text: 'Đã từ chối đăng ký thành viên.' });
      await load(page);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể từ chối hồ sơ.' });
    }
  };

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="cyan"
        eyebrow="Vận hành tòa nhà"
        title="Quản Lý Hộ Gia Đình"
        description="Quản lý thành viên cư trú theo căn hộ, duyệt hồ sơ chuyển đến và xác nhận chuyển đi."
      />

      {notice && <AlertBanner type={notice.type} message={notice.text} onClose={() => setNotice(null)} />}

      <div className="bg-white p-4 rounded-xl border border-slate-200 flex flex-col md:flex-row gap-3">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Tìm theo họ tên thành viên hoặc số phòng..."
          className="flex-1 h-11 px-3 border border-slate-300 rounded-lg text-sm"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-11 px-3 border border-slate-300 rounded-lg text-sm bg-white"
        >
          <option value="">-- Tất cả trạng thái --</option>
          {Object.entries(STATUS_BADGE).map(([k, v]) => (
            <option key={k} value={k}>{v.label}</option>
          ))}
        </select>
        {canCreate && (
          <Button variant="primary" onClick={() => setCreateOpen(true)}>
            + Thêm thành viên
          </Button>
        )}
      </div>

      {error && <AlertBanner type="error" message={error} />}

      {loading ? (
        <LoadingSpinner text="Đang tải hồ sơ hộ gia đình..." />
      ) : items.length === 0 ? (
        <EmptyState title="Chưa có thành viên hộ gia đình" description="Không có hồ sơ phù hợp với bộ lọc hiện tại." />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="bg-slate-50 border-b text-xs font-bold uppercase text-slate-600">
                  <th className="px-4 py-3">Căn hộ</th>
                  <th className="px-4 py-3">Họ và tên</th>
                  <th className="px-4 py-3">Quan hệ / Loại</th>
                  <th className="px-4 py-3">Điện thoại</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((m) => {
                  const st = STATUS_BADGE[m.status] || { label: m.status, variant: 'neutral' as const };
                  return (
                    <tr key={m.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-bold">{m.room?.roomNumber || `#${m.roomId}`}</td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{m.fullName}</div>
                        {m.linkedUser && (
                          <div className="text-[11px] text-slate-500">TK: {m.linkedUser.username}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div>{REL_LABELS[m.relationship] || m.relationship}</div>
                        <div className="text-slate-500">{TYPE_LABELS[m.memberType] || m.memberType}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">{m.phone || '-'}</td>
                      <td className="px-4 py-3">
                        <Badge variant={st.variant} dot>{st.label}</Badge>
                        {m.rejectionReason && <div className="text-[11px] text-rose-600 mt-1">{m.rejectionReason}</div>}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-2">
                          {canApprove && m.status === 'PENDING_APPROVAL' && (
                            <>
                              <Button size="sm" variant="primary" onClick={() => void handleAction(m.id, 'approve')}>Duyệt</Button>
                              <Button size="sm" variant="danger" onClick={() => { setRejectTarget(m); setRejectReason(''); }}>Từ chối</Button>
                            </>
                          )}
                          {canApprove && m.status === 'APPROVED' && (
                            <Button size="sm" variant="secondary" onClick={() => void handleAction(m.id, 'move-out')}>Chuyển đi</Button>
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

      <Modal isOpen={createOpen} onClose={() => !submitting && setCreateOpen(false)} title="Đăng Ký Thành Viên Hộ Gia Đình">
        <form onSubmit={handleCreate} className="space-y-3">
          <div>
            <label className="block text-xs font-bold mb-1">ID Căn hộ *</label>
            <input type="number" min="1" required value={form.roomId} onChange={(e) => setForm({ ...form, roomId: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold mb-1">Họ và tên *</label>
            <input required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold mb-1">Quan hệ</label>
              <select value={form.relationship} onChange={(e) => setForm({ ...form, relationship: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm bg-white">
                {Object.entries(REL_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Loại cư trú</label>
              <select value={form.memberType} onChange={(e) => setForm({ ...form, memberType: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm bg-white">
                {Object.entries(TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-bold mb-1">Số điện thoại (tùy chọn)</label>
            <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Lưu đăng ký</Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={rejectTarget !== null} onClose={() => setRejectTarget(null)} title={`Từ chối: ${rejectTarget?.fullName || ''}`}>
        <form onSubmit={handleReject} className="space-y-3">
          <textarea required minLength={3} rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Nhập lý do từ chối..." className="w-full p-3 border rounded-lg text-sm" />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRejectTarget(null)}>Hủy</Button>
            <Button variant="danger" type="submit">Xác nhận từ chối</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
