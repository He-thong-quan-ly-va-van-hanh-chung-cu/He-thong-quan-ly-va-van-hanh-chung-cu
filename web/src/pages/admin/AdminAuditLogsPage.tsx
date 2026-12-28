import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import type { ApiEnvelope } from '../../utils/auth';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FeatureHeader,
  LoadingSpinner,
  Modal,
} from '../../components/common';

interface AuditLogRow {
  id: number;
  actorUserId?: number | null;
  actorRole?: string | null;
  actorDepartment?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  beforeData?: unknown;
  afterData?: unknown;
  reason?: string | null;
  requestId?: string | null;
  ipAddress?: string | null;
  piiMasked?: boolean;
  createdAt: string;
  actorUser?: {
    id: number;
    username?: string;
    fullName: string;
    role?: string;
    department?: string | null;
  } | null;
}

export const AdminAuditLogsPage: React.FC = () => {
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [actionFilter, setActionFilter] = useState('');
  const [entityFilter, setEntityFilter] = useState('');
  const [severityFilter, setSeverityFilter] = useState('');
  const [searchFilter, setSearchFilter] = useState('');
  const [fromFilter, setFromFilter] = useState('');
  const [toFilter, setToFilter] = useState('');
  const [selectedLog, setSelectedLog] = useState<AuditLogRow | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params: Record<string, string | number> = { page, limit: 25 };
      if (actionFilter.trim()) params.action = actionFilter.trim();
      if (entityFilter.trim()) params.entityType = entityFilter.trim();
      if (severityFilter) params.severity = severityFilter;
      if (searchFilter.trim()) params.search = searchFilter.trim();
      if (fromFilter) params.from = fromFilter;
      if (toFilter) params.to = toFilter;

      const res = (await axiosClient.get(API_ENDPOINTS.AUDIT.LOGS, {
        params,
      })) as unknown as ApiEnvelope<AuditLogRow[]>;
      setLogs(Array.isArray(res?.data) ? res.data : []);
      setTotal(res?.pagination?.total || 0);
      setTotalPages(Math.max(1, res?.pagination?.totalPages || 1));
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải nhật ký kiểm toán.');
    } finally {
      setLoading(false);
    }
  }, [actionFilter, entityFilter, fromFilter, page, searchFilter, severityFilter, toFilter]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const severityVariant = (sev: string) => {
    if (sev === 'CRITICAL') return 'danger' as const;
    if (sev === 'WARNING') return 'warning' as const;
    return 'info' as const;
  };

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="slate"
        eyebrow="Kiểm toán bất biến"
        title="Nhật ký kiểm toán (Audit Log)"
        description="Bảng chỉ-ghi (append-only). Mật khẩu, JWT, tokenHash và secret luôn được ẩn trước khi lưu trữ."
        actions={
          <Button variant="secondary" onClick={() => void loadLogs()}>
            Làm mới
          </Button>
        }
      />

      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle>Bản ghi ({total})</CardTitle>
            <div className="flex flex-wrap gap-2">
              <input
                value={searchFilter}
                onChange={(e) => {
                  setSearchFilter(e.target.value);
                  setPage(1);
                }}
                placeholder="Tìm từ khóa, người thực hiện..."
                className="min-h-[38px] border border-slate-300 rounded-lg px-3 text-sm"
              />
              <input
                value={actionFilter}
                onChange={(e) => {
                  setActionFilter(e.target.value);
                  setPage(1);
                }}
                placeholder="Lọc action (vd: PERMISSION...)"
                className="min-h-[38px] border border-slate-300 rounded-lg px-3 text-sm"
              />
              <input
                value={entityFilter}
                onChange={(e) => {
                  setEntityFilter(e.target.value);
                  setPage(1);
                }}
                placeholder="Entity (User, Ticket...)"
                className="min-h-[38px] border border-slate-300 rounded-lg px-3 text-sm"
              />
              <select
                value={severityFilter}
                onChange={(e) => {
                  setSeverityFilter(e.target.value);
                  setPage(1);
                }}
                className="min-h-[38px] border border-slate-300 rounded-lg px-3 text-sm"
              >
                <option value="">Mọi mức độ</option>
                <option value="INFO">INFO</option>
                <option value="WARNING">WARNING</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
              <input
                type="date"
                aria-label="Từ ngày"
                value={fromFilter}
                onChange={(e) => {
                  setFromFilter(e.target.value);
                  setPage(1);
                }}
                className="min-h-[38px] border border-slate-300 rounded-lg px-3 text-sm"
              />
              <input
                type="date"
                aria-label="Đến ngày"
                value={toFilter}
                onChange={(e) => {
                  setToFilter(e.target.value);
                  setPage(1);
                }}
                className="min-h-[38px] border border-slate-300 rounded-lg px-3 text-sm"
              />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingSpinner text="Đang tải nhật ký kiểm toán..." />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <th className="py-2.5 px-3">Thời gian</th>
                      <th className="py-2.5 px-3">Mức</th>
                      <th className="py-2.5 px-3">Hành động</th>
                      <th className="py-2.5 px-3">Đối tượng</th>
                      <th className="py-2.5 px-3">Người thực hiện</th>
                      <th className="py-2.5 px-3 text-right">Chi tiết</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {logs.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 text-xs text-slate-600 whitespace-nowrap">
                          {new Date(row.createdAt).toLocaleString('vi-VN')}
                        </td>
                        <td className="py-2.5 px-3">
                          <Badge variant={severityVariant(row.severity)}>{row.severity}</Badge>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs text-slate-800">{row.action}</td>
                        <td className="py-2.5 px-3 text-xs text-slate-700">
                          {row.entityType}
                          {row.entityId ? ` #${row.entityId}` : ''}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-700">
                          {row.actorUser?.fullName || row.actorUser?.username || (row.actorUserId ? `User #${row.actorUserId}` : 'Hệ thống')}
                          {row.actorRole ? ` (${row.actorRole})` : ''}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <Button variant="secondary" size="sm" onClick={() => setSelectedLog(row)}>
                            Xem
                          </Button>
                        </td>
                      </tr>
                    ))}
                    {logs.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-500">
                          Chưa có bản ghi kiểm toán nào.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between pt-4 text-xs text-slate-600">
                <span>
                  Trang {page} / {totalPages}
                </span>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                    Trước
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Sau
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Modal
        isOpen={Boolean(selectedLog)}
        onClose={() => setSelectedLog(null)}
        title={selectedLog?.action || 'Chi tiết kiểm toán'}
        description={
          selectedLog
            ? `${new Date(selectedLog.createdAt).toLocaleString('vi-VN')} · IP: ${selectedLog.ipAddress || '—'} · Request ID: ${selectedLog.requestId || '—'}`
            : undefined
        }
        maxWidth="2xl"
        footer={
          <Button variant="secondary" size="sm" onClick={() => setSelectedLog(null)}>
            Đóng
          </Button>
        }
      >
        {selectedLog && (
          <div className="space-y-4">
            {(selectedLog.piiMasked ||
              (!selectedLog.ipAddress &&
                selectedLog.beforeData == null &&
                selectedLog.afterData == null)) && (
              <AlertBanner
                type="info"
                message="Đã ẩn dữ liệu nhạy cảm/IP theo quyền giám sát."
              />
            )}
            {selectedLog.reason && (
              <div className="text-sm bg-amber-50 border border-amber-200 p-3 rounded-lg">
                <b>Lý do:</b> {selectedLog.reason}
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <div className="text-xs font-bold text-slate-500 mb-1">Before Data (Redacted)</div>
                <pre className="text-[11px] bg-slate-900 text-slate-100 p-3 rounded-lg overflow-x-auto">
                  {JSON.stringify(selectedLog.beforeData ?? null, null, 2)}
                </pre>
              </div>
              <div>
                <div className="text-xs font-bold text-slate-500 mb-1">After Data (Redacted)</div>
                <pre className="text-[11px] bg-slate-900 text-slate-100 p-3 rounded-lg overflow-x-auto">
                  {JSON.stringify(selectedLog.afterData ?? null, null, 2)}
                </pre>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
