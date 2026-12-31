import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
  documentCode?: string | null;
  category: string;
  description?: string | null;
  content?: string | null;
  visibility: 'RESIDENTS' | 'STAFF_ONLY';
  status: 'DRAFT' | 'PENDING_REVIEW' | 'PUBLISHED' | 'REJECTED' | 'WITHDRAWN' | 'ARCHIVED';
  version: number;
  hasAttachment?: boolean;
  sourceAuthority?: string | null;
  sourceReference?: string | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  lastReviewedAt?: string | null;
  ingestionStatus?: 'NOT_PROCESSED' | 'EXTRACTED' | 'NEEDS_MANUAL_REVIEW' | 'FAILED';
  publishedAt?: string | null;
  createdAt: string;
}

const MAX_DESCRIPTION_LENGTH = 1000;
const MAX_CONTENT_LENGTH = 100000;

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

const DOC_STATUS_BADGE: Record<string, { label: string; variant: 'warning' | 'success' | 'danger' | 'neutral' }> = {
  DRAFT: { label: 'Bản nháp', variant: 'neutral' },
  PENDING_REVIEW: { label: 'Chờ phê duyệt', variant: 'warning' },
  PUBLISHED: { label: 'Đã phát hành', variant: 'success' },
  REJECTED: { label: 'Từ chối', variant: 'danger' },
  WITHDRAWN: { label: 'Đã thu hồi', variant: 'danger' },
  ARCHIVED: { label: 'Đã lưu trữ', variant: 'neutral' },
};

const INGESTION_STATUS_BADGE: Record<string, { label: string; variant: 'neutral' | 'success' | 'warning' | 'danger' }> = {
  NOT_PROCESSED: { label: 'Chưa trích xuất', variant: 'neutral' },
  EXTRACTED: { label: 'Đã trích xuất', variant: 'success' },
  NEEDS_MANUAL_REVIEW: { label: 'Cần rà soát', variant: 'warning' },
  FAILED: { label: 'Lỗi trích xuất', variant: 'danger' },
};

function toDateInputValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function formatDateRange(from?: string | null, to?: string | null): string {
  const f = toDateInputValue(from);
  const t = toDateInputValue(to);
  if (!f && !t) return 'Không giới hạn';
  if (f && !t) return `Từ ${f}`;
  if (!f && t) return `Đến ${t}`;
  return `${f} → ${t}`;
}

const INITIAL_FORM = {
  title: '',
  documentCode: '',
  category: 'REGULATIONS',
  visibility: 'RESIDENTS',
  sourceAuthority: '',
  sourceReference: '',
  effectiveFrom: '',
  effectiveTo: '',
  lastReviewedAt: '',
  description: '',
  content: '',
  previousVersionId: undefined as number | undefined,
};

