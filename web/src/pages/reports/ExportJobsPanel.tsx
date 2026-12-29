// =========================================================================
// BẢNG THEO DÕI TÁC VỤ XUẤT BÁO CÁO CHẠY NỀN (ReportExportJob)
// Kết nối trực tiếp GET /api/reports/export/jobs và .../download
// =========================================================================

import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { ApiEnvelope } from '../../utils/auth';
import { formatResidentDateTime } from '../../utils/residentPortal';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  LoadingSpinner,
  StatusBadge,
} from '../../components/common';

export interface ExportJobItem {
  id: number;
  jobCode: string;
  reportType: string;
  format: string;
  status: string;
  rowCount?: number | null;
  fileName?: string | null;
  expiresAt?: string | null;
  createdAt: string;
  requestedAt?: string | null;
  snapshotAt?: string | null;
  completedAt?: string | null;
  errorMessage?: string | null;
  requestedById?: number;
}

export interface ExportJobsPanelProps {
  refreshToken?: number;
}

export const ExportJobsPanel: React.FC<ExportJobsPanelProps> = ({ refreshToken = 0 }) => {
  const [jobs, setJobs] = useState<ExportJobItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloadingCode, setDownloadingCode] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = (await axiosClient.get(API_ENDPOINTS.REPORTS.EXPORT_JOBS)) as unknown as ApiEnvelope<
        ExportJobItem[]
      >;
      setJobs(Array.isArray(res?.data) ? res.data : []);
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải danh sách tác vụ xuất báo cáo.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs, refreshToken]);

  const handleDownload = async (job: ExportJobItem) => {
    if (downloadingCode) return;
    setDownloadingCode(job.jobCode);
    setNotice(null);
    try {
      const res = await axiosClient.get(API_ENDPOINTS.REPORTS.EXPORT_JOB_DOWNLOAD(job.jobCode), {
        responseType: 'blob',
      });
      const blobData = res instanceof Blob ? res : (res as unknown as { data?: Blob })?.data;
      if (!(blobData instanceof Blob)) {
        throw new Error('Dữ liệu tệp tải về không hợp lệ.');
      }
      if (blobData.type.includes('application/json')) {
        const parsed = JSON.parse(await blobData.text());
        throw new Error(parsed?.message || 'Không thể tải tệp xuất.');
      }
      const url = window.URL.createObjectURL(blobData);
      const a = document.createElement('a');
      a.href = url;
      a.download = job.fileName || `${job.jobCode}.${job.format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      setNotice({ type: 'success', text: `Đã tải tệp ${job.fileName || job.jobCode}.` });
    } catch (err: unknown) {
      setNotice({
        type: 'error',
        text: (err as { message?: string })?.message || 'Tải tệp thất bại (có thể đã hết hạn hoặc mất quyền).',
      });
    } finally {
      setDownloadingCode(null);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div>
          <CardTitle>Tác vụ xuất dữ liệu chạy nền ({jobs.length})</CardTitle>
          <p className="text-xs text-slate-500 mt-0.5">
            Theo dõi trạng thái các tệp CSV/XLSX xuất nền (tối đa 30 tác vụ gần nhất)
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void loadJobs()} disabled={loading}>
          Làm mới danh sách
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {notice && (
          <AlertBanner type={notice.type} message={notice.text} onClose={() => setNotice(null)} />
        )}
        {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}

        {loading ? (
          <LoadingSpinner text="Đang tải trạng thái tác vụ xuất..." />
        ) : jobs.length === 0 ? (
          <EmptyState
            title="Chưa có tác vụ xuất dữ liệu nào"
            description="Nhấn “Xuất nền (Async)” ở trên để tạo tác vụ xuất tệp lớn và theo dõi tiến độ tại đây."
          />
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                    <th className="py-2.5 px-3">Mã tác vụ</th>
                    <th className="py-2.5 px-3">Loại báo cáo</th>
                    <th className="py-2.5 px-3">Định dạng</th>
                    <th className="py-2.5 px-3 text-right">Số dòng</th>
                    <th className="py-2.5 px-3">Trạng thái</th>
                    <th className="py-2.5 px-3">Thời điểm yêu cầu</th>
                    <th className="py-2.5 px-3">Chốt dữ liệu</th>
                    <th className="py-2.5 px-3">Hết hạn</th>
                    <th className="py-2.5 px-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {jobs.map((job) => {
                    const isExpired =
                      job.status === 'EXPIRED' ||
                      (job.expiresAt ? new Date(job.expiresAt).getTime() <= Date.now() : false);
                    const canDownload = job.status === 'COMPLETED' && !isExpired;
                    return (
                      <tr key={job.jobCode} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-mono text-xs font-semibold text-slate-800">{job.jobCode}</td>
                        <td className="py-2.5 px-3 text-xs font-medium text-slate-700">{job.reportType}</td>
                        <td className="py-2.5 px-3">
                          <Badge variant="neutral">{String(job.format).toUpperCase()}</Badge>
                        </td>
                        <td className="py-2.5 px-3 text-right text-xs tabular-nums">
                          {job.rowCount ?? '—'}
                        </td>
                        <td className="py-2.5 px-3 max-w-[260px]">
                          <StatusBadge status={isExpired && job.status === 'COMPLETED' ? 'EXPIRED' : job.status} />
                          {job.status === 'FAILED' && job.errorMessage && (
                            <p className="mt-1 text-[11px] text-rose-600 leading-snug break-words" title={job.errorMessage}>
                              {job.errorMessage}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-500">
                          {formatResidentDateTime(job.requestedAt || job.createdAt)}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-500">
                          {job.status === 'COMPLETED' && job.snapshotAt
                            ? formatResidentDateTime(job.snapshotAt)
                            : job.status === 'FAILED'
                              ? '—'
                              : 'Chờ worker chốt'}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-500">
                          {job.expiresAt ? formatResidentDateTime(job.expiresAt) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {canDownload ? (
                            <Button
                              size="sm"
                              variant="primary"
                              isLoading={downloadingCode === job.jobCode}
                              disabled={downloadingCode !== null}
                              onClick={() => void handleDownload(job)}
                            >
                              Tải tệp
                            </Button>
                          ) : (
                            <span className={`text-xs ${job.status === 'FAILED' ? 'text-rose-600 font-semibold' : 'text-slate-400'}`}>
                              {job.status === 'FAILED' ? 'Thất bại' : isExpired ? 'Đã hết hạn' : 'Chưa sẵn sàng'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="md:hidden space-y-3">
              {jobs.map((job) => {
                const isExpired =
                  job.status === 'EXPIRED' ||
                  (job.expiresAt ? new Date(job.expiresAt).getTime() <= Date.now() : false);
                const canDownload = job.status === 'COMPLETED' && !isExpired;
                return (
                  <div key={job.jobCode} className="rounded-xl border border-slate-200 p-3.5 space-y-2 bg-white">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900 truncate">{job.jobCode}</span>
                      <StatusBadge status={isExpired && job.status === 'COMPLETED' ? 'EXPIRED' : job.status} />
                    </div>
                    <div className="flex items-center gap-2 text-xs text-slate-600">
                      <Badge variant="neutral">{String(job.format).toUpperCase()}</Badge>
                      <span>{job.reportType}</span>
                      <span>· {job.rowCount ?? '—'} dòng</span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Yêu cầu: {formatResidentDateTime(job.requestedAt || job.createdAt)}
                      {job.status === 'COMPLETED' && job.snapshotAt
                        ? ` · Chốt dữ liệu: ${formatResidentDateTime(job.snapshotAt)}`
                        : job.status !== 'FAILED'
                          ? ' · Chốt dữ liệu: chờ xử lý'
                          : ''}
                    </p>
                    {job.status === 'FAILED' && job.errorMessage && (
                      <p className="text-[11px] text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 break-words">
                        {job.errorMessage}
                      </p>
                    )}
                    {canDownload && (
                      <Button
                        size="sm"
                        variant="primary"
                        className="w-full min-h-[44px]"
                        isLoading={downloadingCode === job.jobCode}
                        disabled={downloadingCode !== null}
                        onClick={() => void handleDownload(job)}
                      >
                        Tải tệp xuống
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
};
