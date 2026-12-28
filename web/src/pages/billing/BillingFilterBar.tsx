import React from 'react';
import { Button, Card } from '../../components/common';
import { RoomOption } from './types';

interface BillingFilterBarProps {
  monthFilter: string;
  setMonthFilter: (v: string) => void;
  roomFilter: string;
  setRoomFilter: (v: string) => void;
  statusFilter: string;
  setStatusFilter: (v: string) => void;
  availableRooms: RoomOption[];
  onResetFilters: () => void;
}

export const BillingFilterBar: React.FC<BillingFilterBarProps> = ({
  monthFilter,
  setMonthFilter,
  roomFilter,
  setRoomFilter,
  statusFilter,
  setStatusFilter,
  availableRooms,
  onResetFilters,
}) => (
  <Card>
    <div className="p-4 space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-end">
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">
            Kỳ hóa đơn (tháng)
          </label>
          <input
            type="month"
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="w-full min-h-[44px] px-3 text-sm rounded-xl border border-slate-200 bg-white text-slate-900 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Căn hộ</label>
          <select
            value={roomFilter}
            onChange={(e) => setRoomFilter(e.target.value)}
            className="w-full min-h-[44px] px-3 text-sm rounded-xl border border-slate-200 bg-white text-slate-900 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 outline-none"
          >
            <option value="">Tất cả căn hộ</option>
            {availableRooms.map((r) => (
              <option key={r.id} value={String(r.id)}>
                Phòng {r.roomNumber} (Tầng {r.floor})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">
            Trạng thái thanh toán
          </label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full min-h-[44px] px-3 text-sm rounded-xl border border-slate-200 bg-white text-slate-900 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 outline-none"
          >
            <option value="">Tất cả trạng thái</option>
            <option value="UNPAID">Chưa thanh toán</option>
            <option value="PARTIALLY_PAID">Thanh toán một phần</option>
            <option value="PAID">Đã hoàn thành thanh toán</option>
          </select>
        </div>
      </div>

      {(monthFilter || roomFilter || statusFilter) && (
        <div className="flex justify-end pt-1">
          <Button variant="ghost" size="sm" onClick={onResetFilters}>
            Xóa bộ lọc
          </Button>
        </div>
      )}
    </div>
  </Card>
);
