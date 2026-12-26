import React from 'react';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  LoadingSpinner,
  Pagination,
} from '../../components/common';
import {
  PaginationMeta,
  ROOM_TYPE_LABELS,
  RoomItem,
  RoomStatusType,
} from './types';

interface RoomsTabSectionProps {
  rooms: RoomItem[];
  roomsLoading: boolean;
  roomsError: string;
  roomsPagination: PaginationMeta;
  roomSearchInput: string;
  setRoomSearchInput: (v: string) => void;
  roomFloorFilter: string;
  setRoomFloorFilter: (v: string) => void;
  roomStatusFilter: string;
  setRoomStatusFilter: (v: string) => void;
  roomTypeFilter: string;
  setRoomTypeFilter: (v: string) => void;
  includeArchived: boolean;
  setIncludeArchived: (v: boolean) => void;
  canCreate: boolean;
  canUpdate: boolean;
  canArchive: boolean;
  canRestore: boolean;
  onResetFilters: () => void;
  onOpenCreateRoom: () => void;
  onOpenEditRoom: (room: RoomItem) => void;
  onRequestArchiveRoom: (room: RoomItem) => void;
  onRequestRestoreRoom: (room: RoomItem) => void;
  onPageChange: (page: number) => void;
}

const renderRoomStatusBadge = (status: RoomStatusType, isArchived?: boolean) => {
  if (isArchived) {
    return <Badge variant="neutral" dot>Đã lưu trữ</Badge>;
  }
  switch (status) {
    case 'OCCUPIED':
      return <Badge variant="success" dot>Đang ở</Badge>;
    case 'VACANT':
      return <Badge variant="info" dot>Phòng trống</Badge>;
    case 'MAINTENANCE':
      return <Badge variant="warning" dot>Bảo trì</Badge>;
    default:
      return <Badge variant="neutral">{status}</Badge>;
  }
};

