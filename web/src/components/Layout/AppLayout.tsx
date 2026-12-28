import React, { Suspense, useEffect, useState } from 'react';
import { Outlet, Navigate, Link, useLocation } from 'react-router-dom';
import { Header } from './Header';
import { Sidebar } from './Sidebar';
import { OfflineBanner } from './OfflineBanner';
import { useAuth } from '../../contexts/AuthContext';
import { useRealtime } from '../../contexts/RealtimeContext';
import { getActorTheme } from '../../constants/theme';
import { ResidentSettingsModal } from '../../pages/resident-portal/ResidentSettingsModal';

export const RouteLoadingFallback: React.FC = () => (
  <div className="flex items-center justify-center min-h-[400px] text-slate-500 font-medium">
    <div className="flex items-center space-x-3 bg-white px-6 py-4 rounded-xl border border-slate-200 shadow-sm">
      <svg
        className="animate-spin h-5 w-5 text-indigo-600"
        xmlns="http://www.w3.org/2000/svg"
        fill="none"
        viewBox="0 0 24 24"
      >
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
      </svg>
      <span className="text-sm font-semibold text-slate-700">Đang tải phân hệ...</span>
    </div>
  </div>
);

export const AppLayout: React.FC = () => {
  const { isAuthenticated, activeUser, activeRole, sessionEpoch, rememberActorPath } = useAuth();
  const { activeEmergencies, soundEnabled, setSoundEnabled } = useRealtime();
  const location = useLocation();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState<boolean>(false);
  const [isResidentSettingsOpen, setIsResidentSettingsOpen] = useState<boolean>(false);

  // Ghi nhớ tuyến đường hợp lệ gần nhất của từng actor và đóng drawer khi chuyển phiên/route
  useEffect(() => {
    setIsMobileMenuOpen(false);
    if (isAuthenticated && activeRole) {
      rememberActorPath(activeRole, `${location.pathname}${location.search}`);
    }
  }, [activeRole, isAuthenticated, location.pathname, location.search, rememberActorPath]);

  useEffect(() => {
    setIsResidentSettingsOpen(false);
  }, [activeRole, activeUser?.id]);

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  const outletSessionKey = `${activeUser?.id ?? 'anon'}:${activeRole ?? 'guest'}:${sessionEpoch}`;
  const actorTheme = getActorTheme(activeRole);

  return (
    <div
      data-actor-theme={actorTheme.role.toLowerCase()}
      className={`flex min-h-screen ${actorTheme.layoutBgClass} font-sans text-slate-900 selection:bg-slate-900 selection:text-white`}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:px-4 focus:py-2.5 focus:rounded-xl focus:bg-slate-900 focus:text-white focus:text-sm focus:font-semibold focus:shadow-lg"
      >
        Chuyển đến nội dung chính
      </a>
      {/* 1. Sidebar điều hướng đa màn hình theo active role */}
      <Sidebar
        isMobileOpen={isMobileMenuOpen}
        onCloseMobile={() => setIsMobileMenuOpen(false)}
      />

      {/* 2. Khung nội dung chính */}
      <div className="flex-1 flex flex-col min-w-0">
        <Header
          variant="app"
          onToggleMobile={() => setIsMobileMenuOpen((prev) => !prev)}
          onOpenSettings={
            activeRole === 'RESIDENT' ? () => setIsResidentSettingsOpen(true) : undefined
          }
        />
        <OfflineBanner />
        {activeRole !== 'RESIDENT' && activeEmergencies.length > 0 && (
          <div
            role="alert"
            aria-live="assertive"
            data-testid="emergency-global-banner"
            className="bg-red-600 text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-md"
          >
            <div className="flex items-center gap-2 min-w-0 text-sm font-bold">
              <span className="inline-flex h-2.5 w-2.5 rounded-full bg-white animate-pulse shrink-0" aria-hidden="true" />
              <span className="truncate">
                KHẨN CẤP ({activeEmergencies.length}):{' '}
                {activeEmergencies[0].type === 'FIRE_ALARM' ? 'BÁO CHÁY' : 'SOS'}
                {activeEmergencies[0].roomNumber ? ` · Phòng ${activeEmergencies[0].roomNumber}` : ''}
                {activeEmergencies[0].locationNote ? ` · ${activeEmergencies[0].locationNote}` : ''}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSoundEnabled(!soundEnabled)}
                className="px-2.5 py-1 rounded-lg bg-red-700 hover:bg-red-800 text-xs font-semibold border border-red-400/50"
              >
                {soundEnabled ? 'Tắt âm thanh' : 'Bật âm thanh'}
              </button>
              <Link
                to="/emergency"
                className="px-3 py-1 rounded-lg bg-white text-red-700 hover:bg-red-50 text-xs font-extrabold"
              >
                Mở trung tâm xử lý
              </Link>
            </div>
          </div>
        )}
        <main
          id="main-content"
          tabIndex={-1}
          className={`flex-1 p-4 md:p-6 lg:p-8 overflow-y-auto overflow-x-hidden focus:outline-none ${activeRole === 'RESIDENT' ? 'pb-24 lg:pb-8' : ''}`}
        >
          <div className="max-w-[1440px] mx-auto w-full">
            <Suspense fallback={<RouteLoadingFallback />}>
              {/* Key theo user/role/epoch giúp remount sạch mọi trang, polling, timer và Socket khi chuyển phiên */}
              <Outlet key={outletSessionKey} />
            </Suspense>
          </div>
        </main>
      </div>

      {/* Thanh điều hướng dưới cùng cho Cư dân trên thiết bị di động (mobile-first, touch target >= 44px) */}
      {activeRole === 'RESIDENT' && (
        <nav
          aria-label="Điều hướng nhanh cổng cư dân"
          className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-slate-200 grid grid-cols-5 shadow-[0_-4px_16px_rgba(15,23,42,0.06)]"
        >
          {[
            {
              to: '/resident/notifications',
              label: 'Bảng tin',
              short: 'Tin',
              icon: (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
              ),
            },
            {
              to: '/resident/tickets',
              label: 'Sự cố',
              short: 'Sự cố',
              icon: (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z" />
              ),
            },
            {
              to: '/resident/emergency',
              label: 'Khẩn cấp',
              short: 'SOS',
              icon: (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
              ),
            },
            {
              to: '/resident/invoices',
              label: 'Hóa đơn',
              short: 'HĐ',
              icon: (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" d="M9 14l6-6m-5.5.5h.01m4.99 5h.01M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16l3.5-2 3.5 2 3.5-2 3.5 2z" />
              ),
            },
            {
              to: '/resident/apartment',
              label: 'Căn hộ',
              short: 'Nhà',
              icon: (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
              ),
            },
          ].map((item) => {
            const active = location.pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                className={`min-h-[56px] flex flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-semibold transition ${
                  item.to === '/resident/emergency'
                    ? active
                      ? 'text-rose-700 bg-rose-50'
                      : 'text-rose-600'
                    : active
                      ? 'text-blue-700 bg-blue-50/70'
                      : 'text-slate-500 hover:bg-slate-50'
                }`}
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  {item.icon}
                </svg>
                <span className="truncate max-w-full">{item.short}</span>
              </Link>
            );
          })}
        </nav>
      )}

      {/* Modal Cài đặt tài khoản cho Cư dân (mở từ biểu tượng bánh răng góc trên bên phải) */}
      {activeRole === 'RESIDENT' && (
        <ResidentSettingsModal
          isOpen={isResidentSettingsOpen}
          onClose={() => setIsResidentSettingsOpen(false)}
        />
      )}
    </div>
  );
};
