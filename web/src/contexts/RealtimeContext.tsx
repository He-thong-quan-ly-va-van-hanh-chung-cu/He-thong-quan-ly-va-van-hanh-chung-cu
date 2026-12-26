// =========================================================================
// REALTIME CONTEXT (1 SOCKET.IO CONNECTION / TAB)
// - Đồng bộ permissions:updated -> gọi refreshProfile() ở AuthContext
// - Xử lý auth:revoked theo sessionId (chỉ đăng xuất phiên bị thu hồi)
// - Theo dõi cảnh báo khẩn cấp SOS / FIRE_ALARM realtime (kèm banner & âm thanh tùy chọn)
// =========================================================================

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axiosClient from '../api/axiosClient';
import { API_ENDPOINTS } from '../api/endpoints';
import { saveAuthRedirectNotice } from '../utils/auth';
import {
  disconnectRealtimeClient,
  ensureRealtimeConnection,
  subscribeRealtimeConnection,
  subscribeRealtimeEvent,
} from '../utils/realtimeClient';
import { useAuth } from './AuthContext';

export interface LiveEmergencyAlert {
  id: number;
  type: 'SOS' | 'FIRE_ALARM';
  status: 'ACTIVE' | 'ACKNOWLEDGED' | 'RESPONDING' | 'RESOLVED' | 'FALSE_ALARM';
  roomId: number | null;
  roomNumber: string | null;
  floor: number | null;
  locationNote: string | null;
  message: string | null;
  triggeredById: number;
  triggeredByName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RealtimeContextValue {
  connected: boolean;
  reconnectEpoch: number;
  activeEmergencies: LiveEmergencyAlert[];
  soundEnabled: boolean;
  setSoundEnabled: (enabled: boolean) => void;
  refreshActiveEmergencies: () => Promise<void>;
}

const SOUND_PREF_KEY = 'emergency_sound_enabled_v1';

const RealtimeContext = createContext<RealtimeContextValue>({
  connected: false,
  reconnectEpoch: 0,
  activeEmergencies: [],
  soundEnabled: false,
  setSoundEnabled: () => {},
  refreshActiveEmergencies: async () => {},
});

function playEmergencyTone(): void {
  try {
    const AudioCtx =
      typeof window !== 'undefined'
        ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    setTimeout(() => {
      try {
        osc.stop();
        void ctx.close();
      } catch {
        // Ignore cleanup error
      }
    }, 350);
  } catch {
    // Browser autoplay policies may block audio; visual banner remains primary
  }
}

export const RealtimeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    activeToken,
    activeUser,
    activeRole,
    isAuthenticated,
    hasPermission,
    refreshProfile,
    clearActiveSession,
  } = useAuth();
  const navigate = useNavigate();

  const [connected, setConnected] = useState(false);
  const [reconnectEpoch, setReconnectEpoch] = useState(0);
  const [activeEmergencies, setActiveEmergencies] = useState<LiveEmergencyAlert[]>([]);
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() => {
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem(SOUND_PREF_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const setSoundEnabled = useCallback((enabled: boolean) => {
    setSoundEnabledState(enabled);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SOUND_PREF_KEY, enabled ? 'true' : 'false');
      }
    } catch {
      // Ignore storage failure
    }
  }, []);

  const canMonitorEmergencies =
    isAuthenticated &&
    activeRole !== 'RESIDENT' &&
    hasPermission('emergency.view');

  const isTechFireOnly =
    activeRole === 'STAFF' &&
    activeUser?.department === 'TECHNICAL' &&
    !hasPermission('emergency.acknowledge');

  const refreshActiveEmergencies = useCallback(async () => {
    if (!canMonitorEmergencies) {
      setActiveEmergencies([]);
      return;
    }
    try {
      const res = (await axiosClient.get(
        `${API_ENDPOINTS.EMERGENCY.LIST}?activeOnly=true&limit=20`
      )) as unknown as { success?: boolean; data?: any[] };
      if (res?.success && Array.isArray(res.data)) {
        const mapped: LiveEmergencyAlert[] = res.data.map((a) => ({
          id: a.id,
          type: a.type,
          status: a.status,
          roomId: a.roomId ?? null,
          roomNumber: a.room?.roomNumber ?? a.roomNumber ?? null,
          floor: a.room?.floor ?? a.floor ?? null,
          locationNote: a.locationNote ?? null,
          message: a.message ?? null,
          triggeredById: a.triggeredById,
          triggeredByName: a.triggeredBy?.fullName ?? a.triggeredByName ?? 'Cư dân',
          createdAt: a.createdAt,
          updatedAt: a.updatedAt,
        }));
        setActiveEmergencies(mapped);
      }
    } catch {
      // Keep current state safely
    }
  }, [canMonitorEmergencies]);

  useEffect(() => {
    const unsubConn = subscribeRealtimeConnection(setConnected);
    const unsubReconnect = subscribeRealtimeEvent('connect', () => {
      setReconnectEpoch((prev) => prev + 1);
    });
    return () => {
      unsubConn();
      unsubReconnect();
    };
  }, []);

  useEffect(() => {
    const sync = () => {
      if (isAuthenticated && activeToken && activeUser?.id) {
        ensureRealtimeConnection(activeToken, activeUser.id);
      } else {
        disconnectRealtimeClient();
      }
    };

    sync();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', sync);
      return () => {
        document.removeEventListener('visibilitychange', sync);
      };
    }
    return undefined;
  }, [activeToken, activeUser?.id, isAuthenticated]);

  useEffect(() => {
    if (!canMonitorEmergencies) {
      setActiveEmergencies([]);
      return;
    }
    void refreshActiveEmergencies();
  }, [canMonitorEmergencies, activeUser?.id, activeUser?.department, refreshActiveEmergencies]);

  useEffect(() => {
    const unsubPerm = subscribeRealtimeEvent('permissions:updated', (payload: any) => {
      if (!activeUser?.id) return;
      if (payload?.userId && Number(payload.userId) !== activeUser.id) return;
      void refreshProfile();
    });

    const unsubRevoked = subscribeRealtimeEvent('auth:revoked', (payload: any) => {
      const revokedSid = typeof payload?.sessionId === 'string' ? payload.sessionId : '';
      const currentSid = activeUser?.sessionId || '';
      if (revokedSid && currentSid && revokedSid !== currentSid) {
        return;
      }
      saveAuthRedirectNotice('Phiên đăng nhập đã bị thu hồi hoặc hết hạn. Vui lòng đăng nhập lại.');
      clearActiveSession();
      navigate('/login', { replace: true });
    });

    const unsubEmrNew = subscribeRealtimeEvent('emergency:alert', (payload: LiveEmergencyAlert) => {
      if (!canMonitorEmergencies || !payload?.id) return;
      if (isTechFireOnly && payload.type !== 'FIRE_ALARM') return;
      setActiveEmergencies((prev) => {
        const filtered = prev.filter((a) => a.id !== payload.id);
        return [payload, ...filtered].slice(0, 20);
      });
      if (soundEnabledRef.current) {
        playEmergencyTone();
      }
    });

    const unsubEmrUpd = subscribeRealtimeEvent('emergency:updated', (payload: LiveEmergencyAlert) => {
      if (!canMonitorEmergencies || !payload?.id) return;
      if (isTechFireOnly && payload.type !== 'FIRE_ALARM') return;
      setActiveEmergencies((prev) => {
        if (payload.status === 'RESOLVED' || payload.status === 'FALSE_ALARM') {
          return prev.filter((a) => a.id !== payload.id);
        }
        const exists = prev.some((a) => a.id === payload.id);
        if (!exists) return [payload, ...prev].slice(0, 20);
        return prev.map((a) => (a.id === payload.id ? payload : a));
      });
    });

    return () => {
      unsubPerm();
      unsubRevoked();
      unsubEmrNew();
      unsubEmrUpd();
    };
  }, [
    activeUser?.id,
    activeUser?.sessionId,
    canMonitorEmergencies,
    clearActiveSession,
    isTechFireOnly,
    navigate,
    refreshProfile,
  ]);

  const value = useMemo<RealtimeContextValue>(
    () => ({
      connected,
      reconnectEpoch,
      activeEmergencies,
      soundEnabled,
      setSoundEnabled,
      refreshActiveEmergencies,
    }),
    [activeEmergencies, connected, reconnectEpoch, refreshActiveEmergencies, setSoundEnabled, soundEnabled]
  );

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
};

export function useRealtime(): RealtimeContextValue {
  return useContext(RealtimeContext);
}