export const RoomsTabSection: React.FC<RoomsTabSectionProps> = ({
  rooms,
  roomsLoading,
  roomsError,
  roomsPagination,
  roomSearchInput,
  setRoomSearchInput,
  roomFloorFilter,
  setRoomFloorFilter,
  roomStatusFilter,
  setRoomStatusFilter,
  roomTypeFilter,
  setRoomTypeFilter,
  includeArchived,
  setIncludeArchived,
  canCreate,
  canUpdate,
  canArchive,
  canRestore,
  onResetFilters,
  onOpenCreateRoom,
  onOpenEditRoom,
  onRequestArchiveRoom,
  onRequestRestoreRoom,
  onPageChange,
}) => {
  const hasFilters = Boolean(roomSearchInput || roomFloorFilter || roomStatusFilter || roomTypeFilter || includeArchived);

  return (
    <div className="space-y-4">
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-col lg:flex-row items-stretch lg:items-center gap-3">
        <div className="relative flex-1">
          <input
            type="text"
            value={roomSearchInput}
            onChange={(e) => setRoomSearchInput(e.target.value)}
            placeholder="Tìm theo số phòng (ví dụ: 101, A-202)..."
            className="w-full pl-10 pr-4 py-2.5 h-11 text-sm bg-slate-50 border border-slate-300 rounded-lg outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500 transition"
          />
          <svg className="w-5 h-5 absolute left-3 top-3 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
        </div>

        <select
          value={roomFloorFilter}
          onChange={(e) => setRoomFloorFilter(e.target.value)}
          className="px-3 py-2 h-11 text-sm font-medium bg-slate-50 border border-slate-300 rounded-lg outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500 text-slate-700"
        >
          <option value="">-- Tất cả tầng --</option>
          {Array.from({ length: 30 }, (_, i) => i + 1).map((f) => (
            <option key={f} value={String(f)}>Tầng {f}</option>
          ))}
        </select>

        <select
          value={roomTypeFilter}
          onChange={(e) => setRoomTypeFilter(e.target.value)}
          className="px-3 py-2 h-11 text-sm font-medium bg-slate-50 border border-slate-300 rounded-lg outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500 text-slate-700"
        >
          <option value="">-- Tất cả loại --</option>
          {Object.entries(ROOM_TYPE_LABELS).map(([k, label]) => (
            <option key={k} value={k}>{label}</option>
          ))}
        </select>

        <select
          value={roomStatusFilter}
          onChange={(e) => setRoomStatusFilter(e.target.value)}
          className="px-3 py-2 h-11 text-sm font-medium bg-slate-50 border border-slate-300 rounded-lg outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500 text-slate-700"
        >
          <option value="">-- Tất cả trạng thái --</option>
          <option value="OCCUPIED">Đang có người ở</option>
          <option value="VACANT">Phòng trống</option>
          <option value="MAINTENANCE">Đang bảo trì</option>
        </select>

        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 whitespace-nowrap px-2 cursor-pointer">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300"
          />
          Hiện phòng đã lưu trữ
        </label>

        {hasFilters && (
          <Button variant="ghost" size="md" onClick={onResetFilters}>
            Đặt lại
          </Button>
        )}

        {canCreate && (
          <Button variant="primary" size="md" onClick={onOpenCreateRoom}>
            + Thêm căn hộ
          </Button>
        )}
      </div>

      {roomsError && <AlertBanner type="error" message={roomsError} />}

      {roomsLoading ? (
        <LoadingSpinner text="Đang tải danh mục căn hộ..." />
      ) : rooms.length === 0 ? (
        <EmptyState
          title="Không tìm thấy căn hộ"
          description="Không có căn hộ nào phù hợp với điều kiện tìm kiếm hiện tại."
          actionLabel={hasFilters ? 'Đặt lại bộ lọc' : undefined}
          onAction={hasFilters ? onResetFilters : undefined}
        />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-bold uppercase text-slate-600">
                  <th className="px-5 py-4">Số Căn Hộ</th>
                  <th className="px-5 py-4">Tầng</th>
                  <th className="px-5 py-4">Loại</th>
                  <th className="px-5 py-4">Diện Tích</th>
                  <th className="px-5 py-4">Trạng Thái</th>
                  <th className="px-5 py-4">Người Cư Trú</th>
                  <th className="px-5 py-4 text-right">Thao Tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {rooms.map((room) => (
                  <tr key={room.id} className={`hover:bg-slate-50/80 transition-colors ${room.isArchived ? 'opacity-70 bg-slate-50' : ''}`}>
                    <td className="px-5 py-4 font-black text-slate-900">{room.roomNumber}</td>
                    <td className="px-5 py-4">Tầng {room.floor}</td>
                    <td className="px-5 py-4 text-xs font-semibold text-slate-600">
                      {room.type ? ROOM_TYPE_LABELS[room.type] || room.type : '2 Phòng ngủ'}
                    </td>
                    <td className="px-5 py-4">{room.area} m²</td>
                    <td className="px-5 py-4">{renderRoomStatusBadge(room.status, room.isArchived)}</td>
                    <td className="px-5 py-4">
                      <span className="font-semibold text-slate-800">{room.occupantCount ?? room.residentCount ?? 0}</span> người
                      {(room.householdMemberCount ?? 0) > 0 && (
                        <div className="text-[11px] text-slate-500">
                          TK: {room.residentCount ?? 0} · Hộ: {room.householdMemberCount ?? 0}
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-4 text-right">
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {!room.isArchived && canUpdate && (
                          <Button variant="secondary" size="sm" onClick={() => onOpenEditRoom(room)}>
                            Chỉnh sửa
                          </Button>
                        )}
                        {!room.isArchived && canArchive && (
                          <Button variant="danger" size="sm" onClick={() => onRequestArchiveRoom(room)}>
                            Lưu trữ
                          </Button>
                        )}
                        {room.isArchived && canRestore && (
                          <Button variant="primary" size="sm" onClick={() => onRequestRestoreRoom(room)}>
                            Khôi phục
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="p-4 border-t border-slate-100">
            <Pagination
              currentPage={roomsPagination.page}
              totalPages={roomsPagination.totalPages}
              totalRecords={roomsPagination.total}
              onPageChange={onPageChange}
              isLoading={roomsLoading}
            />
          </div>
        </Card>
      )}
    </div>
  );
};
