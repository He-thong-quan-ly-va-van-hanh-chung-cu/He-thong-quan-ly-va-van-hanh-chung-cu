export type FeatureAccent =
  | 'rose'
  | 'indigo'
  | 'blue'
  | 'sky'
  | 'cyan'
  | 'teal'
  | 'emerald'
  | 'amber'
  | 'orange'
  | 'violet'
  | 'slate';

export type ThemeActorRole = 'ADMIN' | 'STAFF' | 'BQT' | 'RESIDENT';

export interface ActorThemeConfig {
  role: ThemeActorRole;
  accent: FeatureAccent;
  portalTitle: string;
  portalSubtitle: string;
  shortCode: string;
  topBarClass: string;
  layoutBgClass: string;
  headerSurfaceTint: string;
  sidebarTopAccent: string;
  sidebarHeaderBg: string;
  sidebarBadgeBg: string;
  sidebarSubtitleColor: string;
  rolePillClass: string;
  loginCardTopBorder: string;
  loginSoftBannerClass: string;
  loginButtonClass: string;
  loginInputFocusClass: string;
}

export const ACTOR_THEMES: Record<ThemeActorRole, ActorThemeConfig> = {
  ADMIN: {
    role: 'ADMIN',
    accent: 'blue',
    portalTitle: 'QUẢN TRỊ HỆ THỐNG',
    portalSubtitle: 'Cổng quản trị',
    shortCode: 'QT',
    topBarClass: 'bg-blue-800',
    layoutBgClass: 'bg-slate-50',
    headerSurfaceTint: 'bg-white',
    sidebarTopAccent: 'bg-blue-600',
    sidebarHeaderBg: 'bg-slate-900/90 border-slate-800',
    sidebarBadgeBg: 'bg-blue-700 shadow-blue-950/40',
    sidebarSubtitleColor: 'text-blue-300',
    rolePillClass: 'bg-blue-500/15 text-blue-200 border-blue-400/30',
    loginCardTopBorder: 'border-t-2 border-t-blue-700',
    loginSoftBannerClass: 'bg-blue-50 border-blue-200 text-blue-900',
    loginButtonClass: 'bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400',
    loginInputFocusClass: 'focus:ring-blue-600',
  },
  STAFF: {
    role: 'STAFF',
    accent: 'teal',
    portalTitle: 'BAN QUẢN LÝ',
    portalSubtitle: 'Cổng vận hành',
    shortCode: 'QL',
    topBarClass: 'bg-teal-600',
    layoutBgClass: 'bg-slate-50',
    headerSurfaceTint: 'bg-white',
    sidebarTopAccent: 'bg-teal-500',
    sidebarHeaderBg: 'bg-slate-900/90 border-slate-800',
    sidebarBadgeBg: 'bg-teal-600 shadow-teal-950/40',
    sidebarSubtitleColor: 'text-teal-300',
    rolePillClass: 'bg-teal-500/15 text-teal-200 border-teal-400/30',
    loginCardTopBorder: 'border-t-2 border-t-teal-600',
    loginSoftBannerClass: 'bg-teal-50 border-teal-200 text-teal-900',
    loginButtonClass: 'bg-teal-600 hover:bg-teal-700 disabled:bg-teal-400',
    loginInputFocusClass: 'focus:ring-teal-500',
  },
  BQT: {
    role: 'BQT',
    accent: 'violet',
    portalTitle: 'BAN QUẢN TRỊ',
    portalSubtitle: 'Cổng giám sát',
    shortCode: 'BQ',
    topBarClass: 'bg-violet-600',
    layoutBgClass: 'bg-slate-50',
    headerSurfaceTint: 'bg-white',
    sidebarTopAccent: 'bg-violet-500',
    sidebarHeaderBg: 'bg-slate-900/90 border-slate-800',
    sidebarBadgeBg: 'bg-violet-600 shadow-violet-950/40',
    sidebarSubtitleColor: 'text-violet-300',
    rolePillClass: 'bg-violet-500/15 text-violet-200 border-violet-400/30',
    loginCardTopBorder: 'border-t-2 border-t-violet-600',
    loginSoftBannerClass: 'bg-violet-50 border-violet-200 text-violet-900',
    loginButtonClass: 'bg-violet-600 hover:bg-violet-700 disabled:bg-violet-400',
    loginInputFocusClass: 'focus:ring-violet-500',
  },
  RESIDENT: {
    role: 'RESIDENT',
    accent: 'sky',
    portalTitle: 'CỔNG CƯ DÂN',
    portalSubtitle: 'Tiện ích căn hộ',
    shortCode: 'CD',
    topBarClass: 'bg-sky-600',
    layoutBgClass: 'bg-slate-50',
    headerSurfaceTint: 'bg-white',
    sidebarTopAccent: 'bg-sky-500',
    sidebarHeaderBg: 'bg-slate-900/90 border-slate-800',
    sidebarBadgeBg: 'bg-sky-600 shadow-sky-950/40',
    sidebarSubtitleColor: 'text-sky-300',
    rolePillClass: 'bg-sky-500/15 text-sky-200 border-sky-400/30',
    loginCardTopBorder: 'border-t-2 border-t-sky-600',
    loginSoftBannerClass: 'bg-sky-50 border-sky-200 text-sky-900',
    loginButtonClass: 'bg-sky-600 hover:bg-sky-700 disabled:bg-sky-400',
    loginInputFocusClass: 'focus:ring-sky-500',
  },
};

