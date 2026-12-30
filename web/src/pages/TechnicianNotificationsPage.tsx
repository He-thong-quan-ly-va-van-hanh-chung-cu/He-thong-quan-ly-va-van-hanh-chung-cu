import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axiosClient from '../api/axiosClient';
import { API_ENDPOINTS } from '../api/endpoints';
import { ApiEnvelope } from '../utils/auth';
import { getNotificationPriorityMeta, isSafeInternalTargetPath } from '../utils/activityNotifications';
import { subscribeRealtimeEvent } from '../utils/realtimeClient';
import { formatResidentDate, ResidentNotice } from '../utils/residentPortal';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  FeatureHeader,
  LoadingSpinner,
  Modal,
  Pagination,
} from '../components/common';

export const TechnicianNotificationsPage: React.FC = () => {
  const navigate = useNavigate();
  const isMountedRef = useRef(true);
  const fetchSeqRef = useRef(0);

  const [notices, setNotices] = useState<ResidentNotice[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedNotice, setSelectedNotice] = useState<ResidentNotice | null>(null);

  const fetchNotices = useCallback(async (targetPage: number, silent = false) => {
    const seq = ++fetchSeqRef.current;
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = (await axiosClient.get(
        `${API_ENDPOINTS.NOTIFICATIONS.LIST}?page=${targetPage}&limit=10`
      )) as unknown as ApiEnvelope<ResidentNotice[]>;
      if (seq !== fetchSeqRef.current || !isMountedRef.current) return;
      setNotices(Array.isArray(res?.data) ? res.data : []);
      setPage(res?.pagination?.page ?? targetPage);
      setTotalPages(Math.max(1, res?.pagination?.totalPages ?? 1));
      setTotal(res?.pagination?.total ?? 0);
    } catch (err: unknown) {
      if (seq !== fetchSeqRef.current || !isMountedRef.current) return;
      if (!silent) {
        setError((err as { message?: string })?.message || 'Không thể tải thông báo từ BQL.');
      }
    } finally {
      if (seq === fetchSeqRef.current && isMountedRef.current && !silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    void fetchNotices(page);
    return () => {
      isMountedRef.current = false;
    };
  }, [fetchNotices, page]);

  // Đồng bộ realtime qua singleton RealtimeClient (không tạo Socket.IO client thứ 2)
  useEffect(() => {
    const unsubNew = subscribeRealtimeEvent('notification:new', () => {
      void fetchNotices(1, true);
    });
    const unsubRead = subscribeRealtimeEvent('notification:read', (payload: { notificationId?: number; readAt?: string }) => {
      if (!payload?.notificationId) return;
      setNotices((prev) =>
        prev.map((n) =>
          n.id === payload.notificationId ? { ...n, isRead: true, readAt: payload.readAt || new Date().toISOString() } : n
        )
      );
    });
    const unsubReadAll = subscribeRealtimeEvent('notification:read-all', () => {
      void fetchNotices(page, true);
    });
    const unsubConnect = subscribeRealtimeEvent('connect', () => {
      void fetchNotices(page, true);
    });
    return () => {
      unsubNew();
      unsubRead();
      unsubReadAll();
      unsubConnect();
    };
  }, [fetchNotices, page]);

  const handleOpenNotice = (notice: ResidentNotice) => {
    setSelectedNotice(notice);
    if (!notice.isRead) {
      setNotices((prev) =>
        prev.map((n) => (n.id === notice.id ? { ...n, isRead: true, readAt: new Date().toISOString() } : n))
      );
      void axiosClient.post(API_ENDPOINTS.NOTIFICATIONS.MARK_READ(notice.id)).catch(() => {
        void fetchNotices(page, true);
      });
    }
  };

  const handleGoToTarget = (notice: ResidentNotice) => {
    if (!notice.targetPath || !isSafeInternalTargetPath(notice.targetPath)) return;
    if (!notice.isRead) {
      setNotices((prev) =>
        prev.map((n) => (n.id === notice.id ? { ...n, isRead: true, readAt: new Date().toISOString() } : n))
      );
      void axiosClient.post(API_ENDPOINTS.NOTIFICATIONS.MARK_READ(notice.id)).catch(() => undefined);
    }
    setSelectedNotice(null);
    navigate(notice.targetPath);
  };

  const getScopeBadge = (notice: ResidentNotice): { label: string; variant: 'success' | 'warning' | 'cyan' } => {
    if (notice.targetScope === 'DEPARTMENT' && notice.targetDepartment === 'TECHNICAL') {
      return { label: 'Bộ phận Kỹ thuật', variant: 'success' };
    }
    if (notice.targetScope === 'MULTI' && notice.entityType === 'Ticket') {
      return { label: 'Yêu cầu kỹ thuật', variant: 'warning' };
    }
    if (notice.targetScope === 'USER') {
      return { label: 'Gửi trực tiếp', variant: 'warning' };
    }
    return { label: 'Toàn tòa nhà', variant: 'cyan' };
  };

  const handleMarkAllRead = async () => {
    const before = new Date().toISOString();
    try {
      await axiosClient.post(API_ENDPOINTS.NOTIFICATIONS.READ_ALL, { before });
      void fetchNotices(page, true);
    } catch {
      void fetchNotices(page, true);
    }
  };

  const hasUnread = notices.some((n) => !n.isRead);

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <FeatureHeader
        accent="emerald"
        eyebrow="Thông báo từ BQL"
        title="Thông báo từ BQL"
        description="Thông báo chung tòa nhà và chỉ đạo gửi riêng cho bộ phận Kỹ Thuật"
        actions={
          hasUnread ? (
            <Button variant="secondary" size="sm" onClick={() => void handleMarkAllRead()}>
              Đánh dấu tất cả đã đọc
            </Button>
          ) : undefined
        }
      />

      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}

      {loading && notices.length === 0 ? (
        <Card>
          <CardContent>
            <div className="py-10 flex justify-center">
              <LoadingSpinner size="lg" text="Đang tải thông báo từ BQL..." />
            </div>
          </CardContent>
        </Card>
      ) : notices.length === 0 ? (
        <Card>
          <CardContent>
            <EmptyState
              title="Chưa có thông báo nào từ BQL"
              description="Hiện chưa có thông báo nào gửi cho bộ phận Kỹ Thuật."
            />
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {notices.map((notice) => {
            const prio = getNotificationPriorityMeta(notice.priority);
            const scopeBadge = getScopeBadge(notice);
            const canGoToTarget = Boolean(
              notice.targetPath &&
                notice.targetPath !== '/technician/notifications' &&
                isSafeInternalTargetPath(notice.targetPath)
            );
            return (
              <Card
                key={notice.id}
                className={`border-l-4 ${
                  !notice.isRead ? 'border-l-emerald-600 bg-emerald-50/30' : 'border-l-slate-300'
                } hover:border-y-emerald-300 hover:border-r-emerald-300`}
              >
                <CardContent className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={scopeBadge.variant}>
                        {scopeBadge.label}
                      </Badge>
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${prio.className}`}>
                        {prio.label}
                      </span>
                      {!notice.isRead && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700">
                          Chưa đọc
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-slate-500">{formatResidentDate(notice.createdAt)}</span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900">{notice.title}</h3>
                  <p className="text-sm text-slate-600 line-clamp-3 whitespace-pre-wrap">{notice.content}</p>
                  <div className="pt-1 flex flex-wrap gap-2">
                    <Button variant="secondary" size="sm" onClick={() => handleOpenNotice(notice)}>
                      Đọc chi tiết
                    </Button>
                    {canGoToTarget && (
                      <Button variant="primary" size="sm" onClick={() => handleGoToTarget(notice)}>
                        Đi tới công việc
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {totalPages > 1 && (
        <Pagination
          currentPage={page}
          totalPages={totalPages}
          totalRecords={total}
          onPageChange={(nextPage) => setPage(nextPage)}
        />
      )}

      <Modal
        isOpen={selectedNotice !== null}
        onClose={() => setSelectedNotice(null)}
        title={selectedNotice?.title || 'Chi tiết thông báo'}
        maxWidth="lg"
        footer={
          <div className="flex flex-wrap gap-2">
            {selectedNotice?.targetPath &&
              selectedNotice.targetPath !== '/technician/notifications' &&
              isSafeInternalTargetPath(selectedNotice.targetPath) && (
                <Button variant="primary" onClick={() => handleGoToTarget(selectedNotice)}>
                  Đi tới công việc
                </Button>
              )}
            <Button variant="secondary" onClick={() => setSelectedNotice(null)}>
              Đóng
            </Button>
          </div>
        }
      >
        {selectedNotice && (
          <div className="space-y-3">
            <div className="text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
              <Badge variant={getScopeBadge(selectedNotice).variant}>
                {getScopeBadge(selectedNotice).label}
              </Badge>
              <span>
                {formatResidentDate(selectedNotice.createdAt)} ·{' '}
                {selectedNotice.author?.fullName || selectedNotice.author?.username || 'Ban quản lý'}
              </span>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
              {selectedNotice.content}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default TechnicianNotificationsPage;
