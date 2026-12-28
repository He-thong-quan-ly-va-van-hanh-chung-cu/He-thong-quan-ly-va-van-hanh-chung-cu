import React from 'react';
import { Button, Card } from '../../components/common';
import { RoomOption } from './types';

interface TicketDispatchFilterBarProps {
  searchInput: string;
  setSearchInput: (v: string) => void;
  statusFilter: string;
  setStatusFilter: (v: string) => void;
  categoryFilter: string;
  setCategoryFilter: (v: string) => void;
  roomFilter: string;
  setRoomFilter: (v: string) => void;
  duplicateFilter: string;
  setDuplicateFilter: (v: string) => void;
  ticketTypeFilter: string;
  setTicketTypeFilter: (v: string) => void;
  priorityFilter: string;
  setPriorityFilter: (v: string) => void;
  overdueFilter: string;
  setOverdueFilter: (v: string) => void;
  categoryOptions: ReadonlyArray<{ value: string; label: string }>;
  availableRooms: RoomOption[];
  onResetFilters: () => void;
}

const inputBoxClass =
  'w-full px-3 py-2 min-h-[44px] sm:min-h-[40px] text-sm rounded-xl border border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 outline-none';

const labelClass = 'block text-xs font-semibold text-slate-600 mb-1';

export const TicketDispatchFilterBar: React.FC<TicketDispatchFilterBarProps> = ({
  searchInput,
  setSearchInput,
  statusFilter,
  setStatusFilter,
  categoryFilter,
  setCategoryFilter,
  roomFilter,
  setRoomFilter,
  duplicateFilter,
  setDuplicateFilter,
  ticketTypeFilter,
  setTicketTypeFilter,
  priorityFilter,
  setPriorityFilter,
  overdueFilter,
  setOverdueFilter,
  categoryOptions,
  availableRooms,
  onResetFilters,
}) => {
  const hasFilter = Boolean(searchInput || statusFilter || categoryFilter || roomFilter || duplicateFilter || ticketTypeFilter || priorityFilter || overdueFilter);

  return (
    <Card>
      <div className="p-4 flex flex-col gap-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <div>
            <label className={labelClass}>Tìm kiếm sự cố</label>
            <input
              type="text"
              placeholder="Tiêu đề, nội dung sự cố..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className={inputBoxClass}
            />
          </div>

          <div>
            <label className={labelClass}>Trạng thái</label>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={inputBoxClass}>
              <option value="">Tất cả trạng thái</option>
              <option value="PENDING">Chờ tiếp nhận</option>
              <option value="ASSIGNED">Đã phân công</option>
              <option value="IN_PROGRESS">Đang xử lý</option>
              <option value="COMPLETED">Chờ nghiệm thu</option>
              <option value="CLOSED">Đã đóng phiếu</option>
              <option value="CANCELLED">Đã hủy</option>
            </select>
          </div>

          <div>
            <label className={labelClass}>Loại yêu cầu</label>
            <select value={ticketTypeFilter} onChange={(e) => setTicketTypeFilter(e.target.value)} className={inputBoxClass}>
              <option value="">Tất cả loại phiếu</option>
              <option value="BUILDING_MAINTENANCE">Sự cố chung cư (Loại A)</option>
              <option value="PAID_REPAIR">Sửa chữa có phí (Loại B)</option>
            </select>
          </div>

          <div>
            <label className={labelClass}>Mức độ ưu tiên</label>
            <select value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)} className={inputBoxClass}>
              <option value="">Tất cả mức độ</option>
              <option value="LOW">Thấp</option>
              <option value="MEDIUM">Trung bình</option>
              <option value="HIGH">Cao</option>
              <option value="URGENT">Khẩn cấp</option>
            </select>
          </div>

          <div>
            <label className={labelClass}>Hạn SLA</label>
            <select value={overdueFilter} onChange={(e) => setOverdueFilter(e.target.value)} className={inputBoxClass}>
              <option value="">Tất cả</option>
              <option value="true">Chỉ phiếu quá hạn SLA</option>
            </select>
          </div>

          <div>
            <label className={labelClass}>Hạng mục sự cố</label>
            <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className={inputBoxClass}>
              <option value="">Tất cả hạng mục</option>
              {categoryOptions.map((cat) => (
                <option key={cat.value} value={cat.value}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className={labelClass}>Căn hộ</label>
            <select value={roomFilter} onChange={(e) => setRoomFilter(e.target.value)} className={inputBoxClass}>
              <option value="">Tất cả căn hộ</option>
              {availableRooms.map((r) => (
                <option key={r.id} value={String(r.id)}>
                  Phòng {r.roomNumber} (Tầng {r.floor})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className={labelClass}>Cảnh báo trùng lặp</label>
            <select value={duplicateFilter} onChange={(e) => setDuplicateFilter(e.target.value)} className={inputBoxClass}>
              <option value="">Tất cả phiếu</option>
              <option value="true">Chỉ xem phiếu trùng 24h</option>
              <option value="false">Phiếu không trùng lặp</option>
            </select>
          </div>
        </div>

        {hasFilter && (
          <div className="flex justify-end pt-2">
            <Button variant="ghost" size="sm" onClick={onResetFilters}>
              Xóa bộ lọc
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
};
