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

interface AssetRow {
  id: number;
  assetCode: string;
  name: string;
  category: string;
  locationType: 'APARTMENT' | 'COMMON_AREA';
  roomId?: number | null;
  room?: { id: number; roomNumber: string } | null;
  locationDescription?: string | null;
  vendor?: { id: number; vendorCode: string; legalName: string } | null;
  purchaseDate?: string | null;
  warrantyExpiresAt?: string | null;
  purchasePrice?: string | null;
  criticality: string;
  status: 'IN_SERVICE' | 'UNDER_MAINTENANCE' | 'OUT_OF_SERVICE' | 'RETIRED';
  _count?: { maintenancePlans: number; workOrders: number; maintenanceRuns: number };
}

const CAT_LABELS: Record<string, string> = {
  ELECTRICAL: 'Hệ thống điện',
  PLUMBING: 'Cấp thoát nước',
  HVAC: 'Điều hòa / Thông gió',
  ELEVATOR: 'Thang máy',
  FIRE_SAFETY: 'PCCC',
  SECURITY_SYSTEM: 'An ninh / Camera',
  GENERATOR: 'Máy phát điện',
  STRUCTURE: 'Kết cấu',
  FURNITURE: 'Nội thất',
  OTHER: 'Khác',
};

const STATUS_BADGE: Record<string, { label: string; variant: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  IN_SERVICE: { label: 'Đang hoạt động', variant: 'success' },
  UNDER_MAINTENANCE: { label: 'Đang bảo trì', variant: 'warning' },
  OUT_OF_SERVICE: { label: 'Ngừng hoạt động', variant: 'danger' },
  RETIRED: { label: 'Đã thanh lý', variant: 'neutral' },
};

