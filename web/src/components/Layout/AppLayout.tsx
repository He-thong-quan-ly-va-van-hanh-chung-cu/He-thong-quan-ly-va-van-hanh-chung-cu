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
    <div className={`flex min-h-screen ${actorTheme.layoutBgClass} font-sans text-slate-900 selection:bg-indigo-500 selection:text-white`}>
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
        <main className={`flex-1 p-4 md:p-6 lg:p-8 overflow-y-auto overflow-x-hidden ${activeRole === 'RESIDENT' ? 'pb-24 lg:pb-8' : ''}`}>
          <Suspense fallback={<RouteLoadingFallback />}>
            {/* Key theo user/role/epoch giúp remount sạch mọi trang, polling, timer và Socket khi chuyển phiên */}
            <Outlet key={outletSessionKey} />
          </Suspense>
        </main>
      </div>

      {/* Thanh điều hướng dưới cùng cho Cư dân trên thiết bị di động (mobile-first, touch target >= 44px) */}
      {activeRole === 'RESIDENT' && (
        <nav
          aria-label="Điều hướng nhanh cổng cư dân"
          className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-slate-200 grid grid-cols-5 shadow-lg"
        >
          {[
            { to: '/resident/notifications', label: 'Bảng tin', short: 'Tin' },
            { to: '/resident/tickets', label: 'Sự cố', short: 'Sự cố' },
            { to: '/resident/emergency', label: 'Khẩn cấp', short: 'SOS' },
            { to: '/resident/invoices', label: 'Hóa đơn', short: 'HĐ' },
            { to: '/resident/apartment', label: 'Căn hộ', short: 'Nhà' },
          ].map((item) => {
            const active = location.pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                className={`min-h-[52px] flex flex-col items-center justify-center px-1 text-[11px] font-semibold transition ${
                  item.to === '/resident/emergency'
                    ? active
                      ? 'text-rose-700 bg-rose-50'
                      : 'text-rose-600'
                    : active
                      ? 'text-blue-700 bg-blue-50'
                      : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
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
