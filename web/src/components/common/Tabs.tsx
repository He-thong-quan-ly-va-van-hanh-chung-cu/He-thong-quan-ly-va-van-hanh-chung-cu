import React, { useRef } from 'react';
import { FEATURE_ACCENT_STYLES, type FeatureAccent } from '../../constants/theme';

export interface TabItem<K extends string = string> {
  key: K;
  label: string;
  count?: number;
  disabled?: boolean;
}

export interface TabsProps<K extends string = string> {
  items: ReadonlyArray<TabItem<K>>;
  activeKey: K;
  onChange: (key: K) => void;
  ariaLabel: string;
  accent?: Extract<FeatureAccent, 'violet' | 'blue' | 'teal' | 'sky' | 'indigo' | 'slate'>;
  className?: string;
}

export function Tabs<K extends string = string>({
  items,
  activeKey,
  onChange,
  ariaLabel,
  accent = 'blue',
  className = '',
}: TabsProps<K>): React.ReactElement {
  const listRef = useRef<HTMLDivElement | null>(null);
  const activeStyle = FEATURE_ACCENT_STYLES[accent].tabActive;

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const enabledIndices = items
      .map((item, i) => (item.disabled ? -1 : i))
      .filter((i) => i !== -1);
    if (enabledIndices.length === 0) return;

    const currentPos = enabledIndices.indexOf(idx);
    const nextPos =
      e.key === 'ArrowRight'
        ? (currentPos + 1) % enabledIndices.length
        : (currentPos - 1 + enabledIndices.length) % enabledIndices.length;
    const nextIdx = enabledIndices[nextPos];
    onChange(items[nextIdx].key);
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('button[role="tab"]');
    buttons?.[nextIdx]?.focus();
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`flex items-center gap-2 overflow-x-auto max-w-full py-0.5 ${className}`}
    >
      {items.map((item, idx) => {
        const isActive = item.key === activeKey;
        return (
          <button
            key={item.key}
            type="button"
            role="tab"
            disabled={item.disabled}
            aria-selected={isActive}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onChange(item.key)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[44px] sm:min-h-[38px] rounded-xl text-xs sm:text-sm font-semibold border transition whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed ${
              isActive
                ? `${activeStyle} border-transparent`
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <span>{item.label}</span>
            {typeof item.count === 'number' && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[11px] font-bold tabular-nums ${
                  isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
