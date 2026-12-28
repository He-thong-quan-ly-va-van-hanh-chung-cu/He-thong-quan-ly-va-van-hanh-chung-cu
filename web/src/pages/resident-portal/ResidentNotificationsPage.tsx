import React, { useCallback, useEffect, useRef, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { ApiEnvelope } from '../../utils/auth';
import { getNotificationPriorityMeta } from '../../utils/activityNotifications';
import { subscribeRealtimeEvent } from '../../utils/realtimeClient';
import {
  ResidentNotice,
  formatResidentDate,
} from '../../utils/residentPortal';
import { useResidentNotificationSocket } from '../../utils/useResidentNotificationSocket';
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
} from '../../components/common';

export const ResidentNotificationsPage: React.FC = () => {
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
        `${API_ENDPOINTS.NOTIFICATIONS.LIST}?page=${targetPage}&limit=20`
      )) as unknown as ApiEnvelope<ResidentNotice[]>;
      if (seq !== fetchSeqRef.current || !isMountedRef.current) return;
      setNotices(Array.isArray(res?.data) ? res.data : []);
      setPage(res?.pagination?.page ?? targetPage);
      setTotalPages(Math.max(1, res?.pagination?.totalPages ?? 1));
      setTotal(res?.pagination?.total ?? 0);
    } catch (err: unknown) {
      if (seq !== fetchSeqRef.current || !isMountedRef.current) return;
      if (!silent) {
        setError((err as { message?: string })?.message || 'Không thể tải bảng tin tòa nhà.');
      }
    } finally {
      if (seq === fetchSeqRef.current && isMountedRef.current && !silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    void fetchNotices(page);
  }, [fetchNotices, page]);

  // Cross-tab read-state sync via singleton RealtimeClient
  useEffect(() => {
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
    return () => {
      unsubRead();
      unsubReadAll();
    };
  }, [fetchNotices, page]);

  const handleRealtimeRefresh = useCallback(
    (reason: 'connect' | 'notification:new') => {
      if (reason === 'notification:new') {
        if (page !== 1) {
          setPage(1);
        } else {
          void fetchNotices(1, true);
        }
      } else {
        void fetchNotices(page, true);
      }
    },
    [fetchNotices, page]
  );

  const socketConnected = useResidentNotificationSocket(handleRealtimeRefresh);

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
        accent="cyan"
        eyebrow="Bảng tin tòa nhà"
        title="Bảng tin tòa nhà"
        description="Thông báo chung và tin gửi riêng cho căn hộ của bạn"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {hasUnread && (
              <Button variant="secondary" size="sm" onClick={() => void handleMarkAllRead()}>
                Đánh dấu tất cả đã đọc
              </Button>
            )}
            <Badge variant={socketConnected ? 'success' : 'neutral'} dot>
              {socketConnected ? 'Đang nhận cập nhật trực tiếp' : 'Cập nhật thủ công'}
            </Badge>
          </div>
        }
      />

      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}

      {loading && notices.length === 0 ? (
        <Card>
          <CardContent>
            <div className="py-10 flex justify-center">
              <LoadingSpinner size="lg" text="Đang tải thông báo tòa nhà..." />
            </div>
          </CardContent>
        </Card>
      ) : notices.length === 0 ? (
        <Card>
          <CardContent>
            <EmptyState
              title="Chưa có thông báo nào"
              description="Hiện tại chưa có thông báo nào trên trang này."
            />
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2.5">
          {notices.map((notice) => {
            const isRoomScoped = Boolean(notice.targetRoomId || notice.targetRoom);
            const prio = getNotificationPriorityMeta(notice.priority);
            return (
              <button
                key={notice.id}
                type="button"
                onClick={() => handleOpenNotice(notice)}
                className={`w-full text-left rounded-xl border border-slate-200 border-l-4 ${
                  isRoomScoped ? 'border-l-violet-500' : 'border-l-cyan-500'
                } ${!notice.isRead ? 'bg-sky-50/50' : 'bg-white'} px-4 py-3 shadow-sm hover:bg-slate-50 hover:border-slate-300 transition cursor-pointer focus:outline-none focus:ring-2 focus:ring-cyan-500`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-1.5">
                    <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold ${prio.className}`}>
                      {prio.label}
                    </span>
                    {!notice.isRead && (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-700">
                        Mới
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-500">{formatResidentDate(notice.createdAt)}</span>
                </div>
                <h3 className={`text-sm leading-snug ${!notice.isRead ? 'font-bold text-slate-900' : 'font-medium text-slate-700'}`}>
                  {notice.title}
                </h3>
              </button>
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
          <Button variant="primary" onClick={() => setSelectedNotice(null)}>
            Đóng thông báo
          </Button>
        }
      >
        {selectedNotice && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <Badge variant={selectedNotice.targetRoomId || selectedNotice.targetRoom ? 'violet' : 'cyan'}>
                {selectedNotice.targetRoomId || selectedNotice.targetRoom
                  ? `Căn hộ ${selectedNotice.targetRoom || ''}`.trim()
                  : 'Toàn tòa nhà'}
              </Badge>
              <span>{formatResidentDate(selectedNotice.createdAt)}</span>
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

export default ResidentNotificationsPage;
