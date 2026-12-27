import React from 'react';

export interface SimpleBarDatum {
  label: string;
  value: number;
  secondaryValue?: number;
  colorClass?: string;
}

export interface ChartContainerProps {
  title: string;
  subtitle?: string;
  legend?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const ChartContainer: React.FC<ChartContainerProps> = ({
  title,
  subtitle,
  legend,
  children,
  className = '',
}) => (
  <div className={`bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-sm space-y-3 ${className}`}>
    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
      <div>
        <h3 className="text-sm font-bold text-slate-900">{title}</h3>
        {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
      </div>
      {legend && <div className="flex flex-wrap items-center gap-3 text-xs">{legend}</div>}
    </div>
    <div className="w-full overflow-x-auto">{children}</div>
  </div>
);

/** Pure accessible SVG horizontal bar chart (zero heavy charting dependencies). */
export const HorizontalBarChart: React.FC<{
  data: SimpleBarDatum[];
  formatValue?: (val: number) => string;
  emptyText?: string;
}> = ({ data, formatValue = (v) => v.toLocaleString('vi-VN'), emptyText = 'Chưa có dữ liệu biểu đồ.' }) => {
  if (!data || data.length === 0) {
    return <p className="text-xs text-slate-500 py-6 text-center">{emptyText}</p>;
  }
  const maxVal = Math.max(1, ...data.map((d) => Math.max(0, d.value)));
  return (
    <div className="space-y-2.5" role="img" aria-label="Biểu đồ thanh ngang">
      {data.map((d, idx) => {
        const pct = Math.max(0, Math.min(100, (Math.max(0, d.value) / maxVal) * 100));
        return (
          <div key={`${d.label}-${idx}`} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-700 truncate">{d.label}</span>
              <span className="font-bold text-slate-900 shrink-0 tabular-nums">{formatValue(d.value)}</span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${d.colorClass || 'bg-blue-600'}`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};
