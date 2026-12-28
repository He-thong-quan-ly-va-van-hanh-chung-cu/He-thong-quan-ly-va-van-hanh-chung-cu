import React, { useEffect, useMemo, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { AppRole, getMenuItemsForUser, getRoleDisplayName, type MenuItem } from '../../constants/menu';
import { FEATURE_ACCENT_STYLES, getActorTheme, type FeatureAccent } from '../../constants/theme';
import { useAuth } from '../../contexts/AuthContext';

export interface SidebarProps {
  isMobileOpen?: boolean;
  onCloseMobile?: () => void;
}

const ROLE_DOT_CLASS: Record<AppRole, string> = {
  ADMIN: 'bg-blue-400',
  STAFF: 'bg-teal-400',
  BQT: 'bg-violet-400',
  RESIDENT: 'bg-sky-400',
};

export const Sidebar: React.FC<SidebarProps> = ({
  isMobileOpen = false,
  onCloseMobile,
}) => {
  const { activeUser, activeRole, isTestMode, logoutActiveSlot, logoutAllSlots } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [loggingOut, setLoggingOut] = useState(false);

  const userRole = (activeRole || '') as AppRole;
  const userDept = activeUser?.department ?? null;
  const isDashboardSubRoute =
    userRole === 'STAFF' &&
    (location.pathname.startsWith('/tickets/dispatch') || location.pathname.startsWith('/feedback'));

  const accessibleMenu = useMemo(() => getMenuItemsForUser(activeUser), [activeUser]);

  const groupedMenu = useMemo(() => {
    const groups: { name: string; items: MenuItem[] }[] = [];
    for (const item of accessibleMenu) {
      let existing = groups.find((g) => g.name === item.group);
      if (!existing) {
        existing = { name: item.group, items: [] };
        groups.push(existing);
      }
      existing.items.push(item);
    }
    return groups;
  }, [accessibleMenu]);

  const actorTheme = getActorTheme(userRole, userDept);

  useEffect(() => {
    if (!isMobileOpen || !onCloseMobile) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseMobile();
      }
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [isMobileOpen, onCloseMobile]);
  const roleLabel = getRoleDisplayName(userRole, userDept);
  const displayName = activeUser?.fullName || activeUser?.username || 'Chưa đăng nhập';
  const dotClass =
    userRole === 'STAFF' && userDept === 'TECHNICAL'
      ? 'bg-emerald-400'
      : ROLE_DOT_CLASS[userRole] || 'bg-slate-400';

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      if (isTestMode) {
        await logoutAllSlots();
      } else {
        await logoutActiveSlot();
      }
    } finally {
      setLoggingOut(false);
      onCloseMobile?.();
      navigate('/login', { replace: true });
    }
  };

  return (
    <>
      {isMobileOpen && (
        <div
          className="fixed inset-0 bg-slate-950/60 backdrop-blur-[2px] z-40 lg:hidden transition-opacity duration-300"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-72 lg:static lg:w-[256px] bg-slate-950 text-slate-100 min-h-screen flex flex-col shrink-0 transition-transform duration-300 ease-in-out border-r border-slate-800/80 shadow-2xl lg:shadow-none ${
          isMobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className={`h-[2px] w-full shrink-0 ${actorTheme.sidebarTopAccent}`} />

        <div className="flex-1 flex flex-col p-3.5 min-h-0">
          {/* Hồ sơ người dùng / không gian làm việc */}
          <div className={`flex items-center justify-between mb-4 px-3 py-3 rounded-xl border ${actorTheme.sidebarHeaderBg}`}>
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-9 h-9 rounded-lg ${actorTheme.sidebarBadgeBg} flex items-center justify-center font-bold text-white text-xs tracking-wider shadow-sm shrink-0`}
              >
                {actorTheme.shortCode}
              </div>
              <div className="min-w-0">
                <div
                  className="text-[13px] font-semibold text-white tracking-tight truncate"
                  title={displayName}
                >
                  {displayName}
                </div>
                <div className="mt-0.5">
                  <span
                    className={`inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold border ${actorTheme.rolePillClass}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${dotClass}`} aria-hidden="true" />
                    <span className="truncate max-w-[130px]">{roleLabel}</span>
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onCloseMobile}
              className="lg:hidden p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0"
              aria-label="Đóng thanh điều hướng"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <nav className="flex-1 space-y-4 overflow-y-auto pr-0.5" aria-label="Điều hướng chức năng">
            {groupedMenu.map((group) => (
              <div key={group.name} className="space-y-0.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 px-3 py-1.5">
                  {group.name}
                </div>
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const effectiveAccent: FeatureAccent =
                      userRole === 'BQT'
                        ? 'violet'
                        : item.path === '/dashboard' && userRole === 'ADMIN'
                          ? 'blue'
                          : item.path === '/dashboard' && userRole === 'STAFF'
                            ? 'teal'
                            : item.accent;
                    const accentStyle = FEATURE_ACCENT_STYLES[effectiveAccent];

                    return (
                      <NavLink
                        key={item.path}
                        to={item.path}
                        onClick={onCloseMobile}
                        className={({ isActive }) => {
                          const effectiveActive = isActive || (item.path === '/dashboard' && isDashboardSubRoute);
                          return `relative flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium transition-colors min-h-[44px] lg:min-h-[38px] select-none ${
                            effectiveActive
                              ? `${accentStyle.navActive} font-semibold`
                              : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
                          }`;
                        }}
                      >
                        {({ isActive }) => {
                          const effectiveActive = isActive || (item.path === '/dashboard' && isDashboardSubRoute);
                          return (
                            <>
                              {effectiveActive && (
                                <span
                                  className={`absolute left-0 top-2 bottom-2 w-[3px] rounded-r ${accentStyle.navDot}`}
                                  aria-hidden="true"
                                />
                              )}
                              <span className="flex items-center gap-2.5 min-w-0 pl-0.5">
                                <span
                                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                    effectiveActive ? accentStyle.navDot : 'bg-slate-700'
                                  }`}
                                  aria-hidden="true"
                                />
                                <span className="truncate">{item.title}</span>
                              </span>
                            </>
                          );
                        }}
                      </NavLink>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>

          {/* Footer: Nút Đăng xuất rõ ràng */}
          <div className="pt-3 mt-3 border-t border-slate-800/80">
            <button
              type="button"
              onClick={() => void handleLogout()}
              disabled={loggingOut}
              data-testid="sidebar-logout-button"
              className="w-full flex items-center justify-center gap-2 px-3 py-2.5 min-h-[44px] rounded-xl text-[13px] font-medium text-slate-300 bg-slate-900 hover:bg-rose-950/60 hover:text-rose-200 border border-slate-800 hover:border-rose-800/60 transition disabled:opacity-60"
            >
              <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"
                />
              </svg>
              <span>{loggingOut ? 'Đang đăng xuất...' : isTestMode ? 'Thoát DEMO / Đăng xuất' : 'Đăng xuất'}</span>
            </button>
          </div>
        </div>
      </aside>
    </>
  );
};
