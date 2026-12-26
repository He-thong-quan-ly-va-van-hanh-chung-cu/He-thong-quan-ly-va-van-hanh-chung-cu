// =========================================================================
// HOOK QUẢN LÝ THÔNG BÁO & TRẠNG THÁI ĐỌC SERVER-SIDE (PROMPT 8/10)
// - Nguồn sự thật DUY NHẤT: PostgreSQL (NotificationRead) qua REST API
// - KHÔNG dùng localStorage làm nguồn quyết định unreadCount hay read state
// - Chỉ chạy MỘT lần import idempotent nếu phát hiện key legacy cũ, rồi xóa ngay
// - Đồng bộ realtime cross-tab / cross-browser qua singleton RealtimeClient
// =========================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import axiosClient from '../api/axiosClient';
import { API_ENDPOINTS } from '../api/endpoints';
import { type ApiEnvelope, getStoredToken, getStoredUser, subscribeAuthSessionChanges } from './auth';
import { subscribeRealtimeEvent } from './realtimeClient';
import {
  ACTIVITY_READ_STORAGE_PREFIX,
  type ActivityEventType,
  type ActivityItem,
  getActivitySeeAllPath,
  isSafeInternalTargetPath,
} from './activityNotifications';

const MAX_ACTIVITY_ITEMS = 30;
const HARD_MAX_ACTIVITY_ITEMS = 50;

interface IncomingActivitySocketPayload {
  id: string;
  type: ActivityEventType;
  title: string;
  description: string;
  detail?: string;
  createdAt: string;
  actorUserId?: number | null;
  notificationId?: number | null;
  priority?: string;
  entityType?: string;
  targetPathByRole?: Partial<Record<string, string>>;
}

interface IncomingReadSyncPayload {
  userId?: number;
  notificationId?: number | null;
  activityKey?: string | null;
  readAt?: string;
}

interface ActivityApiResponse extends ApiEnvelope<ActivityItem[]> {
  unreadCount?: number;
}

const importedLegacyUsers = new Set<number>();

async function migrateLegacyLocalStorageOnce(userId: number): Promise<void> {
  if (importedLegacyUsers.has(userId)) return;
  try {
    if (typeof localStorage === 'undefined') return;
    const key = `${ACTIVITY_READ_STORAGE_PREFIX}${userId}`;
    const raw = localStorage.getItem(key);
    if (!raw) {
      importedLegacyUsers.add(userId);
      return;
    }
    importedLegacyUsers.add(userId);
    const parsed = JSON.parse(raw) as { lastReadAt?: unknown; readIds?: unknown };
    const readIds = Array.isArray(parsed?.readIds)
      ? parsed.readIds.filter((x): x is string => typeof x === 'string').slice(-120)
      : [];
    const lastReadAt = typeof parsed?.lastReadAt === 'string' ? parsed.lastReadAt : null;

    await axiosClient.post(API_ENDPOINTS.NOTIFICATIONS.ACTIVITY_IMPORT_READ_STATE, {
      readIds,
      lastReadAt,
    });
    // Xóa key legacy sau khi import thành công để PostgreSQL là nguồn duy nhất
    localStorage.removeItem(key);
  } catch {
    // Allow retry on next load if network failed
    importedLegacyUsers.delete(userId);
  }
}