export const DocumentsPage: React.FC = () => {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const canManage = hasPermission('documents.manage');
  const canReviewOrPublish = hasPermission('documents.review') || hasPermission('documents.publish') || hasPermission('documents.withdraw');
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
  const [form, setForm] = useState(INITIAL_FORM);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isInternalSop = form.category === 'INTERNAL_SOP';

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

  const handleCategoryChange = (nextCategory: string) => {
    setForm((prev) => ({
      ...prev,
      category: nextCategory,
      visibility: nextCategory === 'INTERNAL_SOP' ? 'STAFF_ONLY' : prev.visibility,
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (form.description.length > MAX_DESCRIPTION_LENGTH) {
      setNotice({ type: 'error', text: `Mô tả ngắn không được vượt quá ${MAX_DESCRIPTION_LENGTH} ký tự.` });
      return;
    }
    if (form.content.length > MAX_CONTENT_LENGTH) {
      setNotice({ type: 'error', text: `Nội dung văn bản không được vượt quá ${MAX_CONTENT_LENGTH} ký tự.` });
      return;
    }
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
        documentCode: form.documentCode.trim() || undefined,
        category: form.category,
        visibility: form.category === 'INTERNAL_SOP' ? 'STAFF_ONLY' : form.visibility,
        sourceAuthority: form.sourceAuthority.trim() || undefined,
        sourceReference: form.sourceReference.trim() || undefined,
        effectiveFrom: form.effectiveFrom ? `${form.effectiveFrom}T00:00:00.000Z` : undefined,
        effectiveTo: form.effectiveTo ? `${form.effectiveTo}T23:59:59.999Z` : undefined,
        lastReviewedAt: form.lastReviewedAt ? `${form.lastReviewedAt}T00:00:00.000Z` : undefined,
        description: form.description.trim() || undefined,
        content: form.content.trim() || undefined,
        mediaAssetId,
        previousVersionId: form.previousVersionId,
      });
      setModalOpen(false);
      setSelectedFile(null);
      setForm(INITIAL_FORM);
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

  const handleArchive = async (id: number) => {
    try {
      await axiosClient.post(API_ENDPOINTS.DOCUMENTS.ARCHIVE(id), { reason: 'Lưu trữ tài liệu không còn sử dụng' });
      setNotice({ type: 'success', text: 'Đã lưu trữ tài liệu.' });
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
        description="Phát hành nội quy, hướng dẫn cư dân và quy trình nội bộ có nguồn gốc rõ ràng qua lưu trữ có chữ ký (Signed URL)."
      />

      {notice && <AlertBanner type={notice.type} message={notice.text} onClose={() => setNotice(null)} />}

      <div className="bg-white p-4 rounded-xl border border-slate-200 flex flex-col lg:flex-row gap-3">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm theo tiêu đề hoặc mã tài liệu..." className="flex-1 h-11 px-3 border rounded-lg text-sm" />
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
        {canManage && <Button variant="primary" onClick={() => { setForm(INITIAL_FORM); setSelectedFile(null); setModalOpen(true); }}>+ Tạo tài liệu</Button>}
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
                  <th className="px-4 py-3">Tài liệu / Mã</th>
                  <th className="px-4 py-3">Danh mục</th>
                  <th className="px-4 py-3">Phạm vi</th>
                  <th className="px-4 py-3">Phiên bản</th>
                  <th className="px-4 py-3">Hiệu lực (UTC)</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3">Trích xuất</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((d) => {
                  const st = DOC_STATUS_BADGE[d.status] || { label: d.status, variant: 'neutral' as const };
                  const ing = INGESTION_STATUS_BADGE[d.ingestionStatus || 'NOT_PROCESSED'] || INGESTION_STATUS_BADGE.NOT_PROCESSED;
                  return (
                    <tr key={d.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{d.title}</div>
                        {d.documentCode && <div className="font-mono text-xs text-slate-600">{d.documentCode}</div>}
                        {d.description && <div className="text-xs text-slate-500">{d.description}</div>}
                      </td>
                      <td className="px-4 py-3 text-xs">{CAT_LABELS[d.category] || d.category}</td>
                      <td className="px-4 py-3">
                        <Badge variant={d.visibility === 'STAFF_ONLY' ? 'danger' : 'info'}>
                          {d.visibility === 'STAFF_ONLY' ? 'Nội bộ BQL' : 'Cư dân'}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">v{d.version}</td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">{formatDateRange(d.effectiveFrom, d.effectiveTo)}</td>
                      <td className="px-4 py-3"><Badge variant={st.variant} dot>{st.label}</Badge></td>
                      <td className="px-4 py-3"><Badge variant={ing.variant}>{ing.label}</Badge></td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex flex-wrap justify-end gap-2">
                          {d.hasAttachment && <Button size="sm" variant="secondary" onClick={() => void handleDownload(d.id)}>Tải tệp</Button>}
                          {(canManage || canReviewOrPublish) && (d.status === 'DRAFT' || d.status === 'PENDING_REVIEW' || d.status === 'PUBLISHED') && (
                            <Button size="sm" variant="primary" onClick={() => navigate('/admin/knowledge-base')}>
                              {d.status === 'DRAFT' ? 'Gửi duyệt' : 'Xử lý duyệt'}
                            </Button>
                          )}
                          {canManage && d.status === 'PUBLISHED' && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setForm({
                                  title: d.title,
                                  documentCode: d.documentCode || '',
                                  category: d.category,
                                  visibility: d.category === 'INTERNAL_SOP' ? 'STAFF_ONLY' : d.visibility,
                                  sourceAuthority: d.sourceAuthority || '',
                                  sourceReference: d.sourceReference || '',
                                  effectiveFrom: toDateInputValue(d.effectiveFrom),
                                  effectiveTo: toDateInputValue(d.effectiveTo),
                                  lastReviewedAt: toDateInputValue(d.lastReviewedAt),
                                  description: d.description || '',
                                  content: d.content || '',
                                  previousVersionId: d.id,
                                });
                                setSelectedFile(null);
                                setModalOpen(true);
                              }}
                            >
                              Phiên bản mới
                            </Button>
                          )}
                          {canManage && (d.status === 'DRAFT' || d.status === 'REJECTED' || d.status === 'WITHDRAWN') && (
                            <Button size="sm" variant="danger" onClick={() => void handleArchive(d.id)}>Lưu trữ</Button>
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

      <Modal isOpen={modalOpen} onClose={() => !submitting && setModalOpen(false)} title={form.previousVersionId ? 'Tạo Phiên Bản Mới' : 'Tạo Bản Nháp Tài Liệu'}>
        <form onSubmit={handleSave} className="space-y-3">
          <div><label className="block text-xs font-bold mb-1">Tiêu đề *</label><input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" /></div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold mb-1">Mã tài liệu (bắt buộc khi phát hành)</label>
              <input
                value={form.documentCode}
                readOnly={Boolean(form.previousVersionId && form.documentCode)}
                onChange={(e) => setForm({ ...form, documentCode: e.target.value.toUpperCase() })}
                placeholder="VD: DOC-REG-001"
                className="w-full h-10 px-3 border rounded-lg text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Ngày rà soát gần nhất</label>
              <input type="date" value={form.lastReviewedAt} onChange={(e) => setForm({ ...form, lastReviewedAt: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold mb-1">Cơ quan/bộ phận ban hành</label>
              <input value={form.sourceAuthority} onChange={(e) => setForm({ ...form, sourceAuthority: e.target.value })} placeholder="VD: Ban Quản Lý Tòa Nhà" className="w-full h-10 px-3 border rounded-lg text-sm" />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Mã số/nguồn tham chiếu</label>
              <input value={form.sourceReference} onChange={(e) => setForm({ ...form, sourceReference: e.target.value })} placeholder="VD: QĐ-01/2026/BQL" className="w-full h-10 px-3 border rounded-lg text-sm" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className="block text-xs font-bold mb-1">Danh mục</label><select value={form.category} onChange={(e) => handleCategoryChange(e.target.value)} className="w-full h-10 px-3 border rounded-lg text-sm bg-white">{Object.entries(CAT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div>
              <label className="block text-xs font-bold mb-1">Hiển thị</label>
              <select
                value={isInternalSop ? 'STAFF_ONLY' : form.visibility}
                disabled={isInternalSop}
                onChange={(e) => setForm({ ...form, visibility: e.target.value })}
                className="w-full h-10 px-3 border rounded-lg text-sm bg-white disabled:bg-slate-100"
              >
                <option value="RESIDENTS">Cư dân</option>
                <option value="STAFF_ONLY">Nội bộ BQL</option>
              </select>
              {isInternalSop && <p className="text-[11px] text-rose-600 mt-1">Quy trình nội bộ (INTERNAL_SOP) bắt buộc giới hạn STAFF_ONLY.</p>}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className="block text-xs font-bold mb-1">Hiệu lực từ (UTC)</label><input type="date" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" /></div>
            <div><label className="block text-xs font-bold mb-1">Hiệu lực đến (UTC)</label><input type="date" value={form.effectiveTo} onChange={(e) => setForm({ ...form, effectiveTo: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" /></div>
          </div>
          <div>
            <div className="flex justify-between text-xs font-bold mb-1">
              <label>Mô tả ngắn</label>
              <span className={form.description.length > MAX_DESCRIPTION_LENGTH ? 'text-rose-600 font-mono' : 'text-slate-400 font-mono'}>
                {form.description.length}/{MAX_DESCRIPTION_LENGTH}
              </span>
            </div>
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          </div>
          <div>
            <div className="flex justify-between text-xs font-bold mb-1">
              <label>Nội dung văn bản</label>
              <span className={form.content.length > MAX_CONTENT_LENGTH ? 'text-rose-600 font-mono' : 'text-slate-400 font-mono'}>
                {form.content.length}/{MAX_CONTENT_LENGTH}
              </span>
            </div>
            <textarea rows={4} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} className="w-full p-3 border rounded-lg text-sm" />
          </div>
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
