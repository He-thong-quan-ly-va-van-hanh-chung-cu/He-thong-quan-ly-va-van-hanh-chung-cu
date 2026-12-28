// =========================================================================
// PWA SAFE REGISTRATION & ONLINE/OFFLINE CONNECTIVITY HOOKS (PROMPT 9/10)
//   - Chỉ đăng ký Service Worker trên HTTPS hoặc localhost (an toàn installability)
//   - Không bao giờ giả lập thành công hay lưu dữ liệu nghiệp vụ khi ngoại tuyến
// =========================================================================

import { useEffect, useState } from 'react';

export const APP_RECONNECTED_EVENT = 'apt:app-reconnected';

export function isOfflineNow(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function registerSafeServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  const isSecureContextOrLocal =
    window.location.protocol === 'https:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';
  if (!isSecureContextOrLocal) return;

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .catch(() => {
        // Silent fail-safe: app works normally without SW
      });
  });
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  );

  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      try {
        window.dispatchEvent(new CustomEvent(APP_RECONNECTED_EVENT));
      } catch {
        // Ignore in limited test env
      }
    };
    const handleOffline = () => setOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return online;
}
