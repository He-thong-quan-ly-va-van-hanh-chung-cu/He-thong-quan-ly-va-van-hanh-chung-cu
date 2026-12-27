import React from 'react';

export interface DateRangePickerProps {
  from: string;
  to: string;
  onChangeFrom: (val: string) => void;
  onChangeTo: (val: string) => void;
  labelFrom?: string;
  labelTo?: string;
  className?: string;
}

export const DateRangePicker: React.FC<DateRangePickerProps> = ({
  from,
  to,
  onChangeFrom,
  onChangeTo,
  labelFrom = 'Từ ngày',
  labelTo = 'Đến ngày',
  className = '',
}) => (
  <div className={`grid grid-cols-1 sm:grid-cols-2 gap-2 ${className}`}>
    <div>
      <label className="block text-[11px] font-semibold text-slate-600 mb-1">{labelFrom}</label>
      <input
        type="date"
        value={from}
        max={to || undefined}
        onChange={(e) => onChangeFrom(e.target.value)}
        className="w-full min-h-[40px] rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-800 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none"
      />
    </div>
    <div>
      <label className="block text-[11px] font-semibold text-slate-600 mb-1">{labelTo}</label>
      <input
        type="date"
        value={to}
        min={from || undefined}
        onChange={(e) => onChangeTo(e.target.value)}
        className="w-full min-h-[40px] rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-800 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none"
      />
    </div>
  </div>
);
