import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axiosClient from '../api/axiosClient';
import { API_ENDPOINTS } from '../api/endpoints';
import { type ApiEnvelope, getStoredToken, getStoredUser, subscribeAuthSessionChanges } from './auth';
import { subscribeRealtimeEvent } from './realtimeClient';
import {
  ACTIVITY_READ_STORAGE_PREFIX,
  type ActivityEventType,
  type ActivityItem,
  type ActivityReadState,
  countUnreadActivities,
  createDefaultReadState,
  getActivitySeeAllPath,
  isActivityItemUnread,
} from './activityNotifications';

const MAX_ACTIVITY_ITEMS = 30;
const HARD_MAX_ACTIVITY_ITEMS = 50;
const MAX_READ_IDS = 120;

const activityReadListeners = new Set<() => void>();

function notifyActivityReadListeners(): void {
  activityReadListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Ignore individual subscriber failures
    }
  });
}

interface IncomingActivitySocketPayload {
  id: string;
  type: ActivityEventType;
  title: string;
  description: string;
  detail?: string;
  createdAt: string;
  actorUserId?: number | null;
  targetPathByRole?: Partial<Record<string, string>>;
}

function readStoredReadState(userId: number | null | undefined): ActivityReadState {
  if (!userId) return createDefaultReadState();
  try {
    if (typeof localStorage === 'undefined') return createDefaultReadState();
    const raw = localStorage.getItem(`${ACTIVITY_READ_STORAGE_PREFIX}${userId}`);
    if (!raw) return createDefaultReadState();
    const parsed = JSON.parse(raw) as Partial<ActivityReadState>;
    if (!parsed || typeof parsed.lastReadAt !== 'string') {
      return createDefaultReadState();
    }
    return {
      lastReadAt: parsed.lastReadAt,
      readIds: Array.isArray(parsed.readIds)
        ? parsed.readIds.filter((id): id is string => typeof id === 'string').slice(-MAX_READ_IDS)
        : [],
    };
  } catch {
    return createDefaultReadState();
  }
}

function saveStoredReadState(userId: number | null | undefined, state: ActivityReadState): void {
  if (!userId) return;
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      `${ACTIVITY_READ_STORAGE_PREFIX}${userId}`,
      JSON.stringify({
        lastReadAt: state.lastReadAt,
        readIds: state.readIds.slice(-MAX_READ_IDS),
      })
    );
  } catch {
    // Ignore storage quota errors
  } finally {
    notifyActivityReadListeners();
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
  const [loading, setLoading] = useState(false);
  const [readState, setReadState] = useState<ActivityReadState>(() =>
    readStoredReadState(getStoredUser()?.id ?? null)
  );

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

  useEffect(() => {
    // Xóa sạch danh sách cũ ngay lập tức khi đổi tài khoản / vai trò (chống rò rỉ chéo giữa các actor)
    fetchSeqRef.current += 1;
    setItems([]);
    setReadState(readStoredReadState(sessionState.userId));
    const syncReadState = () => {
      if (!isMountedRef.current) return;
      setReadState(readStoredReadState(sessionState.userId));
    };
    activityReadListeners.add(syncReadState);
    return () => {
      activityReadListeners.delete(syncReadState);
    };
  }, [sessionState.userId, sessionState.role, sessionState.token]);

  const fetchActivity = useCallback(async () => {
    if (!sessionState.token || !sessionState.userId) {
      setItems([]);
      return;
    }
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    try {
      const res = (await axiosClient.get(
        `${API_ENDPOINTS.NOTIFICATIONS.ACTIVITY}?limit=${effectiveLimit}`
      )) as unknown as ApiEnvelope<ActivityItem[]>;
      if (seq !== fetchSeqRef.current || !isMountedRef.current) return;
      if (res?.success && Array.isArray(res.data)) {
        setItems(res.data.slice(0, effectiveLimit));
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
    void fetchActivity();
  }, [fetchActivity]);

  // Đăng ký sự kiện qua single-socket RealtimeClient dùng chung (không tạo kết nối Socket thứ 2)
  useEffect(() => {
    const role = sessionState.role;
    if (!sessionState.token || !role) return;

    const unsubActivity = subscribeRealtimeEvent('activity:new', (payload: IncomingActivitySocketPayload) => {
      if (!payload || typeof payload.id !== 'string') return;
      const resolvedPath =
        (payload.targetPathByRole && role && payload.targetPathByRole[role]) ||
        getActivitySeeAllPath(role);
      const nextItem: ActivityItem = {
        id: payload.id,
        type: payload.type,
        title: payload.title,
        description: payload.description,
        ...(typeof payload.detail === 'string' ? { detail: payload.detail } : {}),
        createdAt: payload.createdAt || new Date().toISOString(),
        actorUserId: payload.actorUserId ?? null,
        targetPath: resolvedPath,
      };
      setItems((prev) => {
        const deduped = prev.filter((it) => it.id !== nextItem.id);
        return [nextItem, ...deduped].slice(0, effectiveLimit);
      });
    });

    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void fetchActivity();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }

    return () => {
      unsubActivity();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, [effectiveLimit, fetchActivity, sessionState.role, sessionState.token, sessionState.userId]);

  const markAsRead = useCallback(
    (itemId: string) => {
      if (!itemId) return;
      setReadState((prev) => {
        if (prev.readIds.includes(itemId)) return prev;
        const next: ActivityReadState = {
          lastReadAt: prev.lastReadAt,
          readIds: [...prev.readIds, itemId].slice(-MAX_READ_IDS),
        };
        saveStoredReadState(sessionState.userId, next);
        return next;
      });
    },
    [sessionState.userId]
  );

  const markAllAsRead = useCallback(() => {
    const latestMs = items.reduce((max, item) => {
      const t = new Date(item.createdAt).getTime();
      return Number.isNaN(t) ? max : Math.max(max, t);
    }, Date.now());
    const next: ActivityReadState = {
      lastReadAt: new Date(Math.max(Date.now(), latestMs)).toISOString(),
      readIds: [],
    };
    saveStoredReadState(sessionState.userId, next);
    setReadState(next);
  }, [items, sessionState.userId]);

  const isUnread = useCallback(
    (item: ActivityItem) => isActivityItemUnread(item, sessionState.userId, readState),
    [readState, sessionState.userId]
  );

  const unreadCount = useMemo(
    () => countUnreadActivities(items, sessionState.userId, readState),
    [items, readState, sessionState.userId]
  );

  return {
    items,
    unreadCount,
    loading,
    isUnread,
    markAsRead,
    markAllAsRead,
    refresh: fetchActivity,
  };
}