export const DEFAULT_ACTOR_THEME: ActorThemeConfig = {
  role: 'STAFF',
  accent: 'teal',
  portalTitle: 'CỔNG CHUNG CƯ',
  portalSubtitle: 'Cổng thông tin',
  shortCode: 'CC',
  topBarClass: 'bg-teal-600',
  layoutBgClass: 'bg-slate-50',
  headerSurfaceTint: 'bg-white',
  sidebarTopAccent: 'bg-teal-500',
  sidebarHeaderBg: 'bg-slate-900/90 border-slate-800',
  sidebarBadgeBg: 'bg-teal-600',
  sidebarSubtitleColor: 'text-teal-300',
  rolePillClass: 'bg-slate-500/20 text-slate-200 border-slate-500/30',
  loginCardTopBorder: 'border-t-2 border-t-teal-600',
  loginSoftBannerClass: 'bg-slate-50 border-slate-200 text-slate-800',
  loginButtonClass: 'bg-teal-600 hover:bg-teal-700 disabled:bg-teal-400',
  loginInputFocusClass: 'focus:ring-teal-500',
};

export function getActorTheme(role?: string | null, department?: string | null): ActorThemeConfig {
  if (role === 'STAFF' && department === 'TECHNICAL') {
    return {
      ...ACTOR_THEMES.STAFF,
      accent: 'emerald',
      portalTitle: 'PHÒNG KỸ THUẬT',
      portalSubtitle: 'Cổng bảo trì',
      shortCode: 'KT',
      topBarClass: 'bg-emerald-600',
      layoutBgClass: 'bg-slate-50',
      headerSurfaceTint: 'bg-white',
      sidebarTopAccent: 'bg-emerald-500',
      sidebarHeaderBg: 'bg-slate-900/90 border-slate-800',
      sidebarBadgeBg: 'bg-emerald-600 shadow-emerald-950/40',
      sidebarSubtitleColor: 'text-emerald-300',
      rolePillClass: 'bg-emerald-500/15 text-emerald-200 border-emerald-400/30',
    };
  }
  if (role === 'ADMIN' || role === 'STAFF' || role === 'BQT' || role === 'RESIDENT') {
    return ACTOR_THEMES[role];
  }
  return DEFAULT_ACTOR_THEME;
}

export interface FeatureAccentStyle {
  headerSurface: string;
  iconBox: string;
  eyebrowPill: string;
  navActive: string;
  navDot: string;
  navBadgeBg: string;
  cardTopBorder: string;
  cardLeftBorder: string;
  tabActive: string;
  tabUnderlineActive: string;
  softPanel: string;
}

