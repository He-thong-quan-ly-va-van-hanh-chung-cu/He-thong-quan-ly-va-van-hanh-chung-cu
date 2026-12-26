import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope } from '../../utils/auth';
import { executeDirectSignedUpload } from '../../utils/mediaUpload';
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

interface BuildingDocRow {
  id: number;
  title: string;
  category: string;
  description?: string | null;
  content?: string | null;
  visibility: 'RESIDENTS' | 'STAFF_ONLY';
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  version: number;
  hasAttachment?: boolean;
  publishedAt?: string | null;
  createdAt: string;
}

const CAT_LABELS: Record<string, string> = {
  REGULATIONS: 'Nội quy chung cư',
  UTILITY_GUIDE: 'Hướng dẫn tiện ích',
  VEHICLE_PROCESS: 'Quy trình gửi xe',
  MOVE_IN_OUT: 'Chuyển đến/đi',
  FIRE_SAFETY: 'Phòng cháy chữa cháy',
  RESIDENT_INFO: 'Thông tin cư dân',
  INTERNAL_SOP: 'Quy trình nội bộ',
  OTHER: 'Khác',
};

const DOC_STATUS_BADGE: Record<string, { label: string; variant: 'warning' | 'success' | 'neutral' }> = {
  DRAFT: { label: 'Bản nháp', variant: 'warning' },
  PUBLISHED: { label: 'Đã phát hành', variant: 'success' },
  ARCHIVED: { label: 'Đã lưu trữ', variant: 'neutral' },
};

