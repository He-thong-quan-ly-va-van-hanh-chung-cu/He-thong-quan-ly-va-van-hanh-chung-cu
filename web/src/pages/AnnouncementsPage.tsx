// =========================================================================
// TRANG QUẢN LÝ & PHÁT THÔNG BÁO TÒA NHÀ (ANNOUNCEMENTS PAGE)
// Phụ trách: Thành viên Oanh (Senior Full-Stack & UI/UX Integration Engineer)
// Định hướng thiết kế: Civic Clarity + Warm Modern (Dễ tiếp cận, thân thiện mọi lứa tuổi)
// Tuân thủ WCAG 2.2 AA, Touch target >= 44px, Nhãn tiếng Việt rõ ràng, Chống Race Condition
// =========================================================================

import React, { useState, useEffect, useCallback, useRef } from 'react';
import axiosClient from '../api/axiosClient';
import { API_ENDPOINTS } from '../api/endpoints';
import { ApiEnvelope } from '../utils/auth';
import { fetchAllPaginatedItems, formatPaginationWarning } from '../utils/apiPagination';
import { validateAnnouncementPayload } from '../utils/announcementsFeedbackValidation';
import {
  AlertBanner,
  Badge,
  Button,
  EmptyState,
  ErrorState,
  LoadingSpinner,
  PageHeader,
  Pagination,
} from '../components/common';
import {
  ApiErrorShape,
  NotificationItem,
  PaginationMeta,
  RoomOption,
  ScopeFilterType,
  TECHNICIAN_NOTIFICATION_TARGET,
} from './announcements/types';
import {
  AnnouncementDetailModal,
  CreateAnnouncementModal,
} from './announcements/AnnouncementModals';

export * from './announcements/types';

// -------------------------------------------------------------------------
// COMPONENT CHÍNH: AnnouncementsPage
// -------------------------------------------------------------------------

