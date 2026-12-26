import { useEffect, useRef, useState } from 'react';
import { getStoredToken, getStoredUser, subscribeAuthSessionChanges } from './auth';
import { subscribeRealtimeConnection, subscribeRealtimeEvent } from './realtimeClient';

export { MAX_SERVER_DISCONNECT_RETRIES, SOCKET_STABILITY_WINDOW_MS } from './realtimeClient';

/**
 * Đăng ký sự kiện `notification:new` trên singleton RealtimeClient dùng chung (không mở kết nối riêng).
 */
export function useResidentNotificationSocket(
  onRefresh: (reason: 'connect' | 'notification:new') => void
): boolean {
  const latestRefreshRef = useRef(onRefresh);
  latestRefreshRef.current = onRefresh;
  const [connected, setConnected] = useState(false);

  const [sessionState, setSessionState] = useState(() => ({
    token: getStoredToken(),
    role: getStoredUser()?.role,
    userId: getStoredUser()?.id,
  }));

  useEffect(() => {
    const syncSession = () => {
      const nextToken = getStoredToken();
      const nextUser = getStoredUser();
      setSessionState((prev) => {
        if (
          prev.token === nextToken &&
          prev.role === nextUser?.role &&
          prev.userId === nextUser?.id
        ) {
          return prev;
        }
        return { token: nextToken, role: nextUser?.role, userId: nextUser?.id };
      });
    };

    syncSession();
    return subscribeAuthSessionChanges(syncSession);
  }, []);

  useEffect(() => {
    if (!sessionState.token || sessionState.role !== 'RESIDENT') {
      setConnected(false);
      return;
    }

    const unsubConn = subscribeRealtimeConnection(setConnected);
    const unsubConnect = subscribeRealtimeEvent('connect', () => {
      latestRefreshRef.current('connect');
    });
    const unsubNotif = subscribeRealtimeEvent('notification:new', () => {
      latestRefreshRef.current('notification:new');
    });

    return () => {
      unsubConn();
      unsubConnect();
      unsubNotif();
    };
  }, [sessionState.role, sessionState.token, sessionState.userId]);

  return connected;
}
