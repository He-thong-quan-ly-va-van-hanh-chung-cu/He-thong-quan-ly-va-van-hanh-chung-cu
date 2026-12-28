import React from 'react';
import { FEATURE_ACCENT_STYLES, type FeatureAccent } from '../../constants/theme';

export interface FeatureHeaderProps {
  accent: FeatureAccent;
  eyebrow?: string;
  title: string;
  description?: string;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export const FeatureHeader: React.FC<FeatureHeaderProps> = ({
  accent,
  eyebrow,
  title,
  description,
  icon,
  actions,
  className = '',
}) => {
  const style = FEATURE_ACCENT_STYLES[accent];

  return (
    <div
      className={`rounded-2xl border px-5 py-4 sm:px-6 sm:py-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 ${style.headerSurface} ${className}`}
    >
      <div className="flex items-start gap-3.5 min-w-0">
        {icon && (
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 text-base mt-0.5 ${style.iconBox}`}
            aria-hidden="true"
          >
            {icon}
          </div>
        )}
        <div className="min-w-0">
          {eyebrow && (
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border mb-1.5 ${style.eyebrowPill}`}
            >
              {eyebrow}
            </span>
          )}
          <h1 className="text-lg sm:text-xl md:text-[22px] font-bold text-slate-900 tracking-tight leading-snug">
            {title}
          </h1>
          {description && (
            <p className="text-xs sm:text-[13px] text-slate-500 mt-1 leading-relaxed">
              {description}
            </p>
          )}
        </div>
      </div>

      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
};
