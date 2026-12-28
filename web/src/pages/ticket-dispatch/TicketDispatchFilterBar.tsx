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

const inputBoxStyle: React.CSSProperties = {
  width: '100%',
  padding: '0.5rem 0.75rem',
  fontSize: '0.875rem',
  borderRadius: '0.375rem',
  border: '1px solid var(--border-color)',
  backgroundColor: 'var(--bg-surface)',
  color: 'var(--text-primary)',
  boxSizing: 'border-box',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: '0.75rem',
  fontWeight: 600,
  color: 'var(--text-secondary)',
  marginBottom: '0.25rem',
};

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
      <div style={{ padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: '0.75rem',
            alignItems: 'flex-end',
          }}
        >
          <div>
            <label style={labelStyle}>Tìm kiếm sự cố</label>
            <input
              type="text"
              placeholder="Tiêu đề, nội dung sự cố..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              style={inputBoxStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Trạng thái</label>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={inputBoxStyle}>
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
            <label style={labelStyle}>Loại yêu cầu</label>
            <select value={ticketTypeFilter} onChange={(e) => setTicketTypeFilter(e.target.value)} style={inputBoxStyle}>
              <option value="">Tất cả loại phiếu</option>
              <option value="BUILDING_MAINTENANCE">Sự cố chung cư (Loại A)</option>
              <option value="PAID_REPAIR">Sửa chữa có phí (Loại B)</option>
            </select>
          </div>

          <div>
            <label style={labelStyle}>Mức độ ưu tiên</label>
            <select value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)} style={inputBoxStyle}>
              <option value="">Tất cả mức độ</option>
              <option value="LOW">Thấp</option>
              <option value="MEDIUM">Trung bình</option>
              <option value="HIGH">Cao</option>
              <option value="URGENT">Khẩn cấp</option>
            </select>
          </div>

          <div>
            <label style={labelStyle}>Hạn SLA</label>
            <select value={overdueFilter} onChange={(e) => setOverdueFilter(e.target.value)} style={inputBoxStyle}>
              <option value="">Tất cả</option>
              <option value="true">Chỉ phiếu quá hạn SLA</option>
            </select>
          </div>

          <div>
            <label style={labelStyle}>Hạng mục sự cố</label>
            <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} style={inputBoxStyle}>
              <option value="">Tất cả hạng mục</option>
              {categoryOptions.map((cat) => (
                <option key={cat.value} value={cat.value}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={labelStyle}>Căn hộ</label>
            <select value={roomFilter} onChange={(e) => setRoomFilter(e.target.value)} style={inputBoxStyle}>
              <option value="">Tất cả căn hộ</option>
              {availableRooms.map((r) => (
                <option key={r.id} value={String(r.id)}>
                  Phòng {r.roomNumber} (Tầng {r.floor})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={labelStyle}>Cảnh báo trùng lặp</label>
            <select value={duplicateFilter} onChange={(e) => setDuplicateFilter(e.target.value)} style={inputBoxStyle}>
              <option value="">Tất cả phiếu</option>
              <option value="true">Chỉ xem phiếu trùng 24h</option>
              <option value="false">Phiếu không trùng lặp</option>
            </select>
          </div>
        </div>

        {hasFilter && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: '0.5rem' }}>
            <Button variant="ghost" size="sm" onClick={onResetFilters}>
              Xóa bộ lọc
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
};
