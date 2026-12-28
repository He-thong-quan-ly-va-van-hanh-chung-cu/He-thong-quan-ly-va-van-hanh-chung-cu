// =========================================================================
// TRANG QUẢN LÝ CĂN HỘ VÀ PHÊ DUYỆT CƯ DÂN (RESIDENTS & ROOMS MANAGEMENT)
// Prompt 5/10: Hỗ trợ initialTab ('ROOMS' | 'RESIDENTS'), Tạo/Sửa/Archive/Restore căn hộ,
//              Phê duyệt/Thu hồi cư dân, lọc isActive/isApproved, permission gating.
// =========================================================================

import React, { useState, useEffect, useCallback, useRef } from 'react';
import axiosClient from '../api/axiosClient';
import { API_ENDPOINTS } from '../api/endpoints';
import { useAuth } from '../contexts/AuthContext';
import { ApiEnvelope } from '../utils/auth';
import { fetchAllPaginatedItems, formatPaginationWarning } from '../utils/apiPagination';
import { validateRoomForAssignment } from '../utils/roomValidation';
import {
  AlertBanner,
  Button,
  ConfirmDialog,
  FeatureHeader,
  Modal,
} from '../components/common';
import {
  ApiErrorShape,
  PaginationMeta,
  ResidentItem,
  RoomFormData,
  RoomItem,
  RoomStatusType,
} from './residents/types';
import { RoomFormModal } from './residents/RoomFormModal';
import { AssignRoomModal } from './residents/AssignRoomModal';
import { ResidentsOverviewStats } from './residents/ResidentsOverviewStats';
import { RoomsTabSection } from './residents/RoomsTabSection';
import { ResidentsTabSection } from './residents/ResidentsTabSection';

export * from './residents/types';

export interface ResidentsPageProps {
  initialTab?: 'ROOMS' | 'RESIDENTS';
}

