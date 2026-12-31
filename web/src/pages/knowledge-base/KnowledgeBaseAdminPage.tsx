import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope } from '../../utils/auth';
import {
  AI_INDEXING_HONEST_STATUS,
  KM_CATEGORY_LABELS,
  KM_DEPARTMENT_LABELS,
  KM_INGESTION_META,
  KM_STATUS_META,
  getEffectiveStateMeta,
} from '../../utils/knowledgeBase';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  FeatureHeader,
  LoadingSpinner,
  Pagination,
  StatCard,
} from '../../components/common';
import { KnowledgeUploadModal } from './KnowledgeUploadModal';
import { KnowledgeDetailModal } from './KnowledgeDetailModal';
import { EMPTY_KM_FORM, KmDocumentRecord, KmDocumentSummary, KmUploadFormState } from './types';

type QueueTab = 'all' | 'review' | 'manual_review';

function toDateInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

export const KnowledgeBaseAdminPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('documents.manage');
  const canUploadMedia = hasPermission('media.upload_documents');

  const [tab, setTab] = useState<QueueTab>('all');
  const [summary, setSummary] = useState<KmDocumentSummary | null>(null);
  const [items, setItems] = useState<KmDocumentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [visibilityFilter, setVisibilityFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [effectiveFilter, setEffectiveFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [fileTypeFilter, setFileTypeFilter] = useState('');

  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadForm, setUploadForm] = useState<KmUploadFormState>(EMPTY_KM_FORM);
  const [detailId, setDetailId] = useState<number | null>(null);

  const loadSummary = useCallback(async () => {
    try {
      const res = (await axiosClient.get(API_ENDPOINTS.DOCUMENTS.SUMMARY)) as unknown as ApiEnvelope<KmDocumentSummary>;
      setSummary(res?.data ?? null);
    } catch {
      // Summary error is non-fatal when list error is shown
    }
  }, []);

  const loadList = useCallback(
    async (targetPage = 1) => {
      setLoading(true);
      setError('');
      try {
        const p = new URLSearchParams({ page: String(targetPage), limit: '12' });
        if (search.trim()) p.set('search', search.trim());
        if (categoryFilter) p.set('category', categoryFilter);
        if (visibilityFilter) p.set('visibility', visibilityFilter);
        if (effectiveFilter) p.set('effectiveState', effectiveFilter);
        if (departmentFilter) p.set('ownerDepartment', departmentFilter);
        if (fileTypeFilter) p.set('fileType', fileTypeFilter);

        if (tab === 'review') {
          p.set('status', 'PENDING_REVIEW');
        } else if (tab === 'manual_review') {
          p.set('ingestionStatus', 'NEEDS_MANUAL_REVIEW');
        } else if (statusFilter) {
          p.set('status', statusFilter);
        }

        const res = (await axiosClient.get(
          `${API_ENDPOINTS.DOCUMENTS.LIST}?${p.toString()}`
        )) as unknown as ApiEnvelope<KmDocumentRecord[]>;
        setItems(Array.isArray(res?.data) ? res.data : []);
        setPage(res?.pagination?.page || targetPage);
        setTotalPages(Math.max(1, res?.pagination?.totalPages || 1));
        setTotal(res?.pagination?.total || 0);
      } catch (err: any) {
        setError(err?.message || 'Không thể tải danh sách tài liệu tri thức.');
      } finally {
        setLoading(false);
      }
    },
    [categoryFilter, departmentFilter, effectiveFilter, fileTypeFilter, search, statusFilter, tab, visibilityFilter]
  );

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    void loadList(1);
  }, [loadList]);

  const handleRefresh = async (targetPage = page) => {
    await Promise.all([loadSummary(), loadList(targetPage)]);
  };

  const handleOpenCreate = () => {
    setUploadForm(EMPTY_KM_FORM);
    setUploadOpen(true);
  };

  const handleEditDraft = (doc: KmDocumentRecord) => {
    setDetailId(null);
    setUploadForm({
      id: doc.id,
      title: doc.title,
      documentCode: doc.documentCode || '',
      category: doc.category,
      visibility: doc.category === 'INTERNAL_SOP' ? 'STAFF_ONLY' : doc.visibility,
      ownerDepartment: doc.ownerDepartment || '',
      sourceAuthority: doc.sourceAuthority || '',
      sourceReference: doc.sourceReference || '',
      effectiveFrom: toDateInput(doc.effectiveFrom),
      effectiveTo: toDateInput(doc.effectiveTo),
      lastReviewedAt: toDateInput(doc.lastReviewedAt),
      description: doc.description || '',
      content: doc.content || '',
      existingMediaAssetId: doc.mediaAssetId ?? null,
    });
    setUploadOpen(true);
  };

  const handleCreateNewVersion = (doc: KmDocumentRecord) => {
    setDetailId(null);
    setUploadForm({
      previousVersionId: doc.id,
      title: doc.title,
      documentCode: doc.documentCode || '',
      category: doc.category,
      visibility: doc.category === 'INTERNAL_SOP' ? 'STAFF_ONLY' : doc.visibility,
      ownerDepartment: doc.ownerDepartment || '',
      sourceAuthority: doc.sourceAuthority || '',
      sourceReference: doc.sourceReference || '',
      effectiveFrom: '',
      effectiveTo: '',
      lastReviewedAt: '',
      description: doc.description || '',
      content: doc.content || '',
      existingMediaAssetId: doc.mediaAssetId ?? null,
    });
    setUploadOpen(true);
  };

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="indigo"
        eyebrow="Quản trị hệ thống · Governance"
        title="Quản lý tri thức AI"
        description="Tải lên, phân loại, rà soát, phê duyệt Maker-Checker, phát hành và thu hồi tài liệu chính thức của tòa nhà (BuildingDocument)."
        actions={
          canManage ? (
            <Button variant="primary" onClick={handleOpenCreate}>
              + Tải lên / Tạo tài liệu
            </Button>
          ) : undefined
        }
      />

      {/* Chỉ báo trung thực tách biệt xuất bản tài liệu khỏi chỉ mục AI */}
      <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-amber-900">
          <strong>{AI_INDEXING_HONEST_STATUS}</strong>
          <div className="text-xs text-amber-800 mt-0.5">
            Phát hành tài liệu cập nhật nguồn chính thức <code>BuildingDocument</code>. Chỉ mục chunk/vector (RAG Wave 2) chỉ chạy khi bật <code>RAG_INDEXING_ENABLED=true</code> và luôn hiển thị trạng thái thực tế theo từng tài liệu.
          </div>
        </div>
        <Badge variant="warning">Không giả lập chỉ mục AI</Badge>
      </div>

      {notice && <AlertBanner type={notice.type} message={notice.text} onClose={() => setNotice(null)} />}

      {/* 8 Thẻ thống kê từ /api/documents/summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard title="Tổng tài liệu" value={summary?.total ?? '—'} colorScheme="indigo" />
        <StatCard title="Bản nháp" value={summary?.draft ?? '—'} colorScheme="slate" />
        <StatCard title="Chờ phê duyệt" value={summary?.pendingReview ?? '—'} colorScheme="amber" />
        <StatCard title="Đang phát hành" value={summary?.published ?? '—'} colorScheme="emerald" />
        <StatCard title="Hết hiệu lực" value={summary?.expired ?? '—'} colorScheme="rose" />
        <StatCard title="Từ chối" value={summary?.rejected ?? '—'} colorScheme="rose" />
        <StatCard title="Đã thu hồi" value={summary?.withdrawn ?? '—'} colorScheme="orange" />
        <StatCard title="Cần rà soát trích xuất" value={summary?.needsManualReview ?? '—'} colorScheme="amber" />
      </div>

      {/* Tabs hàng đợi */}
      <div className="inline-flex flex-wrap gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200">
        {([
          ['all', 'Tất cả tài liệu'],
          ['review', `Hàng đợi phê duyệt (${summary?.pendingReview ?? 0})`],
          ['manual_review', `Cần rà soát trích xuất (${summary?.needsManualReview ?? 0})`],
        ] as Array<[QueueTab, string]>).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition ${
              tab === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Bộ lọc server-side */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Tìm tiêu đề / mã / ID..."
          className="md:col-span-2 h-10 px-3 border border-slate-300 rounded-lg text-sm"
        />
        <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="h-10 px-3 border rounded-lg text-sm bg-white">
          <option value="">-- Danh mục --</option>
          {Object.entries(KM_CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={visibilityFilter} onChange={(e) => setVisibilityFilter(e.target.value)} className="h-10 px-3 border rounded-lg text-sm bg-white">
          <option value="">-- Phạm vi --</option>
          <option value="RESIDENTS">Cư dân</option>
          <option value="STAFF_ONLY">Nội bộ BQL</option>
        </select>
        <select value={effectiveFilter} onChange={(e) => setEffectiveFilter(e.target.value)} className="h-10 px-3 border rounded-lg text-sm bg-white">
          <option value="">-- Hiệu lực --</option>
          <option value="ACTIVE">Đang hiệu lực</option>
          <option value="FUTURE">Sắp có hiệu lực</option>
          <option value="EXPIRED">Đã hết hiệu lực</option>
        </select>
        <select value={departmentFilter} onChange={(e) => setDepartmentFilter(e.target.value)} className="h-10 px-3 border rounded-lg text-sm bg-white">
          <option value="">-- Phòng ban --</option>
          {Object.entries(KM_DEPARTMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {tab === 'all' && (
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-10 px-3 border rounded-lg text-sm bg-white">
            <option value="">-- Trạng thái --</option>
            {Object.entries(KM_STATUS_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        )}
        <select value={fileTypeFilter} onChange={(e) => setFileTypeFilter(e.target.value)} className="h-10 px-3 border rounded-lg text-sm bg-white">
          <option value="">-- Loại tệp --</option>
          <option value="PDF">PDF</option>
          <option value="IMAGE">Hình ảnh</option>
          <option value="TEXT_ONLY">Văn bản / Markdown</option>
        </select>
      </div>

      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}

      {loading ? (
        <LoadingSpinner text="Đang tải danh sách tài liệu tri thức..." />
      ) : items.length === 0 ? (
        <EmptyState title="Không có tài liệu phù hợp" description="Thử thay đổi bộ lọc hoặc tạo bản nháp tài liệu mới." />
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
                  const st = KM_STATUS_META[d.status] || { label: d.status, variant: 'neutral' as const };
                  const eff = getEffectiveStateMeta(d);
                  const ing = KM_INGESTION_META[d.ingestionStatus || 'NOT_PROCESSED'] || KM_INGESTION_META.NOT_PROCESSED;
                  return (
                    <tr key={d.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{d.title}</div>
                        <div className="text-xs text-slate-500 font-mono">
                          #{d.id} {d.documentCode ? `· ${d.documentCode}` : ''}
                          {d.mediaAsset?.format ? ` · .${d.mediaAsset.format.toUpperCase()}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs">{KM_CATEGORY_LABELS[d.category] || d.category}</td>
                      <td className="px-4 py-3">
                        <Badge variant={d.visibility === 'STAFF_ONLY' ? 'danger' : 'info'}>
                          {d.visibility === 'STAFF_ONLY' ? 'Nội bộ BQL' : 'Cư dân'}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">v{d.version}</td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        <div>{toDateInput(d.effectiveFrom) || '—'} → {toDateInput(d.effectiveTo) || '—'}</div>
                        {eff.state !== 'NOT_PUBLISHED' && (
                          <span className="inline-block mt-1">
                            <Badge variant={eff.variant}>{eff.label}</Badge>
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={st.variant} dot>{st.label}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={ing.variant}>{ing.label}</Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button size="sm" variant="secondary" onClick={() => setDetailId(d.id)}>
                          Xem & Xử lý
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="p-4 border-t">
            <Pagination currentPage={page} totalPages={totalPages} totalRecords={total} onPageChange={(p) => void loadList(p)} />
          </div>
        </Card>
      )}

      <KnowledgeUploadModal
        isOpen={uploadOpen}
        onClose={() => setUploadOpen(false)}
        initialForm={uploadForm}
        canUploadMedia={canUploadMedia}
        onSaved={(saved, message) => {
          setUploadOpen(false);
          setNotice({ type: 'success', text: message });
          setDetailId(saved.id);
          void handleRefresh(1);
        }}
      />

      <KnowledgeDetailModal
        documentId={detailId}
        onClose={() => setDetailId(null)}
        onChanged={(msg) => {
          setNotice({ type: 'success', text: msg });
          void handleRefresh(page);
        }}
        onEditDraft={handleEditDraft}
        onCreateNewVersion={handleCreateNewVersion}
        onOpenDocumentId={(id) => setDetailId(id)}
      />
    </div>
  );
};

export default KnowledgeBaseAdminPage;