export function useActivityNotifications(rawLimit: number = MAX_ACTIVITY_ITEMS) {
  const effectiveLimit = Math.max(1, Math.min(HARD_MAX_ACTIVITY_ITEMS, Math.floor(rawLimit || MAX_ACTIVITY_ITEMS)));
  const isMountedRef = useRef(true);
  const fetchSeqRef = useRef(0);

  const [sessionState, setSessionState] = useState(() => ({
    token: getStoredToken(),
    role: getStoredUser()?.role,
    userId: getStoredUser()?.id ?? null,
  }));

  const [items, setItems] = useState<ActivityItem[]>([]);
  const [serverUnreadCount, setServerUnreadCount] = useState<number>(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    isMountedRef.current = true;
    const syncSession = () => {
      const nextToken = getStoredToken();
      const nextUser = getStoredUser();
      setSessionState((prev) => {
        if (
          prev.token === nextToken &&
          prev.role === nextUser?.role &&
          prev.userId === (nextUser?.id ?? null)
        ) {
          return prev;
        }
        return {
          token: nextToken,
          role: nextUser?.role,
          userId: nextUser?.id ?? null,
        };
      });
    };
    syncSession();
    const unsub = subscribeAuthSessionChanges(syncSession);
    return () => {
      isMountedRef.current = false;
      unsub();
    };
  }, []);

  // Xóa sạch trạng thái cũ ngay lập tức khi đổi tài khoản / logout (chống rò chéo user)
  useEffect(() => {
    fetchSeqRef.current += 1;
    setItems([]);
    setServerUnreadCount(0);
  }, [sessionState.userId, sessionState.role, sessionState.token]);

  const fetchFromServer = useCallback(async () => {
    if (!sessionState.token || !sessionState.userId) {
      setItems([]);
      setServerUnreadCount(0);
      return;
    }
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    try {
      await migrateLegacyLocalStorageOnce(sessionState.userId);
      const [activityRes, countRes] = await Promise.all([
        axiosClient.get(
          `${API_ENDPOINTS.NOTIFICATIONS.ACTIVITY}?limit=${effectiveLimit}`
        ) as unknown as Promise<ActivityApiResponse>,
        axiosClient.get(
          API_ENDPOINTS.NOTIFICATIONS.UNREAD_COUNT
        ) as unknown as Promise<ApiEnvelope<{ unreadCount: number }>>,
      ]);
      if (seq !== fetchSeqRef.current || !isMountedRef.current) return;
      if (activityRes?.success && Array.isArray(activityRes.data)) {
        setItems(activityRes.data.slice(0, effectiveLimit));
      }
      if (countRes?.success && typeof countRes.data?.unreadCount === 'number') {
        setServerUnreadCount(Math.max(0, countRes.data.unreadCount));
      } else if (typeof activityRes?.unreadCount === 'number') {
        setServerUnreadCount(Math.max(0, activityRes.unreadCount));
      }
    } catch {
      // Fail silently for passive notification bell
    } finally {
      if (seq === fetchSeqRef.current && isMountedRef.current) {
        setLoading(false);
      }
    }
  }, [effectiveLimit, sessionState.token, sessionState.userId]);

  useEffect(() => {
    void fetchFromServer();
  }, [fetchFromServer]);

  // Đăng ký sự kiện qua single-socket RealtimeClient dùng chung (không tạo kết nối thứ 2)
  useEffect(() => {
    const role = sessionState.role;
    const currentUserId = sessionState.userId;
    if (!sessionState.token || !role || !currentUserId) return;

    const unsubActivity = subscribeRealtimeEvent('activity:new', (payload: IncomingActivitySocketPayload) => {
      if (!payload || typeof payload.id !== 'string') return;
      const candidatePath =
        (payload.targetPathByRole && role && payload.targetPathByRole[role]) ||
        getActivitySeeAllPath(role);
      const resolvedPath = isSafeInternalTargetPath(candidatePath) ? candidatePath : '/notifications';
      const nextItem: ActivityItem = {
        id: payload.id,
        type: payload.type,
        title: payload.title,
        description: payload.description,
        ...(typeof payload.detail === 'string' ? { detail: payload.detail } : {}),
        createdAt: payload.createdAt || new Date().toISOString(),
        actorUserId: payload.actorUserId ?? null,
        notificationId: payload.notificationId ?? null,
        priority: payload.priority || 'NORMAL',
        entityType: payload.entityType || 'Notification',
        targetPath: resolvedPath,
        isRead: false,
        readAt: null,
      };
      setItems((prev) => {
        const exists = prev.some((it) => it.id === nextItem.id);
        if (!exists) {
          setServerUnreadCount((c) => c + 1);
        }
        const deduped = prev.filter((it) => it.id !== nextItem.id);
        return [nextItem, ...deduped].slice(0, effectiveLimit);
      });
    });

    const unsubRead = subscribeRealtimeEvent('notification:read', (payload: IncomingReadSyncPayload) => {
      if (payload?.userId && Number(payload.userId) !== currentUserId) return;
      const key = payload?.activityKey || (payload?.notificationId ? `notif-${payload.notificationId}` : '');
      const readAt = payload?.readAt || new Date().toISOString();
      if (!key) {
        void fetchFromServer();
        return;
      }
      setItems((prev) => {
        let decremented = false;
        const next = prev.map((it) => {
          const matches =
            it.id === key ||
            (payload?.notificationId && it.notificationId === payload.notificationId);
          if (matches && !it.isRead) {
            decremented = true;
            return { ...it, isRead: true, readAt };
          }
          return it;
        });
        if (decremented) {
          setServerUnreadCount((c) => Math.max(0, c - 1));
        }
        return next;
      });
    });

    const unsubReadAll = subscribeRealtimeEvent('notification:read-all', (payload: { userId?: number; cutoff?: string }) => {
      if (payload?.userId && Number(payload.userId) !== currentUserId) return;
      const cutoffMs = payload?.cutoff ? new Date(payload.cutoff).getTime() : Date.now();
      const nowIso = new Date().toISOString();
      setItems((prev) =>
        prev.map((it) => {
          const itemMs = new Date(it.createdAt).getTime();
          if (!Number.isNaN(itemMs) && itemMs <= cutoffMs) {
            return { ...it, isRead: true, readAt: it.readAt || nowIso };
          }
          return it;
        })
      );
      void fetchFromServer();
    });

    const unsubReconnect = subscribeRealtimeEvent('connect', () => {
      void fetchFromServer();
    });

    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void fetchFromServer();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }

    return () => {
      unsubActivity();
      unsubRead();
      unsubReadAll();
      unsubReconnect();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, [effectiveLimit, fetchFromServer, sessionState.role, sessionState.token, sessionState.userId]);

  const markAsRead = useCallback(
    (itemId: string) => {
      if (!itemId || !sessionState.token || !sessionState.userId) return;
      const target = items.find((i) => i.id === itemId);
      const wasUnread = target ? !target.isRead : false;
      const nowIso = new Date().toISOString();

      // Optimistic update + authoritative PostgreSQL write
      if (wasUnread) {
        setItems((prev) => prev.map((it) => (it.id === itemId ? { ...it, isRead: true, readAt: nowIso } : it)));
        setServerUnreadCount((c) => Math.max(0, c - 1));
      }

      const promise = target?.notificationId
        ? axiosClient.post(API_ENDPOINTS.NOTIFICATIONS.MARK_READ(target.notificationId))
        : axiosClient.post(API_ENDPOINTS.NOTIFICATIONS.ACTIVITY_MARK_READ(itemId));

      void promise.catch(() => {
        // Revert via authoritative server fetch if request failed
        void fetchFromServer();
      });
    },
    [fetchFromServer, items, sessionState.token, sessionState.userId]
  );

  const markAllAsRead = useCallback(() => {
    if (!sessionState.token || !sessionState.userId) return;
    const cutoffIso = new Date().toISOString();
    setItems((prev) => prev.map((it) => ({ ...it, isRead: true, readAt: it.readAt || cutoffIso })));
    setServerUnreadCount(0);

    void axiosClient
      .post(API_ENDPOINTS.NOTIFICATIONS.ACTIVITY_READ_ALL, { before: cutoffIso })
      .then(() => fetchFromServer())
      .catch(() => fetchFromServer());
  }, [fetchFromServer, sessionState.token, sessionState.userId]);

  const isUnread = useCallback((item: ActivityItem) => !item.isRead, []);

  return {
    items,
    unreadCount: serverUnreadCount,
    loading,
    isUnread,
    markAsRead,
    markAllAsRead,
    refresh: fetchFromServer,
  };
}
