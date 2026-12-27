// =========================================================================
// TRANG TIẾP NHẬN & PHẢN HỒI HÒM THƯ GÓP Ý CƯ DÂN (FEEDBACK MANAGEMENT)
// Phụ trách: Thành viên Oanh (Senior Full-Stack & UI/UX Integration Engineer)
// Định hướng thiết kế: Civic Clarity + Warm Modern (Dễ tiếp cận, thân thiện mọi lứa tuổi)
// Tuân thủ WCAG 2.2 AA, Touch target >= 44px, Nhãn tiếng Việt rõ ràng, Chống Race Condition
// =========================================================================

import React, { useState, useEffect, useCallback, useRef } from 'react';
import axiosClient from '../api/axiosClient';
import { API_ENDPOINTS } from '../api/endpoints';
import { ApiEnvelope } from '../utils/auth';
import {
  validateFeedbackReplyPayload,
  FeedbackStatsSummary,
} from '../utils/announcementsFeedbackValidation';
import {
  AlertBanner,
  Badge,
  Button,
  EmptyState,
  ErrorState,
  LoadingSpinner,
  Pagination,
} from '../components/common';
import {
  ApiErrorShape,
  FeedbackItem,
  FeedbackStatusFilter,
  PaginationMeta,
} from './feedback/types';
import {
  FeedbackDetailModal,
  FeedbackReplyModal,
} from './feedback/FeedbackModals';

export * from './feedback/types';

// -------------------------------------------------------------------------
// COMPONENT CHÍNH: FeedbackManagementPage
// -------------------------------------------------------------------------

