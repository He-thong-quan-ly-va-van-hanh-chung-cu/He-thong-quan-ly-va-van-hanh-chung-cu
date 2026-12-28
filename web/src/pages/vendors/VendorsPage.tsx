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

export const VendorsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('vendors.manage');

  const [items, setItems] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({ vendorCode: '', legalName: '', taxCode: '', contactPerson: '', phone: '', email: '', serviceCategories: '' });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const p = new URLSearchParams({ limit: '50' });
      if (search.trim()) p.set('search', search.trim());
      const res = (await axiosClient.get(`${API_ENDPOINTS.VENDORS.LIST}?${p.toString()}`)) as unknown as ApiEnvelope<any[]>;
      setItems(Array.isArray(res?.data) ? res.data : []);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải danh sách nhà cung cấp.');
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      await axiosClient.post(API_ENDPOINTS.VENDORS.CREATE, {
        vendorCode: form.vendorCode.trim().toUpperCase(),
        legalName: form.legalName.trim(),
        taxCode: form.taxCode.trim() || undefined,
        contactPerson: form.contactPerson.trim() || undefined,
        phone: form.phone.trim() || undefined,
        email: form.email.trim() || undefined,
        serviceCategories: form.serviceCategories.split(',').map((s) => s.trim()).filter(Boolean),
      });
      setCreateOpen(false);
      setForm({ vendorCode: '', legalName: '', taxCode: '', contactPerson: '', phone: '', email: '', serviceCategories: '' });
      setNotice({ type: 'success', text: 'Đã thêm nhà cung cấp mới.' });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể tạo nhà cung cấp.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeactivate = async (id: number) => {
    try {
      await axiosClient.post(API_ENDPOINTS.VENDORS.DEACTIVATE(id), { reason: 'Ngừng hợp tác' });
      setNotice({ type: 'success', text: 'Đã chuyển nhà cung cấp sang ngừng hợp tác.' });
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
        title="Danh Mục Nhà Cung Cấp"
        description="Quản lý mã số thuế chuẩn hóa, lĩnh vực dịch vụ và giữ nguyên lịch sử hợp đồng/chi phí khi ngừng hợp tác."
      />

      {notice && <AlertBanner type={notice.type} message={notice.text} onClose={() => setNotice(null)} />}
      {error && <AlertBanner type="error" message={error} />}

      <div className="bg-white p-4 rounded-xl border border-slate-200 flex flex-col sm:flex-row gap-3">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm mã NCC, tên pháp lý, MST..." className="flex-1 h-11 px-3 border rounded-lg text-sm" />
        {canManage && <Button variant="primary" onClick={() => setCreateOpen(true)}>+ Thêm nhà cung cấp</Button>}
      </div>

      {loading ? (
        <LoadingSpinner text="Đang tải nhà cung cấp..." />
      ) : items.length === 0 ? (
        <EmptyState title="Chưa có nhà cung cấp" description="Không có hồ sơ phù hợp." />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="bg-slate-50 border-b text-xs font-bold uppercase text-slate-600">
                  <th className="px-4 py-3">Mã / Tên pháp lý</th>
                  <th className="px-4 py-3">MST</th>
                  <th className="px-4 py-3">Liên hệ</th>
                  <th className="px-4 py-3">Hợp đồng / Chi</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((v) => (
                  <tr key={v.id}>
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs font-bold text-indigo-700">{v.vendorCode}</div>
                      <div className="font-semibold">{v.legalName}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">{v.taxCode || '-'}</td>
                    <td className="px-4 py-3 text-xs">{v.contactPerson || v.phone || v.email ? `${v.contactPerson || ''} ${v.phone || ''}` : 'Đã ẩn'}</td>
                    <td className="px-4 py-3 text-xs">{v._count?.contracts || 0} HĐ · {v._count?.expenseVouchers || 0} PC</td>
                    <td className="px-4 py-3"><Badge variant={v.status === 'ACTIVE' ? 'success' : 'neutral'}>{v.status}</Badge></td>
                    <td className="px-4 py-3 text-right">
                      {canManage && v.status === 'ACTIVE' && (
                        <Button size="sm" variant="danger" onClick={() => void handleDeactivate(v.id)}>Ngừng hợp tác</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Thêm Nhà Cung Cấp">
        <form onSubmit={handleCreate} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <input required placeholder="Mã NCC (VD: NCC-01) *" value={form.vendorCode} onChange={(e) => setForm({ ...form, vendorCode: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            <input placeholder="Mã số thuế (10-14 số)" value={form.taxCode} onChange={(e) => setForm({ ...form, taxCode: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
          </div>
          <input required placeholder="Tên pháp lý *" value={form.legalName} onChange={(e) => setForm({ ...form, legalName: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <div className="grid grid-cols-2 gap-3">
            <input placeholder="Người liên hệ" value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            <input placeholder="Số điện thoại" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
          </div>
          <input placeholder="Lĩnh vực (ngăn cách dấu phẩy)" value={form.serviceCategories} onChange={(e) => setForm({ ...form, serviceCategories: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Lưu NCC</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