export const ResidentsPage: React.FC<ResidentsPageProps> = ({ initialTab = 'ROOMS' }) => {
  const { hasPermission } = useAuth();
  const canCreateRoom = hasPermission('rooms.create');
  const canUpdateRoom = hasPermission('rooms.update');
  const canArchiveRoom = hasPermission('rooms.archive');
  const canRestoreRoom = hasPermission('rooms.restore');
  const canApproveResident = hasPermission('residents.approve');
  const canRevokeResident = hasPermission('residents.revoke');
  const canAssignRoom = hasPermission('residents.assign_room');

  const [activeTab, setActiveTab] = useState<'ROOMS' | 'RESIDENTS'>(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const isMountedRef = useRef<boolean>(true);
  const assignCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const roomCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimerRef = (ref: React.MutableRefObject<ReturnType<typeof setTimeout> | null>) => {
    if (ref.current) {
      clearTimeout(ref.current);
      ref.current = null;
    }
  };
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearTimerRef(assignCloseTimerRef);
      clearTimerRef(roomCloseTimerRef);
    };
  }, []);

  const roomsReqSeqRef = useRef<number>(0);
  const residentsReqSeqRef = useRef<number>(0);
  const residentsStatsReqSeqRef = useRef<number>(0);

  const [stats, setStats] = useState<{
    totalRooms: number | null;
    occupiedRooms: number | null;
    vacantRooms: number | null;
    totalResidents: number | null;
  }>({ totalRooms: null, occupiedRooms: null, vacantRooms: null, totalResidents: null });
  const [statsError, setStatsError] = useState<string>('');

  // Rooms state
  const [rooms, setRooms] = useState<RoomItem[]>([]);
  const [roomsLoading, setRoomsLoading] = useState<boolean>(false);
  const [roomsError, setRoomsError] = useState<string>('');
  const [roomsPagination, setRoomsPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
  });

  const [roomSearchInput, setRoomSearchInput] = useState<string>('');
  const [roomSearchDebounced, setRoomSearchDebounced] = useState<string>('');
  const [roomFloorFilter, setRoomFloorFilter] = useState<string>('');
  const [roomStatusFilter, setRoomStatusFilter] = useState<string>('');
  const [roomTypeFilter, setRoomTypeFilter] = useState<string>('');
  const [includeArchived, setIncludeArchived] = useState<boolean>(false);

  useEffect(() => {
    const timer = setTimeout(() => setRoomSearchDebounced(roomSearchInput), 400);
    return () => clearTimeout(timer);
  }, [roomSearchInput]);

  const [isRoomModalOpen, setIsRoomModalOpen] = useState<boolean>(false);
  const [editingRoom, setEditingRoom] = useState<RoomItem | null>(null);
  const [roomFormData, setRoomFormData] = useState<RoomFormData>({
    roomNumber: '',
    floor: '1',
    area: '65',
    type: 'TWO_BEDROOM',
    status: 'VACANT' as RoomStatusType,
  });
  const [roomFormSubmitting, setRoomFormSubmitting] = useState<boolean>(false);
  const [roomFormError, setRoomFormError] = useState<string>('');
  const [roomFormSuccess, setRoomFormSuccess] = useState<string>('');

  // Archive Room modal
  const [archiveTargetRoom, setArchiveTargetRoom] = useState<RoomItem | null>(null);
  const [archiveReason, setArchiveReason] = useState<string>('');
  const [archiveSubmitting, setArchiveSubmitting] = useState<boolean>(false);
  const [archiveError, setArchiveError] = useState<string>('');

  // Residents state
  const [residents, setResidents] = useState<ResidentItem[]>([]);
  const [residentsLoading, setResidentsLoading] = useState<boolean>(false);
  const [residentsError, setResidentsError] = useState<string>('');
  const [residentsPagination, setResidentsPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
  });

  const [residentSearchInput, setResidentSearchInput] = useState<string>('');
  const [residentSearchDebounced, setResidentSearchDebounced] = useState<string>('');
  const [residentRoomFilter, setResidentRoomFilter] = useState<string>('');
  const [residentApprovedFilter, setResidentApprovedFilter] = useState<string>('');
  const [residentActiveFilter, setResidentActiveFilter] = useState<string>('');

  useEffect(() => {
    const timer = setTimeout(() => setResidentSearchDebounced(residentSearchInput), 400);
    return () => clearTimeout(timer);
  }, [residentSearchInput]);

  const [actionNotice, setActionNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Assign room modal
  const [isAssignModalOpen, setIsAssignModalOpen] = useState<boolean>(false);
  const [assigningResident, setAssigningResident] = useState<ResidentItem | null>(null);
  const [selectedAssignRoomId, setSelectedAssignRoomId] = useState<string>('');
  const [assignRoomsList, setAssignRoomsList] = useState<RoomItem[]>([]);
  const [assignRoomsWarning, setAssignRoomsWarning] = useState<string>('');
  const [assignLoadingRooms, setAssignLoadingRooms] = useState<boolean>(false);
  const [assignSubmitting, setAssignSubmitting] = useState<boolean>(false);
  const [assignError, setAssignError] = useState<string>('');
  const [assignSuccess, setAssignSuccess] = useState<string>('');

  // Confirm dialogs
  const [residentMoveOutTarget, setResidentMoveOutTarget] = useState<ResidentItem | null>(null);
  const [residentMoveOutLoading, setResidentMoveOutLoading] = useState<boolean>(false);
  const [residentApproveTarget, setResidentApproveTarget] = useState<ResidentItem | null>(null);
  const [residentApproveLoading, setResidentApproveLoading] = useState<boolean>(false);
  const [residentRevokeTarget, setResidentRevokeTarget] = useState<ResidentItem | null>(null);
  const [residentRevokeLoading, setResidentRevokeLoading] = useState<boolean>(false);

  const parseErrorMessage = (err: unknown, fallback: string): string => {
    if (typeof err === 'object' && err !== null) {
      const apiErr = err as ApiErrorShape;
      if (typeof apiErr.message === 'string' && apiErr.message.trim()) return apiErr.message;
    }
    return fallback;
  };

  const fetchOverviewStats = useCallback(async () => {
    const seq = ++residentsStatsReqSeqRef.current;
    setStatsError('');
    try {
      const [totalRes, vacantRes, occupiedRes, residentsRes] = await Promise.allSettled([
        axiosClient.get(`${API_ENDPOINTS.ROOMS.LIST}?page=1&limit=1`),
        axiosClient.get(`${API_ENDPOINTS.ROOMS.LIST}?status=VACANT&page=1&limit=1`),
        axiosClient.get(`${API_ENDPOINTS.ROOMS.LIST}?status=OCCUPIED&page=1&limit=1`),
        axiosClient.get(`${API_ENDPOINTS.AUTH.RESIDENTS}?page=1&limit=1`),
      ]);
      if (seq !== residentsStatsReqSeqRef.current || !isMountedRef.current) return;

      const parseTotal = (r: PromiseSettledResult<unknown>): number | null => {
        if (r.status === 'fulfilled') {
          const env = r.value as unknown as ApiEnvelope<unknown[]>;
          if (typeof env?.pagination?.total === 'number' && Number.isFinite(env.pagination.total)) {
            return env.pagination.total;
          }
        }
        return null;
      };

      const totalRooms = parseTotal(totalRes);
      const vacantRooms = parseTotal(vacantRes);
      const occupiedRooms = parseTotal(occupiedRes);
      const totalResidents = parseTotal(residentsRes);

      setStats({ totalRooms, vacantRooms, occupiedRooms, totalResidents });
      if (totalRooms === null || vacantRooms === null || occupiedRooms === null) {
        setStatsError('Không thể nạp đầy đủ số liệu thống kê từ máy chủ.');
      }
    } catch {
      if (seq === residentsStatsReqSeqRef.current && isMountedRef.current) {
        setStatsError('Không thể nạp số liệu thống kê từ máy chủ.');
      }
    }
  }, []);

  const fetchRooms = useCallback(
    async (targetPage = 1) => {
      const currentSeq = ++roomsReqSeqRef.current;
      setRoomsLoading(true);
      setRoomsError('');
      try {
        const params = new URLSearchParams();
        params.set('page', String(targetPage));
        params.set('limit', String(roomsPagination.limit));
        if (roomSearchDebounced.trim()) params.set('search', roomSearchDebounced.trim());
        if (roomFloorFilter) params.set('floor', roomFloorFilter);
        if (roomStatusFilter) params.set('status', roomStatusFilter);
        if (roomTypeFilter) params.set('type', roomTypeFilter);
        if (includeArchived) params.set('includeArchived', 'true');

        const res = (await axiosClient.get(`${API_ENDPOINTS.ROOMS.LIST}?${params.toString()}`)) as unknown as ApiEnvelope<RoomItem[]>;
        if (currentSeq !== roomsReqSeqRef.current || !isMountedRef.current) return;

        const list = Array.isArray(res?.data) ? res.data : [];
        const meta: PaginationMeta = res?.pagination || {
          page: targetPage,
          limit: roomsPagination.limit,
          total: list.length,
          totalPages: 1,
        };
        setRooms(list);
        setRoomsPagination(meta);
      } catch (err: unknown) {
        if (currentSeq !== roomsReqSeqRef.current || !isMountedRef.current) return;
        setRoomsError(parseErrorMessage(err, 'Không thể tải danh mục căn hộ.'));
        setRooms([]);
      } finally {
        if (currentSeq === roomsReqSeqRef.current && isMountedRef.current) setRoomsLoading(false);
      }
    },
    [roomSearchDebounced, roomFloorFilter, roomStatusFilter, roomTypeFilter, includeArchived, roomsPagination.limit]
  );

  const fetchResidents = useCallback(
    async (targetPage = 1) => {
      const currentSeq = ++residentsReqSeqRef.current;
      setResidentsLoading(true);
      setResidentsError('');
      try {
        const params = new URLSearchParams();
        params.set('page', String(targetPage));
        params.set('limit', String(residentsPagination.limit));
        if (residentSearchDebounced.trim()) params.set('search', residentSearchDebounced.trim());
        if (residentRoomFilter) params.set('roomId', residentRoomFilter);
        if (residentApprovedFilter) params.set('isApproved', residentApprovedFilter);
        if (residentActiveFilter) params.set('isActive', residentActiveFilter);

        const res = (await axiosClient.get(`${API_ENDPOINTS.AUTH.RESIDENTS}?${params.toString()}`)) as unknown as ApiEnvelope<ResidentItem[]>;
        if (currentSeq !== residentsReqSeqRef.current || !isMountedRef.current) return;

        const list = Array.isArray(res?.data) ? res.data : [];
        const meta: PaginationMeta = res?.pagination || {
          page: targetPage,
          limit: residentsPagination.limit,
          total: list.length,
          totalPages: 1,
        };
        setResidents(list);
        setResidentsPagination(meta);
      } catch (err: unknown) {
        if (currentSeq !== residentsReqSeqRef.current || !isMountedRef.current) return;
        setResidentsError(parseErrorMessage(err, 'Không thể tải danh sách cư dân.'));
        setResidents([]);
      } finally {
        if (currentSeq === residentsReqSeqRef.current && isMountedRef.current) setResidentsLoading(false);
      }
    },
    [residentSearchDebounced, residentRoomFilter, residentApprovedFilter, residentActiveFilter, residentsPagination.limit]
  );

  useEffect(() => {
    void fetchRooms(1);
  }, [fetchRooms]);

  useEffect(() => {
    void fetchResidents(1);
  }, [fetchResidents]);

  useEffect(() => {
    void fetchOverviewStats();
  }, [fetchOverviewStats]);

  const handleOpenCreateRoomModal = () => {
    setEditingRoom(null);
    setRoomFormData({
      roomNumber: '',
      floor: '1',
      area: '65',
      type: 'TWO_BEDROOM',
      status: 'VACANT',
    });
    setRoomFormError('');
    setRoomFormSuccess('');
    setIsRoomModalOpen(true);
  };

  const handleOpenEditRoomModal = (room: RoomItem) => {
    setEditingRoom(room);
    setRoomFormData({
      roomNumber: room.roomNumber,
      floor: String(room.floor),
      area: String(room.area),
      type: room.type || 'TWO_BEDROOM',
      status: room.status,
    });
    setRoomFormError('');
    setRoomFormSuccess('');
    setIsRoomModalOpen(true);
  };

  const handleSubmitRoomForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (roomFormSubmitting) return;
    setRoomFormError('');
    setRoomFormSuccess('');

    const roomNumber = roomFormData.roomNumber.trim();
    const floorNum = parseInt(roomFormData.floor, 10);
    const areaNum = parseFloat(roomFormData.area);
    if (!roomNumber) return setRoomFormError('Vui lòng nhập số căn hộ.');
    if (Number.isNaN(floorNum) || floorNum <= 0) return setRoomFormError('Tầng phải là số nguyên dương.');
    if (Number.isNaN(areaNum) || areaNum <= 0) return setRoomFormError('Diện tích phải lớn hơn 0 m².');

    setRoomFormSubmitting(true);
    try {
      if (editingRoom) {
        await axiosClient.put(API_ENDPOINTS.ROOMS.UPDATE(editingRoom.id), {
          roomNumber,
          floor: floorNum,
          area: areaNum,
          type: roomFormData.type,
          status: roomFormData.status,
        });
        setRoomFormSuccess(`Cập nhật căn hộ [${roomNumber}] thành công!`);
      } else {
        await axiosClient.post(API_ENDPOINTS.ROOMS.CREATE, {
          roomNumber,
          floor: floorNum,
          area: areaNum,
          type: roomFormData.type,
          status: roomFormData.status === 'OCCUPIED' ? 'VACANT' : roomFormData.status,
        });
        setRoomFormSuccess(`Tạo căn hộ [${roomNumber}] thành công!`);
      }

      if (!isMountedRef.current) return;
      await Promise.all([fetchRooms(editingRoom ? roomsPagination.page : 1), fetchOverviewStats()]);
      clearTimerRef(roomCloseTimerRef);
      roomCloseTimerRef.current = setTimeout(() => {
        roomCloseTimerRef.current = null;
        if (isMountedRef.current) {
          setIsRoomModalOpen(false);
          setRoomFormSuccess('');
        }
      }, 650);
    } catch (err: unknown) {
      if (isMountedRef.current) setRoomFormError(parseErrorMessage(err, 'Không thể lưu thông tin căn hộ.'));
    } finally {
      if (isMountedRef.current) setRoomFormSubmitting(false);
    }
  };

  const handleConfirmArchiveRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!archiveTargetRoom || archiveSubmitting) return;
    if (archiveReason.trim().length < 5) {
      setArchiveError('Vui lòng nhập lý do lưu trữ tối thiểu 5 ký tự.');
      return;
    }
    setArchiveSubmitting(true);
    setArchiveError('');
    try {
      await axiosClient.post(API_ENDPOINTS.ROOMS.ARCHIVE(archiveTargetRoom.id), { reason: archiveReason.trim() });
      setActionNotice({ type: 'success', text: `Đã lưu trữ mềm căn hộ ${archiveTargetRoom.roomNumber}.` });
      setArchiveTargetRoom(null);
      setArchiveReason('');
      await Promise.all([fetchRooms(roomsPagination.page), fetchOverviewStats()]);
    } catch (err: unknown) {
      setArchiveError(parseErrorMessage(err, 'Không thể lưu trữ căn hộ.'));
    } finally {
      setArchiveSubmitting(false);
    }
  };

  const handleRestoreRoom = async (room: RoomItem) => {
    setActionNotice(null);
    try {
      await axiosClient.post(API_ENDPOINTS.ROOMS.RESTORE(room.id), { reason: 'Khôi phục vận hành căn hộ' });
      setActionNotice({ type: 'success', text: `Đã khôi phục căn hộ ${room.roomNumber}.` });
      await Promise.all([fetchRooms(roomsPagination.page), fetchOverviewStats()]);
    } catch (err: unknown) {
      setActionNotice({ type: 'error', text: parseErrorMessage(err, 'Không thể khôi phục căn hộ.') });
    }
  };

  const handleOpenAssignModal = async (resident: ResidentItem) => {
    setAssigningResident(resident);
    setSelectedAssignRoomId(resident.roomId ? String(resident.roomId) : '');
    setAssignError('');
    setAssignSuccess('');
    setAssignRoomsWarning('');
    setIsAssignModalOpen(true);
    setAssignLoadingRooms(true);
    try {
      const fetched = await fetchAllPaginatedItems<RoomItem>(API_ENDPOINTS.ROOMS.LIST);
      if (isMountedRef.current) {
        setAssignRoomsList(fetched.items.length > 0 ? fetched.items : rooms.filter((r) => !r.isArchived));
        setAssignRoomsWarning(
          fetched.truncated && !fetched.aborted ? formatPaginationWarning('căn hộ gán phòng', fetched) : ''
        );
      }
    } catch {
      if (isMountedRef.current) setAssignRoomsList(rooms.filter((r) => !r.isArchived));
    } finally {
      if (isMountedRef.current) setAssignLoadingRooms(false);
    }
  };

  const handleSubmitAssignRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assigningResident || assignSubmitting) return;
    if (!selectedAssignRoomId) return setAssignError('Vui lòng chọn căn hộ.');

    const targetRoomId = Number(selectedAssignRoomId);
    const targetRoom = assignRoomsList.find((r) => r.id === targetRoomId);
    if (targetRoom) {
      const check = validateRoomForAssignment(targetRoom);
      if (!check.canAssign) return setAssignError(check.reason || 'Căn hộ không hợp lệ.');
    }

    setAssignSubmitting(true);
    setAssignError('');
    setAssignSuccess('');
    try {
      await axiosClient.put(API_ENDPOINTS.AUTH.ASSIGN_ROOM(assigningResident.id), { roomId: targetRoomId });
      if (isMountedRef.current) {
        setAssignSuccess(`Gán căn hộ thành công cho ${assigningResident.fullName}`);
        await Promise.all([fetchResidents(residentsPagination.page), fetchRooms(roomsPagination.page), fetchOverviewStats()]);
        clearTimerRef(assignCloseTimerRef);
        assignCloseTimerRef.current = setTimeout(() => {
          assignCloseTimerRef.current = null;
          if (isMountedRef.current) {
            setIsAssignModalOpen(false);
            setAssignSuccess('');
            setAssigningResident(null);
          }
        }, 700);
      }
    } catch (err: unknown) {
      if (isMountedRef.current) setAssignError(parseErrorMessage(err, 'Lỗi khi gán căn hộ.'));
    } finally {
      if (isMountedRef.current) setAssignSubmitting(false);
    }
  };

  const handleExecuteMoveOut = async () => {
    if (!residentMoveOutTarget || residentMoveOutLoading) return;
    setResidentMoveOutLoading(true);
    setActionNotice(null);
    try {
      await axiosClient.put(API_ENDPOINTS.AUTH.ASSIGN_ROOM(residentMoveOutTarget.id), { roomId: null });
      setActionNotice({ type: 'success', text: `Đã gỡ cư dân ${residentMoveOutTarget.fullName} khỏi căn hộ.` });
      setResidentMoveOutTarget(null);
      await Promise.all([fetchResidents(residentsPagination.page), fetchRooms(roomsPagination.page), fetchOverviewStats()]);
    } catch (err: unknown) {
      setResidentMoveOutTarget(null);
      setActionNotice({ type: 'error', text: parseErrorMessage(err, 'Không thể gỡ cư dân khỏi căn hộ.') });
    } finally {
      setResidentMoveOutLoading(false);
    }
  };

  const handleExecuteApprove = async () => {
    if (!residentApproveTarget || residentApproveLoading) return;
    setResidentApproveLoading(true);
    setActionNotice(null);
    try {
      await axiosClient.put(API_ENDPOINTS.AUTH.APPROVE_RESIDENT(residentApproveTarget.id));
      setActionNotice({ type: 'success', text: `Đã phê duyệt cư dân ${residentApproveTarget.fullName}.` });
      setResidentApproveTarget(null);
      await Promise.all([fetchResidents(residentsPagination.page), fetchRooms(roomsPagination.page), fetchOverviewStats()]);
    } catch (err: unknown) {
      setResidentApproveTarget(null);
      setActionNotice({ type: 'error', text: parseErrorMessage(err, 'Không thể phê duyệt cư dân.') });
    } finally {
      setResidentApproveLoading(false);
    }
  };

  const handleExecuteRevoke = async () => {
    if (!residentRevokeTarget || residentRevokeLoading) return;
    setResidentRevokeLoading(true);
    setActionNotice(null);
    try {
      await axiosClient.put(API_ENDPOINTS.AUTH.REVOKE_RESIDENT(residentRevokeTarget.id));
      setActionNotice({ type: 'success', text: `Đã thu hồi phê duyệt cư dân ${residentRevokeTarget.fullName}.` });
      setResidentRevokeTarget(null);
      await Promise.all([fetchResidents(residentsPagination.page), fetchRooms(roomsPagination.page), fetchOverviewStats()]);
    } catch (err: unknown) {
      setResidentRevokeTarget(null);
      setActionNotice({ type: 'error', text: parseErrorMessage(err, 'Không thể thu hồi phê duyệt.') });
    } finally {
      setResidentRevokeLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="blue"
        eyebrow="Vận hành tòa nhà"
        title="Quản Lý Căn Hộ & Cư Dân"
        description="Quản lý vòng đời căn hộ, lưu trữ mềm, phê duyệt/thu hồi cư dân và đồng bộ tình trạng cư trú."
      />

      {actionNotice && (
        <AlertBanner type={actionNotice.type} message={actionNotice.text} onClose={() => setActionNotice(null)} />
      )}

      <ResidentsOverviewStats stats={stats} />
      {statsError && <AlertBanner type="warning" message={statsError} />}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('ROOMS')}
          className={`flex items-center gap-2 py-2.5 px-5 text-sm font-bold rounded-t-xl border-b-2 transition-all min-h-[44px] ${
            activeTab === 'ROOMS'
              ? 'border-blue-600 text-blue-700 bg-blue-50/80'
              : 'border-transparent text-slate-600 hover:text-blue-700 hover:bg-blue-50/40'
          }`}
        >
          <span>Danh mục Căn hộ ({roomsPagination.total})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('RESIDENTS')}
          className={`flex items-center gap-2 py-2.5 px-5 text-sm font-bold rounded-t-xl border-b-2 transition-all min-h-[44px] ${
            activeTab === 'RESIDENTS'
              ? 'border-cyan-600 text-cyan-800 bg-cyan-50/80'
              : 'border-transparent text-slate-600 hover:text-cyan-800 hover:bg-cyan-50/40'
          }`}
        >
          <span>Cư dân Tòa nhà ({residentsPagination.total})</span>
        </button>
      </div>

      {activeTab === 'ROOMS' && (
        <RoomsTabSection
          rooms={rooms}
          roomsLoading={roomsLoading}
          roomsError={roomsError}
          roomsPagination={roomsPagination}
          roomSearchInput={roomSearchInput}
          setRoomSearchInput={setRoomSearchInput}
          roomFloorFilter={roomFloorFilter}
          setRoomFloorFilter={setRoomFloorFilter}
          roomStatusFilter={roomStatusFilter}
          setRoomStatusFilter={setRoomStatusFilter}
          roomTypeFilter={roomTypeFilter}
          setRoomTypeFilter={setRoomTypeFilter}
          includeArchived={includeArchived}
          setIncludeArchived={setIncludeArchived}
          canCreate={canCreateRoom}
          canUpdate={canUpdateRoom}
          canArchive={canArchiveRoom}
          canRestore={canRestoreRoom}
          onResetFilters={() => {
            setRoomSearchInput('');
            setRoomFloorFilter('');
            setRoomStatusFilter('');
            setRoomTypeFilter('');
            setIncludeArchived(false);
          }}
          onOpenCreateRoom={handleOpenCreateRoomModal}
          onOpenEditRoom={handleOpenEditRoomModal}
          onRequestArchiveRoom={(r) => {
            setArchiveTargetRoom(r);
            setArchiveReason('');
            setArchiveError('');
          }}
          onRequestRestoreRoom={(r) => void handleRestoreRoom(r)}
          onPageChange={(page) => void fetchRooms(page)}
        />
      )}

      {activeTab === 'RESIDENTS' && (
        <ResidentsTabSection
          residents={residents}
          residentsLoading={residentsLoading}
          residentsError={residentsError}
          residentsPagination={residentsPagination}
          residentSearchInput={residentSearchInput}
          setResidentSearchInput={setResidentSearchInput}
          residentRoomFilter={residentRoomFilter}
          residentApprovedFilter={residentApprovedFilter}
          setResidentApprovedFilter={setResidentApprovedFilter}
          residentActiveFilter={residentActiveFilter}
          setResidentActiveFilter={setResidentActiveFilter}
          canApprove={canApproveResident}
          canRevoke={canRevokeResident}
          canAssignRoom={canAssignRoom}
          onResetFilters={() => {
            setResidentSearchInput('');
            setResidentRoomFilter('');
            setResidentApprovedFilter('');
            setResidentActiveFilter('');
          }}
          onOpenAssignModal={handleOpenAssignModal}
          onRequestApprove={(r) => setResidentApproveTarget(r)}
          onRequestRevoke={(r) => setResidentRevokeTarget(r)}
          onRequestMoveOut={(r) => setResidentMoveOutTarget(r)}
          onPageChange={(page) => void fetchResidents(page)}
        />
      )}

      <RoomFormModal
        isOpen={isRoomModalOpen}
        editingRoom={editingRoom}
        formData={roomFormData}
        setFormData={setRoomFormData}
        submitting={roomFormSubmitting}
        error={roomFormError}
        success={roomFormSuccess}
        onClose={() => {
          clearTimerRef(roomCloseTimerRef);
          setIsRoomModalOpen(false);
        }}
        onSubmit={handleSubmitRoomForm}
      />

      <Modal
        isOpen={archiveTargetRoom !== null}
        onClose={() => !archiveSubmitting && setArchiveTargetRoom(null)}
        title={`Lưu Trữ Mềm Căn Hộ ${archiveTargetRoom?.roomNumber || ''}`}
        description="Căn hộ đã lưu trữ sẽ không thể gán cư dân, đăng ký xe hoặc lập hóa đơn mới."
      >
        <form onSubmit={handleConfirmArchiveRoom} className="space-y-4">
          {archiveError && <AlertBanner type="error" message={archiveError} />}
          <div>
            <label className="block text-xs font-bold uppercase text-slate-600 mb-1">
              Lý do lưu trữ <span className="text-rose-500">*</span>
            </label>
            <textarea
              required
              minLength={5}
              rows={3}
              value={archiveReason}
              onChange={(e) => setArchiveReason(e.target.value)}
              placeholder="Ví dụ: Cải tạo mặt bằng kỹ thuật dài hạn..."
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setArchiveTargetRoom(null)} disabled={archiveSubmitting}>
              Hủy
            </Button>
            <Button variant="danger" type="submit" isLoading={archiveSubmitting}>
              Xác nhận lưu trữ
            </Button>
          </div>
        </form>
      </Modal>

      <AssignRoomModal
        isOpen={isAssignModalOpen}
        resident={assigningResident}
        roomsList={assignRoomsList}
        loadingRooms={assignLoadingRooms}
        selectedRoomId={selectedAssignRoomId}
        onChangeRoomId={setSelectedAssignRoomId}
        submitting={assignSubmitting}
        error={assignError}
        roomsWarning={assignRoomsWarning}
        success={assignSuccess}
        onClose={() => {
          clearTimerRef(assignCloseTimerRef);
          setIsAssignModalOpen(false);
        }}
        onSubmit={handleSubmitAssignRoom}
      />

      {residentApproveTarget && (
        <ConfirmDialog
          isOpen={true}
          onClose={() => !residentApproveLoading && setResidentApproveTarget(null)}
          onConfirm={handleExecuteApprove}
          title="Xác Nhận Phê Duyệt Cư Dân"
          message={`Phê duyệt tài khoản [${residentApproveTarget.fullName}] vào căn hộ ${residentApproveTarget.room?.roomNumber || residentApproveTarget.roomId || ''}?`}
          confirmLabel="Phê duyệt"
          confirmVariant="primary"
          isLoading={residentApproveLoading}
        />
      )}

      {residentRevokeTarget && (
        <ConfirmDialog
          isOpen={true}
          onClose={() => !residentRevokeLoading && setResidentRevokeTarget(null)}
          onConfirm={handleExecuteRevoke}
          title="Xác Nhận Thu Hồi Phê Duyệt"
          message={`Thu hồi phê duyệt sẽ vô hiệu hóa toàn bộ phiên đăng nhập hiện tại của [${residentRevokeTarget.fullName}] và đồng bộ lại trạng thái phòng.`}
          confirmLabel="Thu hồi duyệt"
          confirmVariant="danger"
          isLoading={residentRevokeLoading}
        />
      )}

      {residentMoveOutTarget && (
        <ConfirmDialog
          isOpen={true}
          onClose={() => !residentMoveOutLoading && setResidentMoveOutTarget(null)}
          onConfirm={handleExecuteMoveOut}
          title="Xác Nhận Gỡ Cư Dân Khỏi Căn Hộ"
          message={`Cư dân [${residentMoveOutTarget.fullName}] sẽ được gỡ khỏi căn hộ hiện tại. Nếu căn hộ không còn cư dân hoặc thành viên hộ nào khác, trạng thái phòng sẽ chuyển về Phòng trống.`}
          confirmLabel="Xác nhận gỡ phòng"
          confirmVariant="danger"
          isLoading={residentMoveOutLoading}
        />
      )}
    </div>
  );
};
