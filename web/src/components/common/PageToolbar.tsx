import React from 'react';

export interface PageToolbarProps {
  left?: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
}

export const PageToolbar: React.FC<PageToolbarProps> = ({ left, right, className = '' }) => (
  <div className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white border border-slate-200 rounded-xl p-3 sm:p-4 shadow-sm ${className}`}>
    <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">{left}</div>
    {right && <div className="flex flex-wrap items-center gap-2 shrink-0">{right}</div>}
  </div>
);
