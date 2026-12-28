import React, { Suspense, useEffect, useState } from 'react';
import { Outlet, Navigate, Link, useLocation } from 'react-router-dom';
import { Header } from './Header';
import { Sidebar } from './Sidebar';
import { OfflineBanner } from './OfflineBanner';
import { useAuth } from '../../contexts/AuthContext';
import { useRealtime } from '../../contexts/RealtimeContext';
import { getActorTheme } from '../../constants/theme';
import { getMenuItemsForUser } from '../../constants/menu';
import { ResidentSettingsModal } from '../../pages/resident-portal/ResidentSettingsModal';

interface BottomNavItem {
  to: string;
  label: string;
  short: string;
  danger?: boolean;
  icon: React.ReactNode;
}

const ICONS = {
  home: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />,
  invoice: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" d="M9 14l6-6m-5.5.5h.01m4.99 5h.01M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16l3.5-2 3.5 2 3.5-2 3.5 2z" />,
  sos: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />,
  wrench: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z" />,
  users: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />,
  chart: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />,
  settings: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />,
  bell: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />,
  checklist: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />,
  shield: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />,
  building: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />,
};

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
  const allowedMenuItems = getMenuItemsForUser(activeUser);
  const allowedPaths = new Set(allowedMenuItems.map((m) => m.path));

  const activeNavClass =
    activeRole === 'BQT'
      ? 'text-violet-700 bg-violet-50/80'
      : activeRole === 'STAFF'
        ? 'text-teal-700 bg-teal-50/80'
        : activeRole === 'RESIDENT'
          ? 'text-sky-700 bg-sky-50/80'
          : 'text-blue-700 bg-blue-50/80';

  const mobileNavItems: BottomNavItem[] = (() => {
    if (activeRole === 'RESIDENT') {
      return [
        { to: '/resident/dashboard', label: 'Tổng quan', short: 'Trang chủ', icon: ICONS.home },
        { to: '/resident/invoices', label: 'Hóa đơn', short: 'Hóa đơn', icon: ICONS.invoice },
        { to: '/resident/emergency', label: 'Khẩn cấp', short: 'SOS', danger: true, icon: ICONS.sos },
        { to: '/resident/tickets', label: 'Sự cố', short: 'Sự cố', icon: ICONS.wrench },
        { to: '/resident/apartment', label: 'Căn hộ', short: 'Căn hộ', icon: ICONS.building },
      ];
    }
    if (activeRole === 'ADMIN') {
      return [
        { to: '/dashboard', label: 'Tổng quan', short: 'Tổng quan', icon: ICONS.home },
        { to: '/admin/staff', label: 'Nhân sự', short: 'Nhân sự', icon: ICONS.users },
        { to: '/reports', label: 'Báo cáo', short: 'Báo cáo', icon: ICONS.chart },
        { to: '/admin/settings', label: 'Cấu hình', short: 'Cấu hình', icon: ICONS.settings },
      ].filter((item) => allowedPaths.has(item.to) || item.to === '/dashboard');
    }
    if (activeRole === 'BQT') {
      return [
        { to: '/dashboard', label: 'Giám sát BQT', short: 'Giám sát', icon: ICONS.shield },
        { to: '/finance/budgets', label: 'Ngân sách', short: 'Ngân sách', icon: ICONS.invoice },
        { to: '/reports', label: 'Báo cáo', short: 'Báo cáo', icon: ICONS.chart },
        { to: '/notifications', label: 'Thông báo', short: 'Thông báo', icon: ICONS.bell },
      ].filter((item) => allowedPaths.has(item.to) || item.to === '/dashboard' || item.to === '/notifications');
    }
    if (activeRole === 'STAFF') {
      const dept = activeUser?.department;
      const candidates: BottomNavItem[] =
        dept === 'RECEPTION'
          ? [
              { to: '/dashboard', label: 'Tổng quan', short: 'Tổng quan', icon: ICONS.home },
              { to: '/security/visitors', label: 'Khách', short: 'Khách', icon: ICONS.users },
              { to: '/residents', label: 'Cư dân', short: 'Cư dân', icon: ICONS.building },
              { to: '/tickets', label: 'Sự cố', short: 'Sự cố', icon: ICONS.wrench },
            ]
          : dept === 'TECHNICAL'
            ? [
                { to: '/technician/tasks', label: 'Công việc', short: 'Công việc', icon: ICONS.wrench },
                { to: '/maintenance', label: 'Bảo trì', short: 'Bảo trì', icon: ICONS.checklist },
                { to: '/assets', label: 'Tài sản', short: 'Tài sản', icon: ICONS.building },
                { to: '/meters', label: 'Đồng hồ', short: 'Đồng hồ', icon: ICONS.chart },
              ]
            : dept === 'SECURITY'
              ? [
                  { to: '/emergency', label: 'Khẩn cấp', short: 'Khẩn cấp', danger: true, icon: ICONS.sos },
                  { to: '/security/visitors', label: 'Khách', short: 'Khách', icon: ICONS.users },
                  { to: '/security/patrols', label: 'Tuần tra', short: 'Tuần tra', icon: ICONS.shield },
                  { to: '/operations/shifts', label: 'Ca trực', short: 'Ca trực', icon: ICONS.checklist },
                ]
              : dept === 'ACCOUNTING'
                ? [
                    { to: '/billing', label: 'Hóa đơn', short: 'Hóa đơn', icon: ICONS.invoice },
                    { to: '/finance/overview', label: 'Tài chính', short: 'Tài chính', icon: ICONS.chart },
                    { to: '/finance/expenses', label: 'Chi phí', short: 'Chi phí', icon: ICONS.checklist },
                    { to: '/reports', label: 'Báo cáo', short: 'Báo cáo', icon: ICONS.bell },
                  ]
                : dept === 'OPERATIONS'
                  ? [
                      { to: '/dashboard', label: 'Tổng quan', short: 'Tổng quan', icon: ICONS.home },
                      { to: '/operations/shifts', label: 'Ca trực', short: 'Ca trực', icon: ICONS.checklist },
                      { to: '/operations/checklists', label: 'Checklist', short: 'Checklist', icon: ICONS.shield },
                      { to: '/tickets', label: 'Sự cố', short: 'Sự cố', icon: ICONS.wrench },
                    ]
                  : [];

      const permitted = candidates.filter((item) => allowedPaths.has(item.to));
      if (permitted.length > 0) return permitted.slice(0, 4);

      return allowedMenuItems.slice(0, 4).map((m) => ({
        to: m.path,
        label: m.title,
        short: m.title.length > 12 ? `${m.title.slice(0, 11)}…` : m.title,
        icon: ICONS.home,
      }));
    }
    return [];
  })();

  const bottomGridColsClass =
    mobileNavItems.length === 5
      ? 'grid-cols-5'
      : mobileNavItems.length === 3
        ? 'grid-cols-3'
        : mobileNavItems.length === 2
          ? 'grid-cols-2'
          : mobileNavItems.length === 1
            ? 'grid-cols-1'
            : 'grid-cols-4';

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
          className={`flex-1 p-4 md:p-6 lg:p-8 overflow-y-auto overflow-x-hidden focus:outline-none ${mobileNavItems.length > 0 ? 'pb-24 lg:pb-8' : ''}`}
        >
          <div className="max-w-[1440px] mx-auto w-full">
            <Suspense fallback={<RouteLoadingFallback />}>
              {/* Key theo user/role/epoch giúp remount sạch mọi trang, polling, timer và Socket khi chuyển phiên */}
              <Outlet key={outletSessionKey} />
            </Suspense>
          </div>
        </main>
      </div>

      {/* Thanh điều hướng dưới cùng dạng mobile-web cho cả 4 actor (touch target >= 56px, lọc theo RBAC) */}
      {mobileNavItems.length > 0 && (
        <nav
          aria-label={`Điều hướng nhanh di động (${actorTheme.portalTitle})`}
          className={`lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-slate-200 grid ${bottomGridColsClass} pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(15,23,42,0.06)]`}
        >
          {mobileNavItems.map((item) => {
            const active =
              item.to === '/dashboard'
                ? location.pathname === '/dashboard'
                : location.pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                className={`min-h-[56px] flex flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-semibold transition ${
                  item.danger
                    ? active
                      ? 'text-rose-700 bg-rose-50'
                      : 'text-rose-600 hover:bg-rose-50/60'
                    : active
                      ? activeNavClass
                      : 'text-slate-500 hover:bg-slate-50'
                }`}
              >
                <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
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
