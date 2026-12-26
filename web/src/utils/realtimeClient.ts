// =========================================================================
// SINGLETON SOCKET.IO CLIENT (DUY NHẤT 1 KẾT NỐI MỖI TAB TRÌNH DUYỆT)
// Đây là file DUY NHẤT trong web/src/ được phép import socket.io-client & gọi io().
// Mọi Context/Hook khác đăng ký event qua subscribeRealtimeEvent().
// =========================================================================

import { io, type Socket } from 'socket.io-client';
import { getApiBaseUrl } from '../api/axiosClient';

export const MAX_SERVER_DISCONNECT_RETRIES = 3;
export const SOCKET_STABILITY_WINDOW_MS = 30000;

export type RealtimeEventName =
  | 'connect'
  | 'disconnect'
  | 'notification:new'
  | 'notification:read'
  | 'notification:read-all'
  | 'notification:updated'
  | 'activity:new'
  | 'permissions:updated'
  | 'auth:revoked'
  | 'emergency:alert'
  | 'emergency:updated';

type EventCallback = (payload: any) => void;
type ConnectionListener = (connected: boolean) => void;

let sharedSocket: Socket | null = null;
let connectedToken: string | null = null;
let connectedUserId: number | null = null;
let isConnected = false;
let serverDisconnects = 0;
let exhausted = false;
let stabilityTimer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;

const eventListeners = new Map<RealtimeEventName, Set<EventCallback>>();
const connectionListeners = new Set<ConnectionListener>();

function notifyConnection(next: boolean): void {
  if (isConnected === next) return;
  isConnected = next;
  connectionListeners.forEach((cb) => {
    try {
      cb(next);
    } catch {
      // Ignore subscriber error
    }
  });
}

function dispatchEvent(event: RealtimeEventName, payload?: any): void {
  const set = eventListeners.get(event);
  if (!set || set.size === 0) return;
  set.forEach((cb) => {
    try {
      cb(payload);
    } catch {
      // Ignore subscriber error
    }
  });
}

function clearStabilityTimer(): void {
  if (stabilityTimer) {
    clearTimeout(stabilityTimer);
    stabilityTimer = null;
  }
}

export function disconnectRealtimeClient(): void {
  generation += 1;
  clearStabilityTimer();
  if (sharedSocket) {
    try {
      sharedSocket.removeAllListeners();
      sharedSocket.disconnect();
    } catch {
      // Ignore disconnect error
    }
    sharedSocket = null;
  }
  connectedToken = null;
  connectedUserId = null;
  serverDisconnects = 0;
  exhausted = false;
  notifyConnection(false);
}

export function ensureRealtimeConnection(token: string | null, userId: number | null): void {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    disconnectRealtimeClient();
    return;
  }

  const baseUrl =
    getApiBaseUrl() || (typeof window !== 'undefined' ? window.location.origin : '');
  if (!token || !userId || !baseUrl) {
    disconnectRealtimeClient();
    return;
  }

  // Giữ nguyên kết nối hiện tại nếu cùng token & userId
  if (sharedSocket && connectedToken === token && connectedUserId === userId) {
    if (!sharedSocket.connected && !exhausted) {
      sharedSocket.connect();
    }
    return;
  }

  disconnectRealtimeClient();
  const attempt = generation;
  connectedToken = token;
  connectedUserId = userId;
  serverDisconnects = 0;
  exhausted = false;

  try {
    const client = io(baseUrl.replace(/\/+$/, ''), {
      autoConnect: false,
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 5,
      timeout: 10000,
    });

    sharedSocket = client;

    client.on('connect', () => {
      if (sharedSocket !== client || attempt !== generation) return;
      clearStabilityTimer();
      stabilityTimer = setTimeout(() => {
        if (sharedSocket === client && attempt === generation) {
          serverDisconnects = 0;
        }
      }, SOCKET_STABILITY_WINDOW_MS);
      notifyConnection(true);
      dispatchEvent('connect', undefined);
    });

    const forwardedEvents: RealtimeEventName[] = [
      'notification:new',
      'notification:read',
      'notification:read-all',
      'notification:updated',
      'activity:new',
      'permissions:updated',
      'emergency:alert',
      'emergency:updated',
    ];
    for (const evt of forwardedEvents) {
      client.on(evt, (payload: any) => {
        if (sharedSocket !== client || attempt !== generation) return;
        dispatchEvent(evt, payload);
      });
    }

    client.on('auth:revoked', (payload: any) => {
      if (sharedSocket !== client || attempt !== generation) return;
      exhausted = true;
      dispatchEvent('auth:revoked', payload);
      disconnectRealtimeClient();
    });

    client.on('disconnect', (reason: string) => {
      if (sharedSocket !== client || attempt !== generation) return;
      clearStabilityTimer();
      notifyConnection(false);
      dispatchEvent('disconnect', reason);

      if (reason === 'io server disconnect' && !exhausted) {
        serverDisconnects += 1;
        if (serverDisconnects >= MAX_SERVER_DISCONNECT_RETRIES) {
          exhausted = true;
          disconnectRealtimeClient();
          return;
        }
        client.connect();
      }
    });

    client.on('connect_error', (err: Error) => {
      if (sharedSocket !== client || attempt !== generation) return;
      notifyConnection(false);
      if (err?.message?.includes('AUTHENTICATION_ERROR')) {
        exhausted = true;
        disconnectRealtimeClient();
      }
    });

    client.connect();
  } catch {
    disconnectRealtimeClient();
  }
}

export function subscribeRealtimeEvent(
  event: RealtimeEventName,
  callback: EventCallback
): () => void {
  let set = eventListeners.get(event);
  if (!set) {
    set = new Set<EventCallback>();
    eventListeners.set(event, set);
  }
  set.add(callback);
  return () => {
    set?.delete(callback);
    if (set && set.size === 0) {
      eventListeners.delete(event);
    }
  };
}

export function subscribeRealtimeConnection(listener: ConnectionListener): () => void {
  connectionListeners.add(listener);
  listener(isConnected);
  return () => {
    connectionListeners.delete(listener);
  };
}

export function getRealtimeConnected(): boolean {
  return isConnected;
}