export const DocumentsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('documents.manage');
  const canPublish = hasPermission('documents.publish');
  const canUpload = hasPermission('media.upload_documents');

  const [items, setItems] = useState<BuildingDocRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [visFilter, setVisFilter] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    title: '',
    category: 'REGULATIONS',
    visibility: 'RESIDENTS',
    description: '',
    content: '',
    previousVersionId: undefined as number | undefined,
  });
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async (targetPage = 1) => {
    setLoading(true);
    setError('');
    try {
      const p = new URLSearchParams({ page: String(targetPage), limit: '15' });
      if (search.trim()) p.set('search', search.trim());
      if (categoryFilter) p.set('category', categoryFilter);
      if (statusFilter) p.set('status', statusFilter);
      if (visFilter) p.set('visibility', visFilter);
      const res = (await axiosClient.get(`${API_ENDPOINTS.DOCUMENTS.LIST}?${p.toString()}`)) as unknown as ApiEnvelope<BuildingDocRow[]>;
      setItems(Array.isArray(res?.data) ? res.data : []);
      setPage(res?.pagination?.page || targetPage);
      setTotalPages(res?.pagination?.totalPages || 1);
      setTotal(res?.pagination?.total || 0);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải danh sách tài liệu.');
    } finally {
      setLoading(false);
    }
  }, [search, categoryFilter, statusFilter, visFilter]);

  useEffect(() => {
    void load(1);
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      let mediaAssetId: number | undefined;
      if (selectedFile && canUpload) {
        const uploaded = await executeDirectSignedUpload(selectedFile, {
          purpose: 'documents',
          apiClient: axiosClient,
        });
        mediaAssetId = uploaded.id;
      }
      await axiosClient.post(API_ENDPOINTS.DOCUMENTS.CREATE, {
        title: form.title.trim(),
        category: form.category,
        visibility: form.visibility,
        description: form.description.trim() || undefined,
        content: form.content.trim() || undefined,
        mediaAssetId,
        previousVersionId: form.previousVersionId,
      });
      setModalOpen(false);
      setSelectedFile(null);
      setForm({ title: '', category: 'REGULATIONS', visibility: 'RESIDENTS', description: '', content: '', previousVersionId: undefined });
      setNotice({ type: 'success', text: 'Đã tạo bản nháp tài liệu.' });
      await load(1);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể lưu tài liệu.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownload = async (id: number) => {
    try {
      const res = (await axiosClient.get(API_ENDPOINTS.DOCUMENTS.DOWNLOAD(id))) as unknown as ApiEnvelope<{ accessUrl: string }>;
      if (res?.data?.accessUrl) window.open(res.data.accessUrl, '_blank', 'noopener,noreferrer');
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể tải tài liệu.' });
    }
  };

  const handleLifecycle = async (id: number, action: 'publish' | 'archive') => {
    try {
      if (action === 'publish') await axiosClient.post(API_ENDPOINTS.DOCUMENTS.PUBLISH(id));
      else await axiosClient.post(API_ENDPOINTS.DOCUMENTS.ARCHIVE(id), { reason: 'Lưu trữ tài liệu cũ' });
      setNotice({ type: 'success', text: action === 'publish' ? 'Đã phát hành tài liệu.' : 'Đã lưu trữ tài liệu.' });
      await load(page);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Thao tác thất bại.' });
    }
  };

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="slate"
        eyebrow="Vận hành tòa nhà"
        title="Quản Lý Tài Liệu Tòa Nhà"
        description="Phát hành nội quy, hướng dẫn cư dân và quy trình nội bộ qua lưu trữ có chữ ký (Signed URL)."
      />

      {notice && <AlertBanner type={notice.type} message={notice.text} onClose={() => setNotice(null)} />}

      <div className="bg-white p-4 rounded-xl border border-slate-200 flex flex-col lg:flex-row gap-3">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm theo tiêu đề tài liệu..." className="flex-1 h-11 px-3 border rounded-lg text-sm" />
        <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="h-11 px-3 border rounded-lg text-sm bg-white">
          <option value="">-- Danh mục --</option>
          {Object.entries(CAT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={visFilter} onChange={(e) => setVisFilter(e.target.value)} className="h-11 px-3 border rounded-lg text-sm bg-white">
          <option value="">-- Hiển thị --</option>
          <option value="RESIDENTS">Cư dân</option>
          <option value="STAFF_ONLY">Nội bộ BQL</option>
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-11 px-3 border rounded-lg text-sm bg-white">
          <option value="">-- Trạng thái --</option>
          {Object.entries(DOC_STATUS_BADGE).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        {canManage && <Button variant="primary" onClick={() => setModalOpen(true)}>+ Tạo tài liệu</Button>}
      </div>

      {error && <AlertBanner type="error" message={error} />}

      {loading ? (
        <LoadingSpinner text="Đang tải tài liệu..." />
      ) : items.length === 0 ? (
        <EmptyState title="Chưa có tài liệu" description="Không có tài liệu phù hợp với bộ lọc." />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="bg-slate-50 border-b text-xs font-bold uppercase text-slate-600">
                  <th className="px-4 py-3">Tiêu đề</th>
                  <th className="px-4 py-3">Danh mục</th>
                  <th className="px-4 py-3">Phạm vi</th>
                  <th className="px-4 py-3">Phiên bản</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((d) => {
                  const st = DOC_STATUS_BADGE[d.status] || { label: d.status, variant: 'neutral' as const };
                  return (
                    <tr key={d.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{d.title}</div>
                        {d.description && <div className="text-xs text-slate-500">{d.description}</div>}
                      </td>
                      <td className="px-4 py-3 text-xs">{CAT_LABELS[d.category] || d.category}</td>
                      <td className="px-4 py-3">
                        <Badge variant={d.visibility === 'STAFF_ONLY' ? 'danger' : 'info'}>
                          {d.visibility === 'STAFF_ONLY' ? 'Nội bộ BQL' : 'Cư dân'}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">v{d.version}</td>
                      <td className="px-4 py-3"><Badge variant={st.variant} dot>{st.label}</Badge></td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex flex-wrap justify-end gap-2">
                          {d.hasAttachment && <Button size="sm" variant="secondary" onClick={() => void handleDownload(d.id)}>Tải tệp</Button>}
                          {canPublish && d.status === 'DRAFT' && <Button size="sm" variant="primary" onClick={() => void handleLifecycle(d.id, 'publish')}>Phát hành</Button>}
                          {canManage && d.status === 'PUBLISHED' && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setForm({
                                  title: d.title,
                                  category: d.category,
                                  visibility: d.visibility,
                                  description: d.description || '',
                                  content: d.content || '',
                                  previousVersionId: d.id,
                                });
                                setModalOpen(true);
                              }}
                            >
                              Phiên bản mới
                            </Button>
                          )}
                          {canManage && d.status !== 'ARCHIVED' && <Button size="sm" variant="danger" onClick={() => void handleLifecycle(d.id, 'archive')}>Lưu trữ</Button>}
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

      <Modal isOpen={modalOpen} onClose={() => !submitting && setModalOpen(false)} title={form.previousVersionId ? 'Tạo Phiên Bản Mới' : 'Tạo Bản Nháp Tài Liệu'}>
        <form onSubmit={handleSave} className="space-y-3">
          <div><label className="block text-xs font-bold mb-1">Tiêu đề *</label><input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="block text-xs font-bold mb-1">Danh mục</label><select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm bg-white">{Object.entries(CAT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div><label className="block text-xs font-bold mb-1">Hiển thị</label><select value={form.visibility} onChange={(e) => setForm({ ...form, visibility: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm bg-white"><option value="RESIDENTS">Cư dân</option><option value="STAFF_ONLY">Nội bộ BQL</option></select></div>
          </div>
          <div><label className="block text-xs font-bold mb-1">Mô tả ngắn</label><input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" /></div>
          <div><label className="block text-xs font-bold mb-1">Nội dung văn bản</label><textarea rows={4} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} className="w-full p-3 border rounded-lg text-sm" /></div>
          {canUpload && (
            <div>
              <label className="block text-xs font-bold mb-1">Tệp đính kèm PDF / Ảnh (tối đa 10 MB)</label>
              <input type="file" accept=".pdf,image/jpeg,image/png,image/webp" onChange={(e) => setSelectedFile(e.target.files?.[0] || null)} className="text-xs" />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Lưu bản nháp</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
