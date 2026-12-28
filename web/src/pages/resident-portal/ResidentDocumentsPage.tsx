import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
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

interface ResidentDocRow {
  id: number;
  title: string;
  category: string;
  description?: string | null;
  content?: string | null;
  version: number;
  hasAttachment?: boolean;
  publishedAt?: string | null;
}

const CAT_LABELS: Record<string, string> = {
  REGULATIONS: 'Nội quy chung cư',
  UTILITY_GUIDE: 'Hướng dẫn tiện ích',
  VEHICLE_PROCESS: 'Quy trình gửi xe',
  MOVE_IN_OUT: 'Chuyển đến/đi',
  FIRE_SAFETY: 'Phòng cháy chữa cháy',
  RESIDENT_INFO: 'Thông tin cư dân',
  OTHER: 'Khác',
};

export const ResidentDocumentsPage: React.FC = () => {
  const [docs, setDocs] = useState<ResidentDocRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [viewing, setViewing] = useState<ResidentDocRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const p = new URLSearchParams({ page: '1', limit: '50' });
      if (search.trim()) p.set('search', search.trim());
      if (category) p.set('category', category);
      const res = (await axiosClient.get(`${API_ENDPOINTS.DOCUMENTS.LIST}?${p.toString()}`)) as unknown as ApiEnvelope<ResidentDocRow[]>;
      setDocs(Array.isArray(res?.data) ? res.data : []);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải tài liệu tòa nhà.');
    } finally {
      setLoading(false);
    }
  }, [search, category]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDownload = async (id: number) => {
    try {
      const res = (await axiosClient.get(API_ENDPOINTS.DOCUMENTS.DOWNLOAD(id))) as unknown as ApiEnvelope<{ accessUrl: string }>;
      if (res?.data?.accessUrl) window.open(res.data.accessUrl, '_blank', 'noopener,noreferrer');
    } catch (err: any) {
      setError(err?.message || 'Không thể tải tệp tài liệu.');
    }
  };

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="slate"
        eyebrow="Cổng cư dân"
        title="Nội Quy & Tài Liệu Tòa Nhà"
        description="Tra cứu các quy định, hướng dẫn sinh hoạt, PCCC và quy trình gửi xe đã ban hành."
      />

      <div className="bg-white p-4 rounded-xl border border-slate-200 flex flex-col sm:flex-row gap-3">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm tài liệu..." className="flex-1 h-11 px-3 border rounded-lg text-sm" />
        <select value={category} onChange={(e) => setCategory(e.target.value)} className="h-11 px-3 border rounded-lg text-sm bg-white">
          <option value="">-- Tất cả danh mục --</option>
          {Object.entries(CAT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>

      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}

      {loading ? (
        <LoadingSpinner text="Đang tải tài liệu..." />
      ) : docs.length === 0 ? (
        <EmptyState title="Chưa có tài liệu nào" description="Hiện chưa có tài liệu công khai phù hợp." />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {docs.map((d) => (
            <Card key={d.id} className="p-5 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <Badge variant="info">{CAT_LABELS[d.category] || d.category}</Badge>
                  <span className="text-xs font-mono text-slate-400">v{d.version}</span>
                </div>
                <h3 className="font-bold text-slate-900">{d.title}</h3>
                {d.description && <p className="text-xs text-slate-600 mt-1">{d.description}</p>}
              </div>
              <div className="flex gap-2 pt-2">
                {d.content && <Button size="sm" variant="secondary" onClick={() => setViewing(d)}>Đọc nội dung</Button>}
                {d.hasAttachment && <Button size="sm" variant="primary" onClick={() => void handleDownload(d.id)}>Tải tệp</Button>}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal isOpen={viewing !== null} onClose={() => setViewing(null)} title={viewing?.title || ''} maxWidth="lg">
        <div className="whitespace-pre-wrap text-sm text-slate-700 leading-relaxed">{viewing?.content}</div>
      </Modal>
    </div>
  );
};
