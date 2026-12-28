import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  formatRelativeTimeVi,
  getActivityTypeLabel,
  getNotificationPriorityMeta,
  isSafeInternalTargetPath,
} from '../utils/activityNotifications';
import { useActivityNotifications } from '../utils/useActivityNotifications';

export const NotificationsCenterPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlSelectedId = searchParams.get('selected') || '';
  const markedUrlIdRef = useRef<string>('');

  const {
    items,
    unreadCount,
    loading,
    isUnread,
    markAsRead,
    markAllAsRead,
    refresh,
  } = useActivityNotifications(50);

  const [selectedId, setSelectedId] = useState<string>(urlSelectedId);
  const [readFilter, setReadFilter] = useState<'ALL' | 'UNREAD' | 'READ'>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<string>('ALL');
  const [entityFilter, setEntityFilter] = useState<string>('ALL');

  const entityTypes = useMemo(() => {
    const set = new Set<string>();
    items.forEach((it) => {
      if (it.entityType) set.add(it.entityType);
    });
    return Array.from(set).sort();
  }, [items]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (readFilter === 'UNREAD' && !isUnread(item)) return false;
      if (readFilter === 'READ' && isUnread(item)) return false;
      if (priorityFilter !== 'ALL' && String(item.priority || 'NORMAL').toUpperCase() !== priorityFilter) {
        return false;
      }
      if (entityFilter !== 'ALL' && (item.entityType || 'Notification') !== entityFilter) {
        return false;
      }
      return true;
    });
  }, [entityFilter, isUnread, items, priorityFilter, readFilter]);

  useEffect(() => {
    if (filteredItems.length === 0) return;

    if (urlSelectedId) {
      const matched = filteredItems.find((item) => item.id === urlSelectedId);
      if (matched) {
        setSelectedId(matched.id);
        if (markedUrlIdRef.current !== matched.id) {
          markedUrlIdRef.current = matched.id;
          markAsRead(matched.id);
        }
        return;
      }
    }

    setSelectedId((prev) => {
      if (prev && filteredItems.some((item) => item.id === prev)) {
        return prev;
      }
      return filteredItems[0].id;
    });
  }, [filteredItems, markAsRead, urlSelectedId]);

  const selectedItem = useMemo(() => {
    if (filteredItems.length === 0) return null;
    return filteredItems.find((item) => item.id === selectedId) ?? filteredItems[0];
  }, [filteredItems, selectedId]);

  const handleSelectItem = (itemId: string) => {
    setSelectedId(itemId);
    markedUrlIdRef.current = itemId;
    markAsRead(itemId);
    setSearchParams({ selected: itemId }, { replace: true });
  };

  const canNavigateTarget = Boolean(
    selectedItem?.targetPath &&
      selectedItem.targetPath !== '/notifications' &&
      isSafeInternalTargetPath(selectedItem.targetPath)
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Trung tâm Thông báo</h1>
          {unreadCount > 0 && (
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-100 text-rose-700">
              {unreadCount} chưa đọc
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={markAllAsRead}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 transition"
            >
              <svg className="w-4 h-4 text-emerald-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              Đánh dấu tất cả đã đọc
            </button>
          )}
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 transition"
          >
            Làm mới
          </button>
        </div>
      </div>

      {/* Bộ lọc server-synced */}
      <div className="bg-white rounded-xl border border-slate-200 p-3 flex flex-wrap items-center gap-2.5">
        <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden text-xs font-semibold">
          {(['ALL', 'UNREAD', 'READ'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setReadFilter(tab)}
              className={`px-3 py-1.5 transition ${
                readFilter === tab ? 'bg-sky-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {tab === 'ALL' ? 'Tất cả' : tab === 'UNREAD' ? 'Chưa đọc' : 'Đã đọc'}
            </button>
          ))}
        </div>

        <select
          aria-label="Lọc theo mức độ ưu tiên"
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          className="text-xs font-medium rounded-lg border border-slate-200 px-2.5 py-1.5 bg-white text-slate-700"
        >
          <option value="ALL">Mọi mức ưu tiên</option>
          <option value="URGENT">Khẩn cấp</option>
          <option value="HIGH">Cao</option>
          <option value="NORMAL">Bình thường</option>
          <option value="LOW">Thấp</option>
        </select>

        <select
          aria-label="Lọc theo phân hệ"
          value={entityFilter}
          onChange={(e) => setEntityFilter(e.target.value)}
          className="text-xs font-medium rounded-lg border border-slate-200 px-2.5 py-1.5 bg-white text-slate-700"
        >
          <option value="ALL">Mọi phân hệ</option>
          {entityTypes.map((et) => (
            <option key={et} value={et}>
              {et}
            </option>
          ))}
        </select>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden grid grid-cols-1 md:grid-cols-[320px_1fr] lg:grid-cols-[360px_1fr] min-h-[540px]">
        <aside
          aria-label="Danh sách thông báo"
          className="border-b md:border-b-0 md:border-r border-slate-200 max-h-[360px] md:max-h-[680px] overflow-y-auto divide-y divide-slate-200"
        >
          {loading && filteredItems.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">Đang tải thông báo...</div>
          ) : filteredItems.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">Không có thông báo phù hợp bộ lọc.</div>
          ) : (
            filteredItems.map((item) => {
              const isSelected = selectedItem?.id === item.id;
              const unread = isUnread(item);
              const prio = getNotificationPriorityMeta(item.priority);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectItem(item.id)}
                  aria-current={isSelected ? 'true' : undefined}
                  className={`w-full text-left px-4 py-3.5 transition block ${
                    isSelected
                      ? 'bg-sky-600 text-white'
                      : unread
                        ? 'bg-sky-50/50 border-l-4 border-l-sky-500 text-slate-900 hover:bg-sky-50'
                        : 'bg-white text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        isSelected ? 'bg-white/20 text-white' : prio.className
                      }`}
                    >
                      {prio.label}
                    </span>
                    <span
                      className={`text-[11px] font-medium ${
                        isSelected ? 'text-sky-100' : 'text-slate-500'
                      }`}
                    >
                      {formatRelativeTimeVi(item.createdAt)}
                    </span>
                  </div>
                  <div
                    className={`text-[13px] leading-snug line-clamp-2 ${
                      isSelected
                        ? 'font-semibold text-white'
                        : unread
                          ? 'font-bold text-slate-900'
                          : 'font-medium text-slate-800'
                    }`}
                  >
                    {item.title}
                  </div>
                </button>
              );
            })
          )}
        </aside>

        <section aria-label="Chi tiết thông báo" className="flex flex-col min-w-0 bg-white">
          {!selectedItem ? (
            <div className="flex-1 flex items-center justify-center p-10 text-sm text-slate-500">
              {loading ? 'Đang tải nội dung thông báo...' : 'Chọn một thông báo ở danh sách bên trái để xem chi tiết.'}
            </div>
          ) : (
            <>
              <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-white">
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold text-slate-900 leading-snug">
                    {selectedItem.title}
                  </h2>
                  <div className="mt-1 text-xs text-slate-500 font-medium">
                    {formatRelativeTimeVi(selectedItem.createdAt)}
                    {selectedItem.createdAt && (
                      <span> · {new Date(selectedItem.createdAt).toLocaleString('vi-VN')}</span>
                    )}
                    {selectedItem.readAt && (
                      <span> · Đã đọc lúc {new Date(selectedItem.readAt).toLocaleString('vi-VN')}</span>
                    )}
                  </div>
                </div>

                {canNavigateTarget && (
                  <button
                    type="button"
                    onClick={() => navigate(selectedItem.targetPath)}
                    className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold shadow-sm transition"
                  >
                    <span>Đi tới</span>
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M13 7l5 5m0 0l-5 5m5-5H6" />
                    </svg>
                  </button>
                )}
              </div>

              <div className="p-6 flex-1 space-y-4 text-sm text-slate-700 leading-relaxed">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                    {getActivityTypeLabel(selectedItem.type)}
                  </span>
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                      getNotificationPriorityMeta(selectedItem.priority).className
                    }`}
                  >
                    Mức ưu tiên: {getNotificationPriorityMeta(selectedItem.priority).label}
                  </span>
                  {selectedItem.entityType && (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-50 text-slate-600 border border-slate-200">
                      Phân hệ: {selectedItem.entityType}
                    </span>
                  )}
                </div>

                {selectedItem.description && (
                  <p className="font-medium text-slate-900">{selectedItem.description}</p>
                )}
                {selectedItem.detail && (
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 whitespace-pre-wrap">
                    {selectedItem.detail}
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
};

export default NotificationsCenterPage;
