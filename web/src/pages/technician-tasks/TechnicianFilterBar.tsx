import React from 'react';
import { CATEGORY_OPTIONS, StatusFilterType, TaskOverviewStats } from './types';

interface TechnicianFilterBarProps {
  stats: TaskOverviewStats;
  statusFilter: StatusFilterType;
  setStatusFilter: (status: StatusFilterType) => void;
  searchInput: string;
  setSearchInput: (v: string) => void;
  categoryFilter: string;
  setCategoryFilter: (v: string) => void;
}

export const TechnicianFilterBar: React.FC<TechnicianFilterBarProps> = ({
  stats,
  statusFilter,
  setStatusFilter,
  searchInput,
  setSearchInput,
  categoryFilter,
  setCategoryFilter,
}) => {
  const pills: Array<{ key: StatusFilterType; label: string; dot?: string }> = [
    { key: 'ALL', label: `Tất cả (${stats.total})` },
    { key: 'ASSIGNED', label: `Chờ nhận việc (${stats.assigned})`, dot: 'bg-amber-500' },
    { key: 'IN_PROGRESS', label: `Đang sửa chữa (${stats.inProgress})`, dot: 'bg-sky-500' },
    { key: 'COMPLETED', label: `Chờ nghiệm thu (${stats.completed})`, dot: 'bg-emerald-500' },
    { key: 'CLOSED', label: `Đã đóng (${stats.closed})`, dot: 'bg-slate-400' },
  ];

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Lọc theo trạng thái sự cố">
        {pills.map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => setStatusFilter(p.key)}
            className={`inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold border transition ${
              statusFilter === p.key
                ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {p.dot && <span className={`w-2 h-2 rounded-full ${statusFilter === p.key ? 'bg-white' : p.dot}`} />}
            <span>{p.label}</span>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[1fr_240px] gap-3">
        <input
          type="text"
          className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 outline-none"
          placeholder="Tìm theo số phòng, tiêu đề hoặc nội dung sự cố..."
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />

        <select
          className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-800 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 outline-none"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          aria-label="Lọc theo phân loại sự cố"
        >
          {CATEGORY_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    </section>
  );
};