export const FEATURE_ACCENT_STYLES: Record<FeatureAccent, FeatureAccentStyle> = {
  rose: {
    headerSurface: 'bg-white border-slate-200/90 border-l-[3px] border-l-rose-500',
    iconBox: 'bg-rose-50 text-rose-600 ring-1 ring-inset ring-rose-600/15',
    eyebrowPill: 'bg-rose-50 text-rose-700 border-rose-200/80',
    navActive: 'bg-white/10 text-white ring-1 ring-white/15',
    navDot: 'bg-rose-400',
    navBadgeBg: 'bg-rose-500/20 text-rose-200',
    cardTopBorder: 'border-t-2 border-t-rose-500',
    cardLeftBorder: 'border-l-[3px] border-l-rose-500',
    tabActive: 'bg-rose-600 text-white shadow-sm',
    tabUnderlineActive: 'border-rose-600 text-rose-700 bg-rose-50/60',
    softPanel: 'bg-rose-50/60 border-rose-200/80 text-rose-900',
  },
  indigo: {
    headerSurface: 'bg-white border-slate-200/90 border-l-[3px] border-l-indigo-500',
    iconBox: 'bg-indigo-50 text-indigo-600 ring-1 ring-inset ring-indigo-600/15',
    eyebrowPill: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
    navActive: 'bg-white/10 text-white ring-1 ring-white/15',
    navDot: 'bg-indigo-400',
    navBadgeBg: 'bg-indigo-500/20 text-indigo-200',
    cardTopBorder: 'border-t-2 border-t-indigo-500',
    cardLeftBorder: 'border-l-[3px] border-l-indigo-500',
    tabActive: 'bg-indigo-600 text-white shadow-sm',
    tabUnderlineActive: 'border-indigo-600 text-indigo-700 bg-indigo-50/60',
    softPanel: 'bg-indigo-50/60 border-indigo-200/80 text-indigo-900',
  },
  blue: {
    headerSurface: 'bg-white border-slate-200/90 border-l-[3px] border-l-blue-500',
    iconBox: 'bg-blue-50 text-blue-600 ring-1 ring-inset ring-blue-600/15',
    eyebrowPill: 'bg-blue-50 text-blue-700 border-blue-200/80',
    navActive: 'bg-white/10 text-white ring-1 ring-white/15',
    navDot: 'bg-blue-400',
    navBadgeBg: 'bg-blue-500/20 text-blue-200',
    cardTopBorder: 'border-t-2 border-t-blue-500',
    cardLeftBorder: 'border-l-[3px] border-l-blue-500',
    tabActive: 'bg-blue-600 text-white shadow-sm',
    tabUnderlineActive: 'border-blue-600 text-blue-700 bg-blue-50/60',
    softPanel: 'bg-blue-50/60 border-blue-200/80 text-blue-900',
  },
  sky: {
    headerSurface: 'bg-white border-slate-200/90 border-l-[3px] border-l-sky-500',
    iconBox: 'bg-sky-50 text-sky-600 ring-1 ring-inset ring-sky-600/15',
    eyebrowPill: 'bg-sky-50 text-sky-700 border-sky-200/80',
    navActive: 'bg-white/10 text-white ring-1 ring-white/15',
    navDot: 'bg-sky-400',
    navBadgeBg: 'bg-sky-500/20 text-sky-200',
    cardTopBorder: 'border-t-2 border-t-sky-500',
    cardLeftBorder: 'border-l-[3px] border-l-sky-500',
    tabActive: 'bg-sky-600 text-white shadow-sm',
    tabUnderlineActive: 'border-sky-600 text-sky-700 bg-sky-50/60',
    softPanel: 'bg-sky-50/60 border-sky-200/80 text-sky-900',
  },
  cyan: {
    headerSurface: 'bg-white border-slate-200/90 border-l-[3px] border-l-cyan-500',
    iconBox: 'bg-cyan-50 text-cyan-600 ring-1 ring-inset ring-cyan-600/15',
    eyebrowPill: 'bg-cyan-50 text-cyan-700 border-cyan-200/80',
    navActive: 'bg-white/10 text-white ring-1 ring-white/15',
    navDot: 'bg-cyan-400',
    navBadgeBg: 'bg-cyan-500/20 text-cyan-200',
    cardTopBorder: 'border-t-2 border-t-cyan-500',
    cardLeftBorder: 'border-l-[3px] border-l-cyan-500',
    tabActive: 'bg-cyan-600 text-white shadow-sm',
    tabUnderlineActive: 'border-cyan-600 text-cyan-700 bg-cyan-50/60',
    softPanel: 'bg-cyan-50/60 border-cyan-200/80 text-cyan-900',
  },
  teal: {
    headerSurface: 'bg-white border-slate-200/90 border-l-[3px] border-l-teal-500',
    iconBox: 'bg-teal-50 text-teal-600 ring-1 ring-inset ring-teal-600/15',
    eyebrowPill: 'bg-teal-50 text-teal-700 border-teal-200/80',
    navActive: 'bg-white/10 text-white ring-1 ring-white/15',
    navDot: 'bg-teal-400',
    navBadgeBg: 'bg-teal-500/20 text-teal-200',
    cardTopBorder: 'border-t-2 border-t-teal-500',
    cardLeftBorder: 'border-l-[3px] border-l-teal-500',
    tabActive: 'bg-teal-600 text-white shadow-sm',
    tabUnderlineActive: 'border-teal-600 text-teal-700 bg-teal-50/60',
    softPanel: 'bg-teal-50/60 border-teal-200/80 text-teal-900',
  },
  emerald: {
    headerSurface: 'bg-white border-slate-200/90 border-l-[3px] border-l-emerald-500',
    iconBox: 'bg-emerald-50 text-emerald-600 ring-1 ring-inset ring-emerald-600/15',
    eyebrowPill: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
    navActive: 'bg-white/10 text-white ring-1 ring-white/15',
    navDot: 'bg-emerald-400',
    navBadgeBg: 'bg-emerald-500/20 text-emerald-200',
    cardTopBorder: 'border-t-2 border-t-emerald-500',
    cardLeftBorder: 'border-l-[3px] border-l-emerald-500',
    tabActive: 'bg-emerald-600 text-white shadow-sm',
    tabUnderlineActive: 'border-emerald-600 text-emerald-700 bg-emerald-50/60',
    softPanel: 'bg-emerald-50/60 border-emerald-200/80 text-emerald-900',
  },
  amber: {
    headerSurface: 'bg-white border-slate-200/90 border-l-[3px] border-l-amber-500',
    iconBox: 'bg-amber-50 text-amber-600 ring-1 ring-inset ring-amber-600/15',
    eyebrowPill: 'bg-amber-50 text-amber-700 border-amber-200/80',
    navActive: 'bg-white/10 text-white ring-1 ring-white/15',
    navDot: 'bg-amber-400',
    navBadgeBg: 'bg-amber-500/20 text-amber-200',
    cardTopBorder: 'border-t-2 border-t-amber-500',
    cardLeftBorder: 'border-l-[3px] border-l-amber-500',
    tabActive: 'bg-amber-600 text-white shadow-sm',
    tabUnderlineActive: 'border-amber-600 text-amber-700 bg-amber-50/60',
    softPanel: 'bg-amber-50/60 border-amber-200/80 text-amber-900',
  },
  orange: {
    headerSurface: 'bg-white border-slate-200/90 border-l-[3px] border-l-orange-500',
    iconBox: 'bg-orange-50 text-orange-600 ring-1 ring-inset ring-orange-600/15',
    eyebrowPill: 'bg-orange-50 text-orange-700 border-orange-200/80',
    navActive: 'bg-white/10 text-white ring-1 ring-white/15',
    navDot: 'bg-orange-400',
    navBadgeBg: 'bg-orange-500/20 text-orange-200',
    cardTopBorder: 'border-t-2 border-t-orange-500',
    cardLeftBorder: 'border-l-[3px] border-l-orange-500',
    tabActive: 'bg-orange-600 text-white shadow-sm',
    tabUnderlineActive: 'border-orange-600 text-orange-700 bg-orange-50/60',
    softPanel: 'bg-orange-50/60 border-orange-200/80 text-orange-900',
  },
  violet: {
    headerSurface: 'bg-white border-slate-200/90 border-l-[3px] border-l-violet-500',
    iconBox: 'bg-violet-50 text-violet-600 ring-1 ring-inset ring-violet-600/15',
    eyebrowPill: 'bg-violet-50 text-violet-700 border-violet-200/80',
    navActive: 'bg-white/10 text-white ring-1 ring-white/15',
    navDot: 'bg-violet-400',
    navBadgeBg: 'bg-violet-500/20 text-violet-200',
    cardTopBorder: 'border-t-2 border-t-violet-500',
    cardLeftBorder: 'border-l-[3px] border-l-violet-500',
    tabActive: 'bg-violet-600 text-white shadow-sm',
    tabUnderlineActive: 'border-violet-600 text-violet-700 bg-violet-50/60',
    softPanel: 'bg-violet-50/60 border-violet-200/80 text-violet-900',
  },
  slate: {
    headerSurface: 'bg-white border-slate-200/90 border-l-[3px] border-l-slate-500',
    iconBox: 'bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-600/10',
    eyebrowPill: 'bg-slate-100 text-slate-700 border-slate-200/80',
    navActive: 'bg-white/10 text-white ring-1 ring-white/15',
    navDot: 'bg-slate-400',
    navBadgeBg: 'bg-slate-500/20 text-slate-200',
    cardTopBorder: 'border-t-2 border-t-slate-500',
    cardLeftBorder: 'border-l-[3px] border-l-slate-500',
    tabActive: 'bg-slate-800 text-white shadow-sm',
    tabUnderlineActive: 'border-slate-700 text-slate-800 bg-slate-100',
    softPanel: 'bg-slate-50 border-slate-200 text-slate-800',
  },
};
