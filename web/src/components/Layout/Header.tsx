import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { getRoleDisplayName } from '../../constants/menu';
import { getActorTheme } from '../../constants/theme';
import { getRootRedirectPath, WEB_PORTAL_ROLES, type AppRole } from '../../utils/auth';
import { NotificationBell } from './NotificationBell';

export interface HeaderProps {
  onToggleMobile?: () => void;
  onOpenSettings?: () => void;
  variant?: 'app' | 'login';
  selectedLoginSlot?: AppRole;
  onSelectLoginSlot?: (role: AppRole) => void;
}

const ACTOR_META: Record<
  AppRole,
  {
    name: string;
    shortDesc: string;
    activeClass: string;
    dotColor: string;
  }
> = {
  ADMIN: {
    name: 'Quản trị',
    shortDesc: 'Quản trị hệ thống',
    activeClass: 'bg-blue-700 text-white border-blue-700 shadow-sm',
    dotColor: 'bg-blue-200',
  },
  STAFF: {
    name: 'Ban quản lý',
    shortDesc: 'Nhân viên Ban quản lý',
    activeClass: 'bg-teal-600 text-white border-teal-600 shadow-sm',
    dotColor: 'bg-teal-200',
  },
  RESIDENT: {
    name: 'Cư dân',
    shortDesc: 'Cư dân căn hộ',
    activeClass: 'bg-sky-600 text-white border-sky-600 shadow-sm',
    dotColor: 'bg-sky-200',
  },
  BQT: {
    name: 'Ban quản trị',
    shortDesc: 'Ban quản trị giám sát',
    activeClass: 'bg-violet-600 text-white border-violet-600 shadow-sm',
    dotColor: 'bg-violet-200',
  },
};

const DEMO_SWITCHER_ORDER: AppRole[] = ['ADMIN', 'STAFF', 'RESIDENT', 'BQT'];

function renderActorIcon(role: AppRole) {
  switch (role) {
    case 'ADMIN':
      return (
        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
          />
        </svg>
      );
    case 'STAFF':
      return (
        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"
          />
        </svg>
      );
    case 'BQT':
      return (
        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
          />
        </svg>
      );
    case 'RESIDENT':
      return (
        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6"
          />
        </svg>
      );
  }
}