export const AnnouncementsPage: React.FC = () => {
  const isMountedRef = useRef<boolean>(true);
  const fetchSeqRef = useRef<number>(0);

  // Danh sách thông báo & phân trang
  const [announcements, setAnnouncements] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 6,
    total: 0,
    totalPages: 1,
  });

  // Bộ lọc phạm vi & tìm kiếm
  const [scopeFilter, setScopeFilter] = useState<ScopeFilterType>('ALL');
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');

  // Danh mục phòng nạp cho dropdown tạo thông báo
  const [availableRooms, setAvailableRooms] = useState<RoomOption[]>([]);
  const [dataTruncationWarning, setDataTruncationWarning] = useState<string>('');
  const [roomsTruncationWarning, setRoomsTruncationWarning] = useState<string>('');

  // State Modal: Soạn thông báo mới
  const [isCreateModalOpen, setIsCreateModalOpen] = useState<boolean>(false);
  const [createTitle, setCreateTitle] = useState<string>('');
  const [createContent, setCreateContent] = useState<string>('');
  const [createScope, setCreateScope] = useState<'ALL' | 'ROOM' | 'TECHNICIAN'>('ALL');
  const [createTargetRoom, setCreateTargetRoom] = useState<string>('');
  const [createSubmitting, setCreateSubmitting] = useState<boolean>(false);
  const [createError, setCreateError] = useState<string>('');

  // State Modal: Xem chi tiết thông báo
  const [viewingItem, setViewingItem] = useState<NotificationItem | null>(null);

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

  // Đóng modal bằng phím Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (isCreateModalOpen && !createSubmitting) {
        setIsCreateModalOpen(false);
      } else if (viewingItem) {
        setViewingItem(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isCreateModalOpen, createSubmitting, viewingItem]);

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
  // NẠP DANH SÁCH PHÒNG PHỤC VỤ CHỌN CĂN HỘ NHẬN THÔNG BÁO
  // -------------------------------------------------------------------------
  const fetchAvailableRooms = useCallback(async () => {
    try {
      const roomsRes = await fetchAllPaginatedItems<RoomOption>(API_ENDPOINTS.ROOMS.LIST);
      if (isMountedRef.current) {
        setAvailableRooms(roomsRes.items);
        setRoomsTruncationWarning(
          roomsRes.truncated && !roomsRes.aborted
            ? formatPaginationWarning('căn hộ', roomsRes)
            : ''
        );
      }
    } catch {
      // Giữ danh sách rỗng nếu có lỗi cục bộ
    }
  }, []);

  useEffect(() => {
    fetchAvailableRooms();
  }, [fetchAvailableRooms]);

  // -------------------------------------------------------------------------
  // NẠP DANH SÁCH THÔNG BÁO CÓ PHÂN TRANG VÀ BỘ LỌC
  // -------------------------------------------------------------------------
  const fetchAnnouncements = useCallback(
    async (pageToLoad: number = 1) => {
      const seq = ++fetchSeqRef.current;
      setLoading(true);
      setErrorMsg('');

      try {
        const hasLocalFilter = scopeFilter !== 'ALL' || Boolean(debouncedSearch.trim());

        if (!hasLocalFilter) {
          const params = new URLSearchParams();
          params.append('page', String(pageToLoad));
          params.append('limit', String(pagination.limit));
          params.append('view', 'managed');

          const url = `${API_ENDPOINTS.NOTIFICATIONS.LIST}?${params.toString()}`;
          const res = (await axiosClient.get(url)) as unknown as ApiEnvelope<NotificationItem[]>;

          if (seq === fetchSeqRef.current && isMountedRef.current) {
            setDataTruncationWarning('');
            if (res && res.success && Array.isArray(res.data)) {
              setAnnouncements(res.data);
              if (res.pagination) {
                setPagination({
                  page: res.pagination.page,
                  limit: res.pagination.limit,
                  total: res.pagination.total,
                  totalPages: Math.max(1, res.pagination.totalPages),
                });
              }
            } else {
              setAnnouncements([]);
              setErrorMsg(res?.message || 'Không thể tải danh sách thông báo.');
            }
          }
        } else {
          // Backend /api/notifications giới hạn tối đa limit=50 mỗi trang
          const listRes = await fetchAllPaginatedItems<NotificationItem>(
            API_ENDPOINTS.NOTIFICATIONS.LIST,
            { view: 'managed' },
            { pageLimit: 50 }
          );

          if (seq !== fetchSeqRef.current || !isMountedRef.current) return;

          setDataTruncationWarning(
            listRes.truncated && !listRes.aborted
              ? formatPaginationWarning('thông báo khi lọc', listRes)
              : ''
          );

          let list = listRes.items;

          if (scopeFilter === 'GENERAL') {
            list = list.filter((item) =>
              item.targetScope
                ? item.targetScope === 'BUILDING'
                : !item.targetRoom || !item.targetRoom.trim()
            );
          } else if (scopeFilter === 'TECHNICIAN') {
            list = list.filter(
              (item) =>
                (item.targetScope === 'DEPARTMENT' && item.targetDepartment === 'TECHNICAL') ||
                item.targetRoom?.trim() === TECHNICIAN_NOTIFICATION_TARGET
            );
          } else if (scopeFilter === 'TARGETED') {
            list = list.filter(
              (item) =>
                item.targetScope === 'ROOM' ||
                (item.targetRoom &&
                  item.targetRoom.trim() &&
                  item.targetRoom.trim() !== TECHNICIAN_NOTIFICATION_TARGET)
            );
          }

          if (debouncedSearch.trim()) {
            const q = debouncedSearch.trim().toLowerCase();
            list = list.filter(
              (item) =>
                item.title.toLowerCase().includes(q) ||
                item.content.toLowerCase().includes(q) ||
                (item.targetRoom && item.targetRoom.toLowerCase().includes(q))
            );
          }

          const totalFiltered = list.length;
          const totalPagesFiltered = Math.max(1, Math.ceil(totalFiltered / pagination.limit));
          const safePage = Math.min(Math.max(1, pageToLoad), totalPagesFiltered);
          const startIdx = (safePage - 1) * pagination.limit;

          setAnnouncements(list.slice(startIdx, startIdx + pagination.limit));
          setPagination({
            page: safePage,
            limit: pagination.limit,
            total: totalFiltered,
            totalPages: totalPagesFiltered,
          });
        }
      } catch (err: unknown) {
        if (seq === fetchSeqRef.current && isMountedRef.current) {
          setAnnouncements([]);
          setErrorMsg(parseErrorMessage(err, 'Lỗi kết nối máy chủ khi nạp thông báo tòa nhà.'));
        }
      } finally {
        if (seq === fetchSeqRef.current && isMountedRef.current) {
          setLoading(false);
        }
      }
    },
    [pagination.limit, scopeFilter, debouncedSearch]
  );

  useEffect(() => {
    fetchAnnouncements(1);
  }, [fetchAnnouncements]);

  // -------------------------------------------------------------------------
  // HÀNH ĐỘNG: SOẠN & PHÁT THÔNG BÁO MỚI (POST /api/notifications)
  // -------------------------------------------------------------------------
  const openCreateModal = () => {
    setCreateTitle('');
    setCreateContent('');
    setCreateScope('ALL');
    setCreateTargetRoom('');
    setCreateError('');
    setIsCreateModalOpen(true);
  };

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createSubmitting) return;
    setCreateError('');

    const targetRoomVal =
      createScope === 'ROOM' ? createTargetRoom.trim() : null;

    if (createScope === 'ROOM' && !targetRoomVal) {
      setCreateError('Vui lòng chọn hoặc nhập số căn hộ nhận thông báo.');
      return;
    }

    // Kiểm định tiền kiểm dữ liệu (không gửi magic string TECHNICIAN lên backend)
    const validation = validateAnnouncementPayload({
      title: createTitle,
      content: createContent,
      targetRoom: targetRoomVal,
    });

    if (!validation.isValid || !validation.data) {
      setCreateError(validation.error || 'Dữ liệu thông báo không hợp lệ.');
      return;
    }

    setCreateSubmitting(true);

    try {
      const matchedRoom =
        createScope === 'ROOM' && targetRoomVal
          ? availableRooms.find((r) => r.roomNumber === targetRoomVal)
          : undefined;
      const payload =
        createScope === 'TECHNICIAN'
          ? {
              title: validation.data.title,
              content: validation.data.content,
              targetScope: 'DEPARTMENT',
              targetDepartment: 'TECHNICAL',
              priority: 'NORMAL',
            }
          : createScope === 'ROOM'
            ? {
                title: validation.data.title,
                content: validation.data.content,
                targetScope: 'ROOM',
                ...(matchedRoom ? { targetRoomId: matchedRoom.id } : {}),
                targetRoom: targetRoomVal,
                priority: 'NORMAL',
              }
            : {
                title: validation.data.title,
                content: validation.data.content,
                targetScope: 'BUILDING',
                priority: 'NORMAL',
              };

      await axiosClient.post(API_ENDPOINTS.NOTIFICATIONS.CREATE, payload);

      if (!isMountedRef.current) return;
      setToast({
        type: 'success',
        message:
          createScope === 'TECHNICIAN'
            ? 'Đã phát hành thành công thông báo riêng tới Ban Kỹ Thuật!'
            : targetRoomVal
              ? `Đã phát hành thành công thông báo tới căn hộ [${targetRoomVal}].`
              : 'Đã phát hành thành công thông báo chung tới toàn bộ cư dân tòa nhà!',
      });
      setIsCreateModalOpen(false);
      fetchAnnouncements(1);
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      setCreateError(parseErrorMessage(err, 'Lỗi máy chủ khi phát thông báo.'));
    } finally {
      if (isMountedRef.current) {
        setCreateSubmitting(false);
      }
    }
  };

  return (
    <div className="w-full max-w-7xl mx-auto space-y-5">
      {/* 1. HEADER */}
      <PageHeader
        accent="cyan"
        eyebrow="Thông báo tòa nhà"
        title="Quản Lý & Phát Thông Báo Tòa Nhà"
        description="Soạn và gửi thông báo của Ban Quản Lý tới toàn thể cư dân, từng căn hộ hoặc Ban Kỹ Thuật"
        actions={
          <Button variant="primary" onClick={openCreateModal} title="Tạo thông báo mới">
            Tạo thông báo mới
          </Button>
        }
      />

      {/* 2. FILTER & SEARCH */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/20 outline-none"
            placeholder="Tìm kiếm theo tiêu đề, nội dung hoặc số phòng..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
          <select
            aria-label="Lọc phạm vi thông báo"
            className="min-h-[44px] sm:min-w-[200px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-800 focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/20 outline-none"
            value={scopeFilter}
            onChange={(e) => setScopeFilter(e.target.value as ScopeFilterType)}
          >
            <option value="ALL">Tất cả phạm vi</option>
            <option value="GENERAL">Toàn tòa nhà</option>
            <option value="TARGETED">Riêng căn hộ</option>
            <option value="TECHNICIAN">Riêng Ban Kỹ Thuật (BKT)</option>
          </select>
        </div>
      </section>

      {/* 3. MAIN LIST */}
      <div className="space-y-4">
        {dataTruncationWarning && (
          <AlertBanner type="warning" message={dataTruncationWarning} />
        )}
        {loading ? (
          <LoadingSpinner text="Đang tải danh sách thông báo tòa nhà..." />
        ) : errorMsg ? (
          <ErrorState
            title="Không thể tải dữ liệu thông báo"
            message={errorMsg}
            onRetry={() => fetchAnnouncements(pagination.page)}
          />
        ) : announcements.length === 0 ? (
          <EmptyState
            title="Không tìm thấy thông báo nào"
            description={
              scopeFilter !== 'ALL' || debouncedSearch
                ? 'Không có thông báo nào phù hợp với bộ lọc tìm kiếm hiện tại.'
                : 'Chưa có thông báo nào được phát hành. Bấm "Tạo thông báo mới" để gửi tin tức tới cư dân.'
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {announcements.map((item) => (
              <article
                key={item.id}
                role="button"
                tabIndex={0}
                className="bg-white border border-slate-200 hover:border-cyan-300 rounded-2xl p-4 shadow-sm hover:shadow-md transition cursor-pointer flex flex-col gap-3"
                onClick={() => setViewingItem(item)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setViewingItem(item);
                  }
                }}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    {item.targetRoom?.trim() === TECHNICIAN_NOTIFICATION_TARGET ||
                    (item.targetScope === 'DEPARTMENT' && item.targetDepartment === 'TECHNICAL') ? (
                      <Badge variant="success">Ban Kỹ Thuật (BKT)</Badge>
                    ) : item.targetRoom && item.targetRoom.trim() ? (
                      <Badge variant="info">Căn hộ: P.{item.targetRoom}</Badge>
                    ) : (
                      <Badge variant="cyan">Toàn Tòa Nhà</Badge>
                    )}
                  </div>
                  <div className="text-xs text-slate-500">{formatDateTime(item.createdAt)}</div>
                </div>
                <h3 className="text-base font-bold text-slate-900 line-clamp-2 leading-snug">{item.title}</h3>
              </article>
            ))}
          </div>
        )}

        {/* 5. PAGINATION */}
        {announcements.length > 0 && pagination.totalPages > 1 && (
          <Pagination
            currentPage={pagination.page}
            totalPages={pagination.totalPages}
            totalRecords={pagination.total}
            isLoading={loading}
            onPageChange={(p) => fetchAnnouncements(p)}
          />
        )}
      </div>

      <CreateAnnouncementModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onSubmit={handleCreateAnnouncement}
        title={createTitle}
        onChangeTitle={setCreateTitle}
        scope={createScope}
        onChangeScope={setCreateScope}
        targetRoom={createTargetRoom}
        onChangeTargetRoom={setCreateTargetRoom}
        content={createContent}
        onChangeContent={setCreateContent}
        availableRooms={availableRooms}
        roomsTruncationWarning={roomsTruncationWarning}
        submitting={createSubmitting}
        error={createError}
      />

      <AnnouncementDetailModal
        item={viewingItem}
        formatDateTime={formatDateTime}
        onClose={() => setViewingItem(null)}
      />

      {toast && (
        <aside className="fixed bottom-4 right-4 left-4 sm:left-auto sm:max-w-md z-50" role="status" aria-live="polite">
          <AlertBanner type={toast.type} message={toast.message} onClose={() => setToast(null)} />
        </aside>
      )}
    </div>
  );
};

export default AnnouncementsPage;
