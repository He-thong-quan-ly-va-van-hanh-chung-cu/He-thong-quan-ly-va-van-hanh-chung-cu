import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope, getStoredUser } from '../../utils/auth';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  FeatureHeader,
  LoadingSpinner,
  Modal,
} from '../../components/common';

export const ShiftsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const me = getStoredUser();
  const canManage = hasPermission('shifts.manage');
  const canAssign = hasPermission('shifts.assign');
  const canCheckIn = hasPermission('shifts.check_in');
  const canCheckOut = hasPermission('shifts.check_out');
  const canHandover = hasPermission('shifts.handover');

  const [tab, setTab] = useState<'SHIFTS' | 'HANDOVERS'>('SHIFTS');
  const [shifts, setShifts] = useState<any[]>([]);
  const [handovers, setHandovers] = useState<any[]>([]);
  const [timezone, setTimezone] = useState('Asia/Ho_Chi_Minh');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [assignShift, setAssignShift] = useState<any | null>(null);
  const [handoverShift, setHandoverShift] = useState<any | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState({
    shiftCode: '',
    title: '',
    department: 'SECURITY',
    startsAt: '',
    endsAt: '',
    notes: '',
  });
  const [assignUserIds, setAssignUserIds] = useState('');
  const [handoverForm, setHandoverForm] = useState({ recipientId: '', location: 'Văn phòng ca trực', summary: '', pendingItems: '' });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [sRes, hRes] = await Promise.all([
        axiosClient.get(`${API_ENDPOINTS.SHIFTS.LIST}?limit=50`) as Promise<ApiEnvelope<any[]> & { meta?: { timezone?: string } }>,
        axiosClient.get(`${API_ENDPOINTS.SHIFTS.HANDOVERS}?limit=30`) as Promise<ApiEnvelope<any[]>>,
      ]);
      setShifts(Array.isArray(sRes?.data) ? sRes.data : []);
      if (sRes?.meta?.timezone) setTimezone(sRes.meta.timezone);
      setHandovers(Array.isArray(hRes?.data) ? hRes.data : []);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải lịch ca trực.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      await axiosClient.post(API_ENDPOINTS.SHIFTS.CREATE, {
        shiftCode: form.shiftCode.trim().toUpperCase(),
        title: form.title.trim(),
        department: form.department,
        startsAt: new Date(form.startsAt).toISOString(),
        endsAt: new Date(form.endsAt).toISOString(),
        notes: form.notes.trim() || undefined,
      });
      setCreateOpen(false);
      setForm({ shiftCode: '', title: '', department: 'SECURITY', startsAt: '', endsAt: '', notes: '' });
      setNotice({ type: 'success', text: 'Đã tạo lịch ca trực mới.' });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể tạo ca trực.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignShift || submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const userIds = assignUserIds.split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
      await axiosClient.post(API_ENDPOINTS.SHIFTS.ASSIGNMENTS(assignShift.id), { userIds });
      setAssignShift(null);
      setAssignUserIds('');
      setNotice({ type: 'success', text: 'Đã phân công nhân sự vào ca trực.' });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Phân công thất bại.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!handoverShift || submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      await axiosClient.post(API_ENDPOINTS.SHIFTS.HANDOVER(handoverShift.id), {
        recipientId: Number(handoverForm.recipientId),
        location: handoverForm.location.trim(),
        summary: handoverForm.summary.trim(),
        pendingItems: handoverForm.pendingItems.trim() || undefined,
      });
      setHandoverShift(null);
      setHandoverForm({ recipientId: '', location: 'Văn phòng ca trực', summary: '', pendingItems: '' });
      setNotice({ type: 'success', text: 'Đã ghi nhận bàn giao ca (append-only SecurityLog).' });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Bàn giao ca thất bại.' });
    } finally {
      setSubmitting(false);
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
        accent="indigo"
        eyebrow="Ca trực & An ninh"
        title="Lịch Trực & Bàn Giao Ca"
        description={`Quản lý ca ngày/đêm qua ngày hôm sau (hiển thị theo múi giờ ${timezone}), chống xếp trùng ca và bàn giao bất biến.`}
      />

      {notice && <AlertBanner type={notice.type} message={notice.text} onClose={() => setNotice(null)} />}
      {error && <AlertBanner type="error" message={error} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <Button size="sm" variant={tab === 'SHIFTS' ? 'primary' : 'secondary'} onClick={() => setTab('SHIFTS')}>
            Lịch ca trực ({shifts.length})
          </Button>
          <Button size="sm" variant={tab === 'HANDOVERS' ? 'primary' : 'secondary'} onClick={() => setTab('HANDOVERS')}>
            Lịch sử bàn giao ({handovers.length})
          </Button>
        </div>
        {canManage && <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>+ Tạo ca trực</Button>}
      </div>

      {loading ? (
        <LoadingSpinner text="Đang tải dữ liệu ca trực..." />
      ) : tab === 'SHIFTS' ? (
        shifts.length === 0 ? (
          <EmptyState title="Chưa có ca trực" description="Tạo lịch trực mới cho các phòng ban." />
        ) : (
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="bg-slate-50 border-b text-xs font-bold uppercase text-slate-600">
                    <th className="px-4 py-3">Mã / Ca trực</th>
                    <th className="px-4 py-3">Phòng ban</th>
                    <th className="px-4 py-3">Thời gian ({timezone})</th>
                    <th className="px-4 py-3">Nhân sự</th>
                    <th className="px-4 py-3">Trạng thái</th>
                    <th className="px-4 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shifts.map((s) => {
                    const myAssign = (s.assignments || []).find((a: any) => a.userId === me?.id);
                    return (
                      <tr key={s.id}>
                        <td className="px-4 py-3">
                          <div className="font-mono text-xs font-bold text-indigo-700">{s.shiftCode}</div>
                          <div className="font-semibold">{s.title}</div>
                        </td>
                        <td className="px-4 py-3 text-xs">{s.department}</td>
                        <td className="px-4 py-3 text-xs font-mono">
                          {new Date(s.startsAt).toLocaleString('vi-VN', { timeZone: timezone })} →{' '}
                          {new Date(s.endsAt).toLocaleString('vi-VN', { timeZone: timezone })}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {(s.assignments || []).length === 0 ? (
                            <Badge variant="warning">Thiếu nhân sự</Badge>
                          ) : (
                            <div className="space-y-1">
                              {s.assignments.map((a: any) => (
                                <div key={a.id} className="flex items-center gap-1.5">
                                  <span>{a.user?.fullName || `#${a.userId}`}</span>
                                  <Badge variant={a.status === 'CHECKED_IN' ? 'success' : a.status === 'CHECKED_OUT' ? 'neutral' : 'sky'}>{a.status}</Badge>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant={s.status === 'IN_PROGRESS' ? 'success' : s.status === 'CANCELLED' ? 'danger' : 'neutral'}>{s.status}</Badge>
                        </td>
                        <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                          {canAssign && s.status !== 'CANCELLED' && s.status !== 'COMPLETED' && (
                            <Button size="sm" variant="secondary" onClick={() => setAssignShift(s)}>Phân công</Button>
                          )}
                          {canCheckIn && myAssign?.status === 'ASSIGNED' && (
                            <Button size="sm" variant="primary" onClick={() => void act(API_ENDPOINTS.SHIFTS.CHECK_IN(s.id), 'Check-in thành công.')}>Vào ca</Button>
                          )}
                          {canCheckOut && myAssign?.status === 'CHECKED_IN' && (
                            <Button size="sm" variant="secondary" onClick={() => void act(API_ENDPOINTS.SHIFTS.CHECK_OUT(s.id), 'Check-out thành công.')}>Ra ca</Button>
                          )}
                          {canHandover && myAssign && (
                            <Button size="sm" variant="secondary" onClick={() => setHandoverShift(s)}>Bàn giao</Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        )
      ) : handovers.length === 0 ? (
        <EmptyState title="Chưa có biên bản bàn giao ca" description="Các biên bản bàn giao ca sẽ xuất hiện tại đây." />
      ) : (
        <Card>
          <div className="divide-y divide-slate-100">
            {handovers.map((h) => (
              <div key={h.id} className="p-4 text-sm space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-indigo-700">{h.logNumber}</span>
                  <span className="text-xs text-slate-500">{new Date(h.occurredAt).toLocaleString('vi-VN', { timeZone: timezone })}</span>
                </div>
                <div className="text-xs text-slate-600">
                  Bàn giao: <b>{h.recordedBy?.fullName}</b> → Nhận: <b>{h.handoverRecipient?.fullName}</b> · Vị trí: {h.location}
                </div>
                <p className="whitespace-pre-wrap text-slate-800">{h.description}</p>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Tạo Lịch Ca Trực Mới">
        <form onSubmit={handleCreate} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <input required placeholder="Mã ca (VD: CA-AN-01) *" value={form.shiftCode} onChange={(e) => setForm({ ...form, shiftCode: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            <select value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} className="h-10 px-3 border rounded-lg text-sm bg-white">
              <option value="SECURITY">SECURITY</option>
              <option value="OPERATIONS">OPERATIONS</option>
              <option value="RECEPTION">RECEPTION</option>
              <option value="TECHNICAL">TECHNICAL</option>
              <option value="ACCOUNTING">ACCOUNTING</option>
              <option value="OTHER">OTHER</option>
            </select>
          </div>
          <input required placeholder="Tiêu đề ca trực *" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <div className="grid grid-cols-2 gap-3">
            <input required type="datetime-local" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            <input required type="datetime-local" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Tạo ca trực</Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={assignShift !== null} onClose={() => setAssignShift(null)} title={`Phân công — ${assignShift?.shiftCode || ''}`}>
        <form onSubmit={handleAssign} className="space-y-3">
          <input required placeholder="Danh sách ID nhân viên (VD: 4, 7)" value={assignUserIds} onChange={(e) => setAssignUserIds(e.target.value)} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setAssignShift(null)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Lưu phân công</Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={handoverShift !== null} onClose={() => setHandoverShift(null)} title={`Bàn giao ca — ${handoverShift?.shiftCode || ''}`}>
        <form onSubmit={handleHandover} className="space-y-3">
          <input required type="number" min="1" placeholder="ID người nhận bàn giao *" value={handoverForm.recipientId} onChange={(e) => setHandoverForm({ ...handoverForm, recipientId: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <input required placeholder="Vị trí bàn giao *" value={handoverForm.location} onChange={(e) => setHandoverForm({ ...handoverForm, location: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <textarea required minLength={5} rows={3} placeholder="Tóm tắt tình trạng ca trực *" value={handoverForm.summary} onChange={(e) => setHandoverForm({ ...handoverForm, summary: e.target.value })} className="w-full p-3 border rounded-lg text-sm" />
          <textarea rows={2} placeholder="Công việc / sự cố tồn đọng" value={handoverForm.pendingItems} onChange={(e) => setHandoverForm({ ...handoverForm, pendingItems: e.target.value })} className="w-full p-3 border rounded-lg text-sm" />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setHandoverShift(null)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Xác nhận bàn giao</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