export const AssetsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('assets.create');
  const canRetire = hasPermission('assets.retire');

  const [items, setItems] = useState<AssetRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    assetCode: '',
    name: '',
    category: 'ELEVATOR',
    locationType: 'COMMON_AREA' as 'COMMON_AREA' | 'APARTMENT',
    roomId: '',
    locationDescription: '',
    purchasePrice: '',
    warrantyExpiresAt: '',
    criticality: 'MEDIUM',
  });

  const [historyData, setHistoryData] = useState<any | null>(null);
  const [retireTarget, setRetireTarget] = useState<AssetRow | null>(null);
  const [retireReason, setRetireReason] = useState('');

  const load = useCallback(async (targetPage = 1) => {
    setLoading(true);
    setError('');
    try {
      const p = new URLSearchParams({ page: String(targetPage), limit: '15' });
      if (search.trim()) p.set('search', search.trim());
      if (categoryFilter) p.set('category', categoryFilter);
      if (statusFilter) p.set('status', statusFilter);
      const res = (await axiosClient.get(`${API_ENDPOINTS.ASSETS.LIST}?${p.toString()}`)) as unknown as ApiEnvelope<AssetRow[]>;
      setItems(Array.isArray(res?.data) ? res.data : []);
      setPage(res?.pagination?.page || targetPage);
      setTotalPages(res?.pagination?.totalPages || 1);
      setTotal(res?.pagination?.total || 0);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải danh sách tài sản.');
    } finally {
      setLoading(false);
    }
  }, [search, categoryFilter, statusFilter]);

  useEffect(() => {
    void load(1);
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      await axiosClient.post(API_ENDPOINTS.ASSETS.CREATE, {
        assetCode: form.assetCode.trim().toUpperCase(),
        name: form.name.trim(),
        category: form.category,
        locationType: form.locationType,
        ...(form.locationType === 'APARTMENT'
          ? { roomId: Number(form.roomId) }
          : { locationDescription: form.locationDescription.trim() }),
        ...(form.purchasePrice.trim() ? { purchasePrice: form.purchasePrice.trim() } : {}),
        ...(form.warrantyExpiresAt ? { warrantyExpiresAt: new Date(form.warrantyExpiresAt).toISOString() } : {}),
        criticality: form.criticality,
      });
      setCreateOpen(false);
      setForm({ assetCode: '', name: '', category: 'ELEVATOR', locationType: 'COMMON_AREA', roomId: '', locationDescription: '', purchasePrice: '', warrantyExpiresAt: '', criticality: 'MEDIUM' });
      setNotice({ type: 'success', text: 'Đã tạo hồ sơ tài sản mới.' });
      await load(1);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể tạo tài sản.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetire = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!retireTarget || retireReason.trim().length < 3) return;
    try {
      await axiosClient.post(API_ENDPOINTS.ASSETS.RETIRE(retireTarget.id), { reason: retireReason.trim() });
      setRetireTarget(null);
      setRetireReason('');
      setNotice({ type: 'success', text: 'Đã ngừng sử dụng tài sản.' });
      await load(page);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể ngừng sử dụng tài sản.' });
    }
  };

  const openHistory = async (id: number) => {
    try {
      const res = (await axiosClient.get(API_ENDPOINTS.ASSETS.HISTORY(id))) as unknown as ApiEnvelope<any>;
      setHistoryData(res?.data || null);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể tải lịch sử tài sản.' });
    }
  };

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="emerald"
        eyebrow="Tài sản & Thiết bị"
        title="Quản Lý Tài Sản Tòa Nhà"
        description="Theo dõi mã tài sản, vị trí căn hộ/khu vực chung, bảo hành, kế hoạch bảo trì và lịch sử WorkOrder."
      />

      {notice && <AlertBanner type={notice.type} message={notice.text} onClose={() => setNotice(null)} />}

      <div className="bg-white p-4 rounded-xl border border-slate-200 flex flex-col lg:flex-row gap-3">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm mã tài sản, tên, serial, vị trí..." className="flex-1 h-11 px-3 border rounded-lg text-sm" />
        <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="h-11 px-3 border rounded-lg text-sm bg-white">
          <option value="">-- Tất cả danh mục --</option>
          {Object.entries(CAT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-11 px-3 border rounded-lg text-sm bg-white">
          <option value="">-- Tất cả trạng thái --</option>
          {Object.entries(STATUS_BADGE).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        {canCreate && <Button variant="primary" onClick={() => setCreateOpen(true)}>+ Thêm tài sản</Button>}
      </div>

      {error && <AlertBanner type="error" message={error} />}

      {loading ? (
        <LoadingSpinner text="Đang tải danh sách tài sản..." />
      ) : items.length === 0 ? (
        <EmptyState title="Chưa có tài sản" description="Không có hồ sơ tài sản phù hợp bộ lọc." />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="bg-slate-50 border-b text-xs font-bold uppercase text-slate-600">
                  <th className="px-4 py-3">Mã / Tên</th>
                  <th className="px-4 py-3">Danh mục</th>
                  <th className="px-4 py-3">Vị trí</th>
                  <th className="px-4 py-3">Bảo hành</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((a) => {
                  const st = STATUS_BADGE[a.status] || { label: a.status, variant: 'neutral' as const };
                  return (
                    <tr key={a.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="font-mono text-xs text-emerald-700 font-bold">{a.assetCode}</div>
                        <div className="font-semibold text-slate-900">{a.name}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">{CAT_LABELS[a.category] || a.category}</td>
                      <td className="px-4 py-3 text-xs">
                        {a.locationType === 'APARTMENT'
                          ? `Căn hộ ${a.room?.roomNumber || `#${a.roomId}`}`
                          : a.locationDescription || 'Khu vực chung'}
                      </td>
                      <td className="px-4 py-3 text-xs">{a.warrantyExpiresAt ? a.warrantyExpiresAt.slice(0, 10) : '-'}</td>
                      <td className="px-4 py-3"><Badge variant={st.variant} dot>{st.label}</Badge></td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-2">
                          <Button size="sm" variant="secondary" onClick={() => void openHistory(a.id)}>Lịch sử</Button>
                          {canRetire && a.status !== 'RETIRED' && (
                            <Button size="sm" variant="danger" onClick={() => { setRetireTarget(a); setRetireReason(''); }}>Ngừng dùng</Button>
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

      <Modal isOpen={createOpen} onClose={() => !submitting && setCreateOpen(false)} title="Thêm Tài Sản Mới">
        <form onSubmit={handleCreate} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <input required placeholder="Mã tài sản (VD: ELV-01) *" value={form.assetCode} onChange={(e) => setForm({ ...form, assetCode: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="h-10 px-3 border rounded-lg text-sm bg-white">
              {Object.entries(CAT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <input required placeholder="Tên tài sản *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <div className="grid grid-cols-2 gap-3">
            <select value={form.locationType} onChange={(e) => setForm({ ...form, locationType: e.target.value as 'COMMON_AREA' | 'APARTMENT' })} className="h-10 px-3 border rounded-lg text-sm bg-white">
              <option value="COMMON_AREA">Khu vực chung</option>
              <option value="APARTMENT">Trong căn hộ</option>
            </select>
            {form.locationType === 'APARTMENT' ? (
              <input required type="number" min="1" placeholder="ID Căn hộ *" value={form.roomId} onChange={(e) => setForm({ ...form, roomId: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            ) : (
              <input required placeholder="Mô tả vị trí (VD: Sảnh A) *" value={form.locationDescription} onChange={(e) => setForm({ ...form, locationDescription: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <input type="number" min="0" step="0.01" placeholder="Giá mua (VND)" value={form.purchasePrice} onChange={(e) => setForm({ ...form, purchasePrice: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            <input type="date" value={form.warrantyExpiresAt} onChange={(e) => setForm({ ...form, warrantyExpiresAt: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Lưu tài sản</Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={retireTarget !== null} onClose={() => setRetireTarget(null)} title={`Ngừng sử dụng: ${retireTarget?.assetCode || ''}`}>
        <form onSubmit={handleRetire} className="space-y-3">
          <textarea required minLength={3} rows={3} value={retireReason} onChange={(e) => setRetireReason(e.target.value)} placeholder="Nhập lý do thanh lý/ngừng sử dụng..." className="w-full p-3 border rounded-lg text-sm" />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRetireTarget(null)}>Hủy</Button>
            <Button variant="danger" type="submit">Xác nhận</Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={historyData !== null} onClose={() => setHistoryData(null)} title={`Lịch sử tài sản ${historyData?.asset?.assetCode || ''}`} maxWidth="lg">
        <div className="space-y-3 text-xs max-h-96 overflow-y-auto">
          <div className="font-bold">WorkOrders ({historyData?.workOrders?.length || 0})</div>
          {(historyData?.workOrders || []).map((w: any) => (
            <div key={w.id} className="p-2.5 border rounded-lg bg-slate-50">
              <div className="font-mono font-bold">{w.workOrderNumber} · {w.status}</div>
              <div>{w.title}</div>
              {w.stockTransactions?.length > 0 && (
                <div className="text-slate-600 mt-1">
                  Vật tư: {w.stockTransactions.map((t: any) => `${t.inventoryItem?.sku} (${t.transactionType} ${t.quantity})`).join(', ')}
                </div>
              )}
            </div>
          ))}
          <div className="font-bold pt-2">Đợt bảo trì ({historyData?.maintenanceRuns?.length || 0})</div>
          {(historyData?.maintenanceRuns || []).map((r: any) => (
            <div key={r.id} className="p-2 border rounded-lg">
              {r.plan?.name} · {String(r.scheduledFor).slice(0, 10)} · {r.status}
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
};
