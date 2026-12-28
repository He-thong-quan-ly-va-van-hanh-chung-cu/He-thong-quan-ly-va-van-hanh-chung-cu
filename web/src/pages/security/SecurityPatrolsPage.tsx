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
} from '../../components/common';

export const SecurityPatrolsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('security_logs.create');
  const canReview = hasPermission('security_logs.review');
  const canResolve = hasPermission('security_logs.resolve');

  const [logs, setLogs] = useState<any[]>([]);
  const [filterType, setFilterType] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({ eventType: 'PATROL_CHECKPOINT', severity: 'INFO', location: '', checkpointCode: '', description: '', isSensitive: false });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const p = new URLSearchParams({ limit: '50' });
      if (filterType) p.set('eventType', filterType);
      const res = (await axiosClient.get(`${API_ENDPOINTS.SECURITY_LOGS.LIST}?${p.toString()}`)) as unknown as ApiEnvelope<any[]>;
      setLogs(Array.isArray(res?.data) ? res.data : []);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải nhật ký an ninh.');
    } finally {
      setLoading(false);
    }
  }, [filterType]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      await axiosClient.post(API_ENDPOINTS.SECURITY_LOGS.CREATE, {
        eventType: form.eventType,
        severity: form.severity,
        location: form.location.trim(),
        checkpointCode: form.checkpointCode.trim() || undefined,
        description: form.description.trim(),
        isSensitive: form.isSensitive,
      });
      setCreateOpen(false);
      setForm({ eventType: 'PATROL_CHECKPOINT', severity: 'INFO', location: '', checkpointCode: '', description: '', isSensitive: false });
      setNotice({ type: 'success', text: 'Đã ghi nhận nhật ký an ninh (append-only).' });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Ghi nhật ký thất bại.' });
    } finally {
      setSubmitting(false);
    }
  };

  const appendChain = async (url: string, requireAction: boolean, msg: string) => {
    const description = window.prompt('Nội dung cập nhật (tối thiểu 3 ký tự):');
    if (!description || description.trim().length < 3) return;
    let actionTaken: string | undefined;
    if (requireAction) {
      const actText = window.prompt('Hành động xử lý bắt buộc (tối thiểu 3 ký tự):');
      if (!actText || actText.trim().length < 3) return;
      actionTaken = actText.trim();
    }
    try {
      await axiosClient.post(url, { description: description.trim(), actionTaken });
      setNotice({ type: 'success', text: msg });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Thao tác thất bại.' });
    }
  };

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="rose"
        eyebrow="Ca trực & An ninh"
        title="Nhật Ký Tuần Tra & Sự Cố An Ninh"
        description="Sổ nhật ký bất biến (append-only, chặn UPDATE/DELETE/TRUNCATE ở tầng PostgreSQL). Sự cố xử lý bằng chuỗi follow-up/resolve."
      />

      {notice && <AlertBanner type={notice.type} message={notice.text} onClose={() => setNotice(null)} />}
      {error && <AlertBanner type="error" message={error} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="h-10 px-3 border rounded-lg text-sm bg-white">
          <option value="">Tất cả loại sự kiện</option>
          <option value="PATROL_CHECKPOINT">Tuần tra (PATROL_CHECKPOINT)</option>
          <option value="INCIDENT_REPORTED">Sự cố (INCIDENT_REPORTED)</option>
          <option value="SHIFT_HANDOVER">Bàn giao ca (SHIFT_HANDOVER)</option>
          <option value="ACCESS_EXCEPTION">Ngoại lệ ra vào</option>
        </select>
        {canCreate && <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>+ Ghi nhật ký</Button>}
      </div>

      {loading ? (
        <LoadingSpinner text="Đang tải nhật ký an ninh..." />
      ) : logs.length === 0 ? (
        <EmptyState title="Chưa có nhật ký" description="Chưa có bản ghi an ninh phù hợp bộ lọc." />
      ) : (
        <Card>
          <div className="divide-y divide-slate-100">
            {logs.map((l) => {
              const isResolved = (l.followUpLogs || []).some((f: any) => f.eventType === 'INCIDENT_RESOLVED');
              return (
                <div key={l.id} className="p-4 text-sm space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-rose-700">{l.logNumber}</span>
                      <Badge variant={l.severity === 'CRITICAL' || l.severity === 'HIGH' ? 'danger' : l.severity === 'WARNING' ? 'warning' : 'neutral'}>{l.severity}</Badge>
                      <Badge variant="sky">{l.eventType}</Badge>
                      {l.isSensitive && <Badge variant="danger">Nhạy cảm</Badge>}
                      {l.eventType === 'INCIDENT_REPORTED' && (
                        <Badge variant={isResolved ? 'success' : 'warning'}>{isResolved ? 'Đã xử lý' : 'Đang mở'}</Badge>
                      )}
                    </div>
                    <span className="text-xs text-slate-500">{new Date(l.occurredAt).toLocaleString('vi-VN')}</span>
                  </div>
                  <div className="text-xs text-slate-600">
                    Vị trí: <b>{l.location}</b> {l.checkpointCode ? `(${l.checkpointCode})` : ''} · Ghi bởi: <b>{l.recordedBy?.fullName}</b>
                  </div>
                  <p className="whitespace-pre-wrap">{l.description}</p>
                  {l.eventType === 'INCIDENT_REPORTED' && !isResolved && (
                    <div className="flex gap-2">
                      {canReview && (
                        <Button size="sm" variant="secondary" onClick={() => void appendChain(API_ENDPOINTS.SECURITY_LOGS.FOLLOW_UP(l.id), false, 'Đã thêm theo dõi sự cố.')}>
                          Theo dõi tiếp
                        </Button>
                      )}
                      {canResolve && (
                        <Button size="sm" variant="primary" onClick={() => void appendChain(API_ENDPOINTS.SECURITY_LOGS.RESOLVE(l.id), true, 'Đã đóng sự cố an ninh.')}>
                          Đóng sự cố
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Ghi Nhật Ký An Ninh / Tuần Tra">
        <form onSubmit={handleCreate} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <select value={form.eventType} onChange={(e) => setForm({ ...form, eventType: e.target.value })} className="h-10 px-3 border rounded-lg text-sm bg-white">
              <option value="PATROL_CHECKPOINT">Điểm tuần tra</option>
              <option value="INCIDENT_REPORTED">Báo cáo sự cố an ninh</option>
              <option value="ACCESS_EXCEPTION">Ngoại lệ ra vào</option>
              <option value="VEHICLE_VERIFICATION">Xác minh phương tiện</option>
              <option value="OTHER">Khác</option>
            </select>
            <select value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })} className="h-10 px-3 border rounded-lg text-sm bg-white">
              <option value="INFO">INFO</option>
              <option value="WARNING">WARNING</option>
              <option value="HIGH">HIGH</option>
              <option value="CRITICAL">CRITICAL</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <input required placeholder="Vị trí *" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            <input placeholder="Mã điểm tuần tra (VD: CP-B1)" value={form.checkpointCode} onChange={(e) => setForm({ ...form, checkpointCode: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
          </div>
          <textarea required minLength={3} rows={3} placeholder="Mô tả chi tiết *" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full p-3 border rounded-lg text-sm" />
          <label className="text-xs flex items-center gap-2">
            <input type="checkbox" checked={form.isSensitive} onChange={(e) => setForm({ ...form, isSensitive: e.target.checked })} />
            Đánh dấu thông tin nhạy cảm (yêu cầu security_logs.view_sensitive)
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Ghi nhận</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
