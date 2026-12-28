import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope, getStoredUser } from '../../utils/auth';
import { formatResidentMoney } from '../../utils/residentPortal';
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

export const ContractsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const currentUserId = getStoredUser()?.id ?? null;
  const canCreate = hasPermission('contracts.create');
  const canApprove = hasPermission('contracts.approve');
  const canTerminate = hasPermission('contracts.terminate');

  const [contracts, setContracts] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [terminateTarget, setTerminateTarget] = useState<any | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    contractNumber: '',
    vendorId: '',
    name: '',
    contractType: 'MAINTENANCE',
    startDate: new Date().toISOString().slice(0, 10),
    endDate: '',
    contractValue: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [cRes, aRes] = await Promise.all([
        axiosClient.get(`${API_ENDPOINTS.CONTRACTS.LIST}?limit=50`) as Promise<ApiEnvelope<any[]>>,
        axiosClient.get(API_ENDPOINTS.CONTRACTS.EXPIRY_ALERTS) as Promise<ApiEnvelope<any[]>>,
      ]);
      setContracts(Array.isArray(cRes?.data) ? cRes.data : []);
      setAlerts(Array.isArray(aRes?.data) ? aRes.data : []);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải danh sách hợp đồng.');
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
      await axiosClient.post(API_ENDPOINTS.CONTRACTS.CREATE, {
        ...form,
        vendorId: Number(form.vendorId),
        startDate: new Date(form.startDate).toISOString(),
        endDate: new Date(form.endDate).toISOString(),
      });
      setCreateOpen(false);
      setNotice({ type: 'success', text: 'Đã tạo bản nháp hợp đồng.' });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể tạo hợp đồng.' });
    } finally {
      setSubmitting(false);
    }
  };

  const act = async (url: string, msg: string, body?: any) => {
    setNotice(null);
    try {
      const res = (await axiosClient.post(url, body)) as unknown as ApiEnvelope<any>;
      setNotice({ type: 'success', text: res?.message || msg });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Thao tác thất bại.' });
    }
  };

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="indigo"
        eyebrow="Đối tác & Hợp đồng"
        title="Quản Lý Hợp Đồng Dịch Vụ"
        description="Quy trình DRAFT → PENDING_APPROVAL → ACTIVE với Maker-Checker, cảnh báo hết hạn 60/30 ngày và liên kết phiếu chi."
      />

      {notice && <AlertBanner type={notice.type} message={notice.text} onClose={() => setNotice(null)} />}
      {error && <AlertBanner type="error" message={error} />}

      {alerts.length > 0 && (
        <AlertBanner
          type="warning"
          message={`Có ${alerts.length} hợp đồng cần lưu ý mốc hết hạn (60 ngày / 30 ngày / đã hết hạn): ${alerts.map((a) => `${a.contractNumber} (${a.reminderType})`).join(', ')}`}
        />
      )}

      <div className="flex justify-end gap-2">
        {canApprove && (
          <Button size="sm" variant="secondary" onClick={() => void act(API_ENDPOINTS.CONTRACTS.DISPATCH_ALERTS, 'Đã phát cảnh báo hết hạn nội bộ.')}>
            Gửi cảnh báo 60/30 ngày
          </Button>
        )}
        {canCreate && <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>+ Tạo hợp đồng</Button>}
      </div>

      {loading ? (
        <LoadingSpinner text="Đang tải hợp đồng..." />
      ) : contracts.length === 0 ? (
        <EmptyState title="Chưa có hợp đồng" description="Bắt đầu bằng cách tạo bản nháp hợp đồng với nhà cung cấp." />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="bg-slate-50 border-b text-xs font-bold uppercase text-slate-600">
                  <th className="px-4 py-3">Số / Tên HĐ</th>
                  <th className="px-4 py-3">Nhà cung cấp</th>
                  <th className="px-4 py-3">Thời hạn</th>
                  <th className="px-4 py-3">Giá trị</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {contracts.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs font-bold text-indigo-700">{c.contractNumber}</div>
                      <div className="font-semibold">{c.name}</div>
                    </td>
                    <td className="px-4 py-3 text-xs">{c.vendor?.legalName}</td>
                    <td className="px-4 py-3 text-xs font-mono">{String(c.startDate).slice(0, 10)} → {String(c.endDate).slice(0, 10)}</td>
                    <td className="px-4 py-3 font-bold text-xs">{formatResidentMoney(c.contractValue)}</td>
                    <td className="px-4 py-3">
                      <Badge variant={c.status === 'ACTIVE' ? 'success' : c.status === 'PENDING_APPROVAL' ? 'warning' : c.status === 'TERMINATED' || c.status === 'EXPIRED' ? 'danger' : 'neutral'}>
                        {c.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right space-x-1">
                      {canCreate && c.status === 'DRAFT' && (
                        <Button size="sm" variant="primary" onClick={() => void act(API_ENDPOINTS.CONTRACTS.SUBMIT(c.id), 'Đã trình duyệt.')}>Trình duyệt</Button>
                      )}
                      {canApprove && c.status === 'PENDING_APPROVAL' && (
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={c.createdById === currentUserId}
                          onClick={() => void act(API_ENDPOINTS.CONTRACTS.APPROVE(c.id), 'Đã phê duyệt hợp đồng.')}
                        >
                          {c.createdById === currentUserId ? 'Chờ người khác duyệt' : 'Duyệt'}
                        </Button>
                      )}
                      {canTerminate && (c.status === 'ACTIVE' || c.status === 'EXPIRED') && (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => setTerminateTarget(c)}
                        >
                          Chấm dứt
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

      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Tạo Bản Nháp Hợp Đồng">
        <form onSubmit={handleCreate} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <input required placeholder="Số HĐ (VD: HD-2026-01) *" value={form.contractNumber} onChange={(e) => setForm({ ...form, contractNumber: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            <input required type="number" min="1" placeholder="ID Nhà cung cấp *" value={form.vendorId} onChange={(e) => setForm({ ...form, vendorId: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
          </div>
          <input required placeholder="Tên hợp đồng *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <div className="grid grid-cols-2 gap-3">
            <input required type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            <input required type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
          </div>
          <input required type="number" min="0" step="0.01" placeholder="Giá trị hợp đồng (VND) *" value={form.contractValue} onChange={(e) => setForm({ ...form, contractValue: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Lưu bản nháp</Button>
          </div>
        </form>
      </Modal>
      <ActionPromptModal
        isOpen={Boolean(terminateTarget)}
        onClose={() => setTerminateTarget(null)}
        title={`Chấm dứt hợp đồng ${terminateTarget?.contractNumber || ''}`}
        description="Vui lòng ghi rõ lý do chấm dứt để lưu trữ hồ sơ và kiểm toán."
        fieldLabel="Lý do chấm dứt hợp đồng"
        fieldPlaceholder="Nhập lý do tối thiểu 3 ký tự..."
        confirmLabel="Xác nhận chấm dứt"
        confirmVariant="danger"
        minLength={3}
        isLoading={submitting}
        onConfirm={async ({ primary }) => {
          if (!terminateTarget) return;
          setSubmitting(true);
          try {
            await act(API_ENDPOINTS.CONTRACTS.TERMINATE(terminateTarget.id), 'Đã chấm dứt.', { reason: primary });
            setTerminateTarget(null);
          } finally {
            setSubmitting(false);
          }
        }}
      />
    </div>
  );
};