export const FeedbackManagementPage: React.FC = () => {
  const isMountedRef = useRef<boolean>(true);
  const fetchSeqRef = useRef<number>(0);
  const statsSeqRef = useRef<number>(0);

  // Danh sách phản ánh & phân trang
  const [feedbacks, setFeedbacks] = useState<FeedbackItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 6,
    total: 0,
    totalPages: 1,
  });

  // Bộ lọc trạng thái & tìm kiếm
  const [statusFilter, setStatusFilter] = useState<FeedbackStatusFilter>('ALL');
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');

  // Thống kê tổng quan KPI
  const [stats, setStats] = useState<FeedbackStatsSummary>({
    total: 0,
    pending: 0,
    resolved: 0,
  });
  const [statsLoading, setStatsLoading] = useState<boolean>(false);

  // State Modal: Trả lời / Phản hồi phản ánh
  const [replyingFeedback, setReplyingFeedback] = useState<FeedbackItem | null>(null);
  const [replyContent, setReplyContent] = useState<string>('');
  const [replyIsResolved, setReplyIsResolved] = useState<boolean>(true);
  const [replySubmitting, setReplySubmitting] = useState<boolean>(false);
  const [replyError, setReplyError] = useState<string>('');

  // State Modal: Xem chi tiết phản ánh
  const [viewingFeedback, setViewingFeedback] = useState<FeedbackItem | null>(null);

  // State xử lý toggle trạng thái nhanh
  const [statusUpdatingId, setStatusUpdatingId] = useState<number | null>(null);

  // Toast phản hồi toàn cục
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Dọn dẹp mount ref
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Tự động tắt Toast sau 5 giây
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => {
      if (isMountedRef.current) setToast(null);
    }, 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Đóng modal bằng phím Escape (WCAG Keyboard Navigation)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (replyingFeedback && !replySubmitting) {
        setReplyingFeedback(null);
      } else if (viewingFeedback) {
        setViewingFeedback(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [replyingFeedback, replySubmitting, viewingFeedback]);

  // Debounce tìm kiếm 350ms
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 350);
    return () => clearTimeout(handler);
  }, [searchInput]);

  // Tiện ích trích xuất lỗi an toàn
  const parseErrorMessage = (err: unknown, fallback: string): string => {
    if (typeof err === 'object' && err !== null) {
      const apiErr = err as ApiErrorShape;
      if (typeof apiErr.message === 'string' && apiErr.message.trim()) {
        return apiErr.message;
      }
    }
    return fallback;
  };

  // Định dạng ngày giờ thân thiện cho người dùng Việt Nam
  const formatDateTime = (isoString?: string | null): string => {
    if (!isoString) return 'Chưa xác định';
    try {
      const date = new Date(isoString);
      if (isNaN(date.getTime())) return isoString;
      return new Intl.DateTimeFormat('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }).format(date);
    } catch {
      return isoString;
    }
  };

  // -------------------------------------------------------------------------
  // NẠP THỐNG KÊ TỔNG QUAN (KPI COUNTERS)
  // -------------------------------------------------------------------------
  const fetchOverviewStats = useCallback(async () => {
    const seq = ++statsSeqRef.current;
    setStatsLoading(true);

    try {
      // Gọi song song 2 trạng thái isResolved=false và isResolved=true để lấy con số chính xác
      const [pendingRes, resolvedRes] = await Promise.all([
        axiosClient.get(`${API_ENDPOINTS.FEEDBACK.LIST}?isResolved=false&limit=1`) as Promise<ApiEnvelope<FeedbackItem[]>>,
        axiosClient.get(`${API_ENDPOINTS.FEEDBACK.LIST}?isResolved=true&limit=1`) as Promise<ApiEnvelope<FeedbackItem[]>>,
      ]);

      if (seq === statsSeqRef.current && isMountedRef.current) {
        const pendingCount = pendingRes?.pagination?.total ?? 0;
        const resolvedCount = resolvedRes?.pagination?.total ?? 0;
        const totalCount = pendingCount + resolvedCount;

        setStats({
          total: totalCount,
          pending: pendingCount,
          resolved: resolvedCount,
        });
      }
    } catch {
      // Bỏ qua lỗi thống kê phụ
    } finally {
      if (seq === statsSeqRef.current && isMountedRef.current) {
        setStatsLoading(false);
      }
    }
  }, []);

  // -------------------------------------------------------------------------
  // NẠP DANH SÁCH PHẢN ÁNH CÓ PHÂN TRANG VÀ BỘ LỌC (CHỐNG RACE CONDITION)
  // -------------------------------------------------------------------------
  const fetchFeedbacks = useCallback(
    async (pageToLoad: number = 1) => {
      const seq = ++fetchSeqRef.current;
      setLoading(true);
      setErrorMsg('');

      try {
        const params = new URLSearchParams();
        params.append('page', String(pageToLoad));
        params.append('limit', String(pagination.limit));

        if (statusFilter === 'PENDING') {
          params.append('isResolved', 'false');
        } else if (statusFilter === 'RESOLVED') {
          params.append('isResolved', 'true');
        }

        if (debouncedSearch.trim()) {
          params.append('search', debouncedSearch.trim());
        }

        const url = `${API_ENDPOINTS.FEEDBACK.LIST}?${params.toString()}`;
        const res = (await axiosClient.get(url)) as unknown as ApiEnvelope<FeedbackItem[]>;

        if (seq === fetchSeqRef.current && isMountedRef.current) {
          if (res && res.success && Array.isArray(res.data)) {
            const nextTotalPages = res.pagination ? Math.max(1, res.pagination.totalPages) : 1;
            const nextTotal = res.pagination?.total ?? res.data.length;
            if (res.data.length === 0 && pageToLoad > 1 && nextTotal > 0 && pageToLoad > nextTotalPages) {
              void fetchFeedbacks(nextTotalPages);
              return;
            }
            setFeedbacks(res.data);
            if (res.pagination) {
              setPagination({
                page: res.pagination.page,
                limit: res.pagination.limit,
                total: res.pagination.total,
                totalPages: nextTotalPages,
              });
            }
          } else {
            setFeedbacks([]);
            setErrorMsg(res?.message || 'Không thể tải danh sách phản ánh.');
          }
        }
      } catch (err: unknown) {
        if (seq === fetchSeqRef.current && isMountedRef.current) {
          setFeedbacks([]);
          setErrorMsg(parseErrorMessage(err, 'Lỗi kết nối máy chủ khi tải hòm thư góp ý.'));
        }
      } finally {
        if (seq === fetchSeqRef.current && isMountedRef.current) {
          setLoading(false);
        }
      }
    },
    [pagination.limit, statusFilter, debouncedSearch]
  );

  useEffect(() => {
    fetchFeedbacks(1);
  }, [fetchFeedbacks]);

  useEffect(() => {
    fetchOverviewStats();
  }, [fetchOverviewStats]);

  // -------------------------------------------------------------------------
  // HÀNH ĐỘNG 1: GỬI CÂU TRẢ LỜI PHẢN HỒI (POST /api/feedback/:id/reply)
  // -------------------------------------------------------------------------
  const openReplyModal = (feedback: FeedbackItem) => {
    setReplyingFeedback(feedback);
    setReplyContent(feedback.reply || '');
    setReplyIsResolved(true);
    setReplyError('');
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyingFeedback || replySubmitting) return;
    setReplyError('');

    // Kiểm định nội dung phản hồi
    const valResult = validateFeedbackReplyPayload(replyContent);
    if (!valResult.isValid || !valResult.data) {
      setReplyError(valResult.error || 'Nội dung phản hồi không hợp lệ.');
      return;
    }

    setReplySubmitting(true);

    try {
      const url = API_ENDPOINTS.FEEDBACK.REPLY(replyingFeedback.id);
      await axiosClient.post(url, {
        reply: valResult.data.reply,
        isResolved: replyIsResolved,
      });

      if (!isMountedRef.current) return;
      setToast({
        type: 'success',
        message: `Đã gửi câu trả lời phản hồi tới cư dân cho phản ánh #${replyingFeedback.id}.`,
      });
      setReplyingFeedback(null);
      fetchFeedbacks(pagination.page);
      fetchOverviewStats();
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      setReplyError(parseErrorMessage(err, 'Lỗi khi gửi câu trả lời phản hồi.'));
    } finally {
      if (isMountedRef.current) {
        setReplySubmitting(false);
      }
    }
  };

  // -------------------------------------------------------------------------
  // HÀNH ĐỘNG 2: CẬP NHẬT TRẠNG THÁI NHANH (PATCH /api/feedback/:id/status)
  // -------------------------------------------------------------------------
  const handleToggleStatus = async (feedback: FeedbackItem) => {
    if (statusUpdatingId !== null) return;
    const nextStatus = !feedback.isResolved;
    setStatusUpdatingId(feedback.id);

    try {
      await axiosClient.patch(API_ENDPOINTS.FEEDBACK.UPDATE_STATUS(feedback.id), {
        isResolved: nextStatus,
      });

      if (!isMountedRef.current) return;
      setToast({
        type: 'success',
        message: nextStatus
          ? `Đã đánh dấu phản ánh #${feedback.id} là Đã giải quyết.`
          : `Đã mở lại trạng thái Chưa giải quyết cho phản ánh #${feedback.id}.`,
      });
      fetchFeedbacks(pagination.page);
      fetchOverviewStats();
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      setToast({
        type: 'error',
        message: parseErrorMessage(err, 'Không thể cập nhật trạng thái phản ánh.'),
      });
    } finally {
      if (isMountedRef.current) {
        setStatusUpdatingId(null);
      }
    }
  };

  return (
    <div className="feedback-page">

      {/* 1. HEADER */}
      <header className="fb-header-card">
        <div>
          <span
            style={{
              display: 'inline-block',
              padding: '0.15rem 0.65rem',
              borderRadius: '9999px',
              fontSize: '0.7rem',
              fontWeight: 700,
              letterSpacing: '0.05em',
              textTransform: 'uppercase',
              backgroundColor: '#ede9fe',
              color: '#5b21b6',
              border: '1px solid #ddd6fe',
              marginBottom: '0.5rem',
            }}
          >
            Phản ánh & Đóng góp
          </span>
          <h1 className="fb-title">Hòm Thư Phản Ánh & Góp Ý Cư Dân</h1>
          <p className="fb-sub">
            Tiếp nhận tâm tư, ý kiến đóng góp của cư dân và gửi phản hồi giải quyết chính thức từ Ban Quản Lý
          </p>
        </div>
      </header>

      {/* 2. KPI METRICS CARDS */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4" aria-label="Thống kê hòm thư góp ý">
        <button
          type="button"
          onClick={() => setStatusFilter('ALL')}
          className={`text-left bg-white rounded-2xl border border-t-4 border-t-violet-600 p-4 shadow-sm transition hover:shadow-md ${
            statusFilter === 'ALL' ? 'ring-2 ring-violet-500 border-violet-300' : 'border-slate-200'
          }`}
        >
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Tổng số ý kiến</div>
          <div className="text-2xl font-black text-violet-900 mt-1 tabular-nums">{statsLoading ? '...' : stats.total}</div>
          <div className="text-xs text-slate-500 mt-0.5">Tất cả phản ánh đã tiếp nhận</div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('PENDING')}
          className={`text-left bg-white rounded-2xl border border-t-4 border-t-amber-500 p-4 shadow-sm transition hover:shadow-md ${
            statusFilter === 'PENDING' ? 'ring-2 ring-amber-500 border-amber-300' : 'border-slate-200'
          }`}
        >
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Chưa giải quyết</div>
          <div className="text-2xl font-black text-amber-800 mt-1 tabular-nums">{statsLoading ? '...' : stats.pending}</div>
          <div className="text-xs text-slate-500 mt-0.5">Cần BQL kiểm tra và phản hồi</div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('RESOLVED')}
          className={`text-left bg-white rounded-2xl border border-t-4 border-t-emerald-600 p-4 shadow-sm transition hover:shadow-md ${
            statusFilter === 'RESOLVED' ? 'ring-2 ring-emerald-500 border-emerald-300' : 'border-slate-200'
          }`}
        >
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Đã giải quyết xong</div>
          <div className="text-2xl font-black text-emerald-800 mt-1 tabular-nums">{statsLoading ? '...' : stats.resolved}</div>
          <div className="text-xs text-slate-500 mt-0.5">Đã gửi câu trả lời phản hồi</div>
        </button>
      </section>

      {/* 3. FILTER & SEARCH */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Bộ lọc trạng thái phản ánh">
          {([
            ['ALL', `Tất cả (${stats.total})`],
            ['PENDING', `Chưa giải quyết (${stats.pending})`],
            ['RESOLVED', `Đã giải quyết (${stats.resolved})`],
          ] as Array<[FeedbackStatusFilter, string]>).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-semibold border transition ${
                statusFilter === key
                  ? 'bg-violet-600 text-white border-violet-600 shadow-sm'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <input
          type="text"
          className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 outline-none"
          placeholder="Tìm kiếm theo tiêu đề, nội dung phản ánh..."
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
      </section>

      {/* 4. MAIN LIST */}
      <div className="space-y-4">
        {loading ? (
          <LoadingSpinner text="Đang tải danh sách hòm thư góp ý..." />
        ) : errorMsg ? (
          <ErrorState
            title="Không thể tải dữ liệu hòm thư góp ý"
            message={errorMsg}
            onRetry={() => fetchFeedbacks(pagination.page)}
          />
        ) : feedbacks.length === 0 ? (
          <EmptyState
            title="Không có phản ánh nào"
            description={
              statusFilter !== 'ALL' || debouncedSearch
                ? 'Không tìm thấy phản ánh nào phù hợp với bộ lọc tìm kiếm hiện tại.'
                : 'Hiện tại hòm thư góp ý không có phản ánh nào đang chờ xử lý.'
            }
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {feedbacks.map((item) => (
              <article key={item.id} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <span className="text-sm font-bold text-slate-900">Phản ánh #{item.id}</span>
                  {item.isResolved ? (
                    <Badge variant="success" dot>Đã giải quyết</Badge>
                  ) : (
                    <Badge variant="warning" dot>Chưa giải quyết</Badge>
                  )}
                </div>

                <div className="flex-1 flex flex-col gap-2.5">
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 bg-slate-50 rounded-lg px-3 py-2 border border-slate-100">
                    <span>
                      Vị trí:{' '}
                      <strong className="text-slate-900">
                        {item.room ? `P.${item.room.roomNumber} (Tầng ${item.room.floor || '?'})` : 'Khu vực chung'}
                      </strong>
                    </span>
                    <span>
                      Cư dân: <strong className="text-slate-900">{item.resident?.fullName || 'Cư dân'}</strong>
                    </span>
                  </div>

                  <div>
                    <h3 className="text-base font-bold text-slate-900">{item.title}</h3>
                    <p className="text-sm text-slate-700 mt-1 line-clamp-3 whitespace-pre-wrap">{item.content}</p>
                  </div>

                  {item.reply ? (
                    <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs font-bold text-emerald-900">
                        <span>Phản hồi từ Ban Quản Lý:</span>
                        {item.repliedAt && (
                          <span className="font-normal text-emerald-700">{formatDateTime(item.repliedAt)}</span>
                        )}
                      </div>
                      <p className="text-sm text-emerald-950 whitespace-pre-wrap">{item.reply}</p>
                    </div>
                  ) : (
                    <div className="text-xs text-slate-400 italic">Chưa có câu trả lời phản hồi từ Ban Quản Lý.</div>
                  )}

                  <div className="text-xs text-slate-400 mt-auto">Thời gian gửi: {formatDateTime(item.createdAt)}</div>
                </div>

                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <Button variant="primary" size="sm" onClick={() => openReplyModal(item)}>
                      {item.reply ? 'Sửa câu trả lời' : 'Soạn phản hồi'}
                    </Button>
                    <Button
                      variant={item.isResolved ? 'secondary' : 'success'}
                      size="sm"
                      disabled={statusUpdatingId === item.id}
                      onClick={() => handleToggleStatus(item)}
                    >
                      {statusUpdatingId === item.id ? 'Đang lưu...' : item.isResolved ? 'Mở lại' : 'Đã xong'}
                    </Button>
                  </div>
                  <Button variant="secondary" size="sm" className="w-full" onClick={() => setViewingFeedback(item)}>
                    Xem chi tiết toàn diện
                  </Button>
                </div>
              </article>
            ))}
          </div>
        )}

        {/* 5. PAGINATION */}
        {feedbacks.length > 0 && pagination.totalPages > 1 && (
          <Pagination
            currentPage={pagination.page}
            totalPages={pagination.totalPages}
            totalRecords={pagination.total}
            isLoading={loading}
            onPageChange={(p) => fetchFeedbacks(p)}
          />
        )}
      </div>

      <FeedbackReplyModal
        feedback={replyingFeedback}
        replyContent={replyContent}
        onChangeReplyContent={setReplyContent}
        replyIsResolved={replyIsResolved}
        onChangeReplyIsResolved={setReplyIsResolved}
        submitting={replySubmitting}
        error={replyError}
        onClose={() => setReplyingFeedback(null)}
        onSubmit={handleSendReply}
      />

      <FeedbackDetailModal
        feedback={viewingFeedback}
        formatDateTime={formatDateTime}
        onClose={() => setViewingFeedback(null)}
      />

      {toast && (
        <aside className="fixed bottom-4 right-4 left-4 sm:left-auto sm:max-w-md z-50" role="status" aria-live="polite">
          <AlertBanner type={toast.type} message={toast.message} onClose={() => setToast(null)} />
        </aside>
      )}
    </div>
  );
};

export default FeedbackManagementPage;