export const Header: React.FC<HeaderProps> = ({
  onToggleMobile,
  onOpenSettings,
  variant = 'app',
  selectedLoginSlot,
  onSelectLoginSlot,
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [loggingOut, setLoggingOut] = useState(false);
  const [demoNotice, setDemoNotice] = useState('');

  const {
    isTestMode,
    activeUser,
    activeRole,
    activeActor,
    actorSlots,
    loggedInCount,
    switchActor,
    logoutAllSlots,
    getActorDestinationPath,
  } = useAuth();

  const handleLogoutAll = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await logoutAllSlots();
    } finally {
      setLoggingOut(false);
      navigate('/login', { replace: true });
    }
  };

  const handleOpenSettings = () => {
    if (activeRole === 'RESIDENT' && onOpenSettings) {
      onOpenSettings();
      return;
    }
    navigate('/account');
  };

  const handleSelectActor = (targetRole: AppRole) => {
    if (!isTestMode) {
      return;
    }
    setDemoNotice('');
    const targetSlot = actorSlots.find((s) => s.role === targetRole);
    if (!targetSlot?.isLoggedIn) {
      setDemoNotice(
        `Chưa có tài khoản DEMO hoạt động cho vai trò ${ACTOR_META[targetRole].name} (${targetRole}) trong cơ sở dữ liệu.`
      );
      if (variant === 'login') {
        onSelectLoginSlot?.(targetRole);
      }
      return;
    }

    const res = switchActor(targetRole);
    if (!res.switched) return;

    if (res.hasSession) {
      const targetDest =
        activeRole === targetRole && location.pathname !== '/unauthorized'
          ? getRootRedirectPath(
              targetRole,
              targetSlot.user?.department ?? null,
              targetSlot.user?.permissions
            )
          : getActorDestinationPath(targetRole);
      navigate(targetDest, { replace: false });
      return;
    }

    onSelectLoginSlot?.(targetRole);
    if (location.pathname !== '/login') {
      navigate('/login', { state: { targetSlot: targetRole } });
    }
  };

  const displayRole = activeUser?.role || activeActor || 'GUEST';
  const effectiveHighlightedRole =
    variant === 'login' && isTestMode ? selectedLoginSlot ?? activeActor : activeRole ?? activeActor;
  const mobileNavRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isTestMode || !effectiveHighlightedRole || !mobileNavRef.current) return;
    const activeBtn = mobileNavRef.current.querySelector<HTMLButtonElement>(
      `button[data-actor-role="${effectiveHighlightedRole}"]`
    );
    activeBtn?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [isTestMode, effectiveHighlightedRole]);

  useEffect(() => {
    setDemoNotice('');
  }, [activeRole, isTestMode]);

  const headerTheme = getActorTheme(effectiveHighlightedRole ?? displayRole, activeUser?.department ?? null);
  const topLeftActorRole: AppRole | null =
    activeRole && WEB_PORTAL_ROLES.includes(activeRole) ? activeRole : null;

  const topLeftIconBg: Record<AppRole, string> = {
    ADMIN: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-700/15',
    STAFF:
      activeUser?.department === 'TECHNICAL'
        ? 'bg-emerald-50 text-emerald-600 ring-1 ring-inset ring-emerald-600/15'
        : 'bg-teal-50 text-teal-700 ring-1 ring-inset ring-teal-600/15',
    BQT: 'bg-violet-50 text-violet-700 ring-1 ring-inset ring-violet-600/20',
    RESIDENT: 'bg-sky-50 text-sky-600 ring-1 ring-inset ring-sky-600/15',
  };

  const renderActorNavContent = (navRef?: React.RefObject<HTMLElement>) => (
    <nav
      ref={navRef}
      aria-label="Chuyển đổi 4 vai trò DEMO"
      className="flex items-center gap-1.5 overflow-x-auto max-w-full py-0.5"
    >
      {DEMO_SWITCHER_ORDER.map((role) => {
        const slot = actorSlots.find((s) => s.role === role);
        const meta = ACTOR_META[role];
        const isCurrent = effectiveHighlightedRole === role;
        const isLoggedIn = Boolean(slot?.isLoggedIn);
        const isLocked = Boolean(slot?.isLocked);
        const isUnavailableInDemo = isTestMode && variant === 'app' && !isLoggedIn;

        const buttonTitle = isTestMode
          ? isLoggedIn
            ? `${meta.name} (${role}) — Đang sẵn sàng: ${slot?.user?.username || 'Hợp lệ'}`
            : `${meta.name} (${role}) — Chưa có tài khoản DEMO hoạt động trong DB`
          : isLocked
          ? `${meta.name}: Khóa theo phân quyền của tài khoản ${getRoleDisplayName(activeRole)}`
          : `${meta.name} (${meta.shortDesc}) — Đang hoạt động`;

        return (
          <button
            key={role}
            type="button"
            disabled={isLocked}
            onClick={() => handleSelectActor(role)}
            title={buttonTitle}
            aria-current={isCurrent ? 'page' : undefined}
            aria-disabled={isLocked || isUnavailableInDemo}
            data-actor-role={role}
            data-actor-active={isCurrent ? 'true' : 'false'}
            data-actor-available={isLoggedIn ? 'true' : 'false'}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 min-h-[40px] sm:min-h-[34px] rounded-lg border text-xs font-semibold tracking-tight transition-all shrink-0 whitespace-nowrap select-none ${
              isLocked
                ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-60'
                : isCurrent
                ? meta.activeClass
                : isLoggedIn
                ? 'bg-white text-slate-700 border-amber-200/90 hover:bg-amber-100/60 hover:text-slate-900'
                : 'bg-amber-50/60 text-slate-500 border-dashed border-amber-300/80 hover:bg-amber-100/60'
            }`}
          >
            {renderActorIcon(role)}
            <span>{meta.name}</span>
            {isTestMode && (
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  isLoggedIn
                    ? isCurrent
                      ? 'bg-white'
                      : 'bg-emerald-500'
                    : 'bg-slate-300'
                }`}
                aria-hidden="true"
              />
            )}
          </button>
        );
      })}
    </nav>
  );

  return (
    <header className="bg-white/95 backdrop-blur border-b border-slate-200/85 shrink-0 sticky top-0 z-30">
      {/* Đường nhấn mảnh nhận diện actor */}
      <div className={`h-[2px] w-full ${headerTheme.topBarClass}`} aria-hidden="true" />

      {/* Thanh chỉ báo DEMO MODE + bộ chuyển 4 actor + nút Thoát DEMO (CHỈ hiện ở Demo Mode) */}
      {isTestMode && (
        <div
          role="region"
          aria-label="Thanh điều khiển chế độ DEMO"
          data-testid="demo-mode-banner"
          className="bg-amber-50 border-b border-amber-200/90 px-3 sm:px-4 md:px-6 py-2"
        >
          <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-500 text-white text-[10px] font-bold uppercase tracking-wider shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" aria-hidden="true" />
                DEMO MODE
              </span>
              <span className="hidden md:inline text-xs font-medium text-amber-900 truncate">
                Môi trường thử nghiệm cục bộ ({loggedInCount}/4 vai trò)
              </span>
            </div>

            <div className="hidden xl:flex items-center justify-center shrink-0">
              {renderActorNavContent()}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogoutAll}
                data-testid="exit-demo-button"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[40px] sm:min-h-[34px] rounded-lg bg-white hover:bg-amber-100/80 text-amber-900 border border-amber-300 text-xs font-semibold transition disabled:opacity-60"
              >
                <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"
                  />
                </svg>
                <span>{loggingOut ? 'Đang thoát...' : 'Thoát DEMO'}</span>
              </button>
            </div>
          </div>

          {/* Bộ chuyển 4 vai trò cho tablet/mobile (< xl) */}
          <div className="xl:hidden mt-2 pt-2 border-t border-amber-200/70">
            {renderActorNavContent(mobileNavRef)}
          </div>

          {demoNotice && (
            <div
              role="status"
              data-testid="demo-actor-notice"
              className="mt-2 max-w-[1440px] mx-auto px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-medium flex items-center justify-between gap-2"
            >
              <span>{demoNotice}</span>
              <button
                type="button"
                onClick={() => setDemoNotice('')}
                className="text-amber-700 hover:text-amber-950 font-bold text-xs px-1"
                aria-label="Đóng thông báo"
              >
                Đóng
              </button>
            </div>
          )}
        </div>
      )}

      {/* Thanh topbar chính */}
      <div className="px-3 sm:px-4 md:px-6 h-14 sm:h-16 flex items-center justify-between gap-3 max-w-[1440px] mx-auto">
        <div className="flex items-center gap-2.5 min-w-0">
          {variant === 'app' && onToggleMobile && (
            <button
              type="button"
              onClick={onToggleMobile}
              className="lg:hidden p-2 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 transition min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0"
              aria-label="Mở danh mục điều hướng"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
          )}
          {variant === 'app' && topLeftActorRole && (
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${topLeftIconBg[topLeftActorRole]}`}
              title={`Vai trò đang đăng nhập: ${ACTOR_META[topLeftActorRole].name}`}
              aria-label={`Biểu tượng ${ACTOR_META[topLeftActorRole].name}`}
              data-actor-icon={topLeftActorRole}
            >
              {renderActorIcon(topLeftActorRole)}
            </div>
          )}
          <div className="min-w-0">
            <h1 className="text-xs sm:text-sm md:text-[15px] font-bold text-slate-900 tracking-tight truncate">
              <span className="sm:hidden">CHUNG CƯ</span>
              <span className="hidden sm:inline">CỔNG THÔNG TIN CHUNG CƯ</span>
            </h1>
            <p className="hidden sm:block text-[11px] text-slate-500 truncate">
              {displayRole === 'RESIDENT'
                ? 'Cổng thông tin & tiện ích dành cho Cư dân'
                : displayRole === 'STAFF' && activeUser?.department === 'TECHNICAL'
                ? 'Không gian tiếp nhận & xử lý bảo trì kỹ thuật'
                : displayRole === 'ADMIN'
                ? 'Cổng quản trị nhân sự, phân quyền & cấu hình hệ thống'
                : displayRole === 'BQT'
                ? 'Cổng giám sát Ban quản trị'
                : displayRole === 'STAFF'
                ? `Trung tâm điều hành · ${getRoleDisplayName('STAFF', activeUser?.department)}`
                : 'Đăng nhập để làm việc'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {variant === 'app' && activeUser && (
            <>
              <NotificationBell />
              <button
                type="button"
                onClick={handleOpenSettings}
                title="Cài đặt"
                aria-label="Cài đặt"
                className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] sm:w-10 sm:h-10 rounded-xl bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 hover:text-slate-900 transition shadow-[0_1px_2px_rgba(15,23,42,0.04)] shrink-0"
              >
                <svg
                  className="w-[18px] h-[18px]"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  aria-hidden="true"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                  />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Cảnh báo khi tài khoản STAFF chưa được phân phòng ban (UNASSIGNED) */}
      {variant === 'app' && activeUser?.role === 'STAFF' && activeUser?.department === 'UNASSIGNED' && (
        <div
          role="alert"
          data-testid="unassigned-staff-banner"
          className="px-4 py-2 bg-amber-50 border-t border-amber-200 text-amber-900 text-xs font-medium"
        >
          Tài khoản của bạn chưa được phân phòng ban (UNASSIGNED). Vui lòng liên hệ Quản trị viên để được gán bộ phận và cấp quyền làm việc.
        </div>
      )}
    </header>
  );
};
