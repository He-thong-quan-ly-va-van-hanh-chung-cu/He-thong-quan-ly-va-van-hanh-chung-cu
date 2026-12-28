import React from 'react';

export type StatCardColorScheme =
  | 'indigo'
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'slate'
  | 'blue'
  | 'sky'
  | 'cyan'
  | 'teal'
  | 'violet'
  | 'orange';

export interface StatCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  badge?: React.ReactNode;
  icon?: React.ReactNode;
  colorScheme?: StatCardColorScheme;
  selected?: boolean;
  onClick?: () => void;
}

export const StatCard: React.FC<StatCardProps> = ({
  title,
  value,
  subtitle,
  badge,
  icon,
  colorScheme = 'indigo',
  selected = false,
  onClick,
}) => {
  const schemeStyles: Record<
    StatCardColorScheme,
    { border: string; activeRing: string; iconBg: string; valueColor: string; dotColor: string }
  > = {
    indigo: {
      border: 'border-slate-200/85 hover:border-indigo-300/80',
      activeRing: 'ring-2 ring-indigo-500/35 border-indigo-400 shadow-sm',
      iconBg: 'bg-indigo-50 text-indigo-600 ring-1 ring-inset ring-indigo-600/12',
      valueColor: 'text-slate-900',
      dotColor: 'bg-indigo-500',
    },
    emerald: {
      border: 'border-slate-200/85 hover:border-emerald-300/80',
      activeRing: 'ring-2 ring-emerald-500/35 border-emerald-400 shadow-sm',
      iconBg: 'bg-emerald-50 text-emerald-600 ring-1 ring-inset ring-emerald-600/12',
      valueColor: 'text-slate-900',
      dotColor: 'bg-emerald-500',
    },
    amber: {
      border: 'border-slate-200/85 hover:border-amber-300/80',
      activeRing: 'ring-2 ring-amber-500/35 border-amber-400 shadow-sm',
      iconBg: 'bg-amber-50 text-amber-600 ring-1 ring-inset ring-amber-600/15',
      valueColor: 'text-slate-900',
      dotColor: 'bg-amber-500',
    },
    rose: {
      border: 'border-slate-200/85 hover:border-rose-300/80',
      activeRing: 'ring-2 ring-rose-500/35 border-rose-400 shadow-sm',
      iconBg: 'bg-rose-50 text-rose-600 ring-1 ring-inset ring-rose-600/12',
      valueColor: 'text-slate-900',
      dotColor: 'bg-rose-500',
    },
    blue: {
      border: 'border-slate-200/85 hover:border-blue-300/80',
      activeRing: 'ring-2 ring-blue-500/35 border-blue-400 shadow-sm',
      iconBg: 'bg-blue-50 text-blue-600 ring-1 ring-inset ring-blue-600/12',
      valueColor: 'text-slate-900',
      dotColor: 'bg-blue-500',
    },
    sky: {
      border: 'border-slate-200/85 hover:border-sky-300/80',
      activeRing: 'ring-2 ring-sky-500/35 border-sky-400 shadow-sm',
      iconBg: 'bg-sky-50 text-sky-600 ring-1 ring-inset ring-sky-600/12',
      valueColor: 'text-slate-900',
      dotColor: 'bg-sky-500',
    },
    cyan: {
      border: 'border-slate-200/85 hover:border-cyan-300/80',
      activeRing: 'ring-2 ring-cyan-500/35 border-cyan-400 shadow-sm',
      iconBg: 'bg-cyan-50 text-cyan-600 ring-1 ring-inset ring-cyan-600/12',
      valueColor: 'text-slate-900',
      dotColor: 'bg-cyan-500',
    },
    teal: {
      border: 'border-slate-200/85 hover:border-teal-300/80',
      activeRing: 'ring-2 ring-teal-500/35 border-teal-400 shadow-sm',
      iconBg: 'bg-teal-50 text-teal-600 ring-1 ring-inset ring-teal-600/12',
      valueColor: 'text-slate-900',
      dotColor: 'bg-teal-500',
    },
    violet: {
      border: 'border-slate-200/85 hover:border-violet-300/80',
      activeRing: 'ring-2 ring-violet-500/35 border-violet-400 shadow-sm',
      iconBg: 'bg-violet-50 text-violet-600 ring-1 ring-inset ring-violet-600/12',
      valueColor: 'text-slate-900',
      dotColor: 'bg-violet-500',
    },
    orange: {
      border: 'border-slate-200/85 hover:border-orange-300/80',
      activeRing: 'ring-2 ring-orange-500/35 border-orange-400 shadow-sm',
      iconBg: 'bg-orange-50 text-orange-600 ring-1 ring-inset ring-orange-600/12',
      valueColor: 'text-slate-900',
      dotColor: 'bg-orange-500',
    },
    slate: {
      border: 'border-slate-200/85 hover:border-slate-300',
      activeRing: 'ring-2 ring-slate-400/35 border-slate-400 shadow-sm',
      iconBg: 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-500/10',
      valueColor: 'text-slate-900',
      dotColor: 'bg-slate-500',
    },
  };

  const style = schemeStyles[colorScheme];

  return (
    <div
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-pressed={onClick ? selected : undefined}
      onClick={onClick}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      className={`bg-white rounded-2xl border p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all ${style.border} ${
        selected ? style.activeRing : ''
      } ${
        onClick ? 'cursor-pointer hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-start gap-1.5 min-w-0">
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 mt-1.5 ${style.dotColor}`} aria-hidden="true" />
            <p
              title={title}
              className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 leading-tight line-clamp-2 break-words"
            >
              {title}
            </p>
          </div>
          <div className="flex items-baseline gap-2 min-w-0">
            <span className={`text-2xl xl:text-[26px] font-bold tracking-tight whitespace-nowrap tabular-nums ${style.valueColor}`}>{value}</span>
            {badge && <div>{badge}</div>}
          </div>
          {subtitle && <p className="text-xs text-slate-500 leading-snug">{subtitle}</p>}
        </div>
        {icon && (
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${style.iconBg}`}>
            {icon}
          </div>
        )}
      </div>
    </div>
  );
};
