// =========================================================================
// SHARED ROOM OCCUPANCY SERVICE (Prompt 5/10 — DEF-12 & Household Sync)
// Định nghĩa thống nhất:
//   - residentCount: role=RESIDENT AND isActive=true AND isApproved=true AND roomId=target
//   - householdMemberCount: HouseholdMember.status = APPROVED AND roomId=target
//   - occupantCount: residentCount + householdMemberCount không liên kết trùng với residentCount
// Bất biến:
//   - Khóa nhiều Room theo ID tăng dần để triệt tiêu deadlock.
//   - KHÔNG tự ghi đè Room.status = MAINTENANCE hoặc Room.isArchived = true.
// =========================================================================

import { HouseholdMemberStatus, Role, RoomStatus } from '@prisma/client';

export interface LockedRoomRow {
  id: number;
  status: RoomStatus;
  isArchived: boolean;
  roomNumber: string;
}

export interface RoomOccupancySnapshot {
  roomId: number;
  residentCount: number;
  householdMemberCount: number;
  occupantCount: number;
  status: RoomStatus;
  isArchived: boolean;
  changed: boolean;
}

/**
 * Khóa danh sách Room theo thứ tự ID tăng dần (SELECT ... FOR UPDATE) để tránh deadlock.
 */
export async function lockRoomsInOrderTx(tx: any, roomIds: Array<number | null | undefined>): Promise<number[]> {
  const uniqueSorted = Array.from(
    new Set(
      roomIds.filter((id): id is number => typeof id === 'number' && Number.isInteger(id) && id > 0)
    )
  ).sort((a, b) => a - b);

  if (typeof tx?.$queryRaw === 'function') {
    for (const rid of uniqueSorted) {
      await tx.$queryRaw`SELECT id, status, "isArchived", "roomNumber" FROM "Room" WHERE id = ${rid} FOR UPDATE`;
    }
  }

  return uniqueSorted;
}

/**
 * Đếm cư dân đang cư trú thực tế (deduplicated giữa User RESIDENT active+approved và HouseholdMember APPROVED).
 */
export async function countRoomOccupantsTx(
  tx: any,
  roomId: number
): Promise<{ residentCount: number; householdMemberCount: number; occupantCount: number }> {
  const activeApprovedUsers = await tx.user.findMany({
    where: {
      roomId,
      role: Role.RESIDENT,
      isActive: true,
      isApproved: true,
    },
    select: { id: true },
  });
  const activeUserIds = new Set<number>(activeApprovedUsers.map((u: { id: number }) => u.id));
  const residentCount = activeUserIds.size;

  let householdMemberCount = 0;
  let independentMemberCount = 0;
  if (typeof tx?.householdMember?.findMany === 'function') {
    const approvedMembers = await tx.householdMember.findMany({
      where: {
        roomId,
        status: HouseholdMemberStatus.APPROVED,
      },
      select: { id: true, linkedUserId: true },
    });
    householdMemberCount = approvedMembers.length;
    for (const member of approvedMembers) {
      if (!member.linkedUserId || !activeUserIds.has(member.linkedUserId)) {
        independentMemberCount++;
      }
    }
  }

  return {
    residentCount,
    householdMemberCount,
    occupantCount: residentCount + independentMemberCount,
  };
}

/**
 * Tính lại và đồng bộ Room.status trong transaction hiện tại (có FOR UPDATE).
 * - Không bao giờ ghi đè trạng thái MAINTENANCE hoặc phòng đang isArchived=true.
 */
export async function recomputeRoomOccupancyTx(
  tx: any,
  roomId: number,
  options?: { alreadyLocked?: boolean }
): Promise<RoomOccupancySnapshot | null> {
  if (!options?.alreadyLocked) {
    await lockRoomsInOrderTx(tx, [roomId]);
  }

  const room = await tx.room.findUnique({
    where: { id: roomId },
    select: { id: true, status: true, isArchived: true },
  });
  if (!room) return null;

  const { residentCount, householdMemberCount, occupantCount } = await countRoomOccupantsTx(tx, roomId);
  const currentStatus: RoomStatus = room.status;
  const isArchived = Boolean(room.isArchived);

  if (isArchived || currentStatus === RoomStatus.MAINTENANCE) {
    return {
      roomId,
      residentCount,
      householdMemberCount,
      occupantCount,
      status: currentStatus,
      isArchived,
      changed: false,
    };
  }

  const nextStatus: RoomStatus = occupantCount > 0 ? RoomStatus.OCCUPIED : RoomStatus.VACANT;
  if (nextStatus !== currentStatus) {
    await tx.room.update({
      where: { id: roomId },
      data: { status: nextStatus },
    });
    return {
      roomId,
      residentCount,
      householdMemberCount,
      occupantCount,
      status: nextStatus,
      isArchived,
      changed: true,
    };
  }

  return {
    roomId,
    residentCount,
    householdMemberCount,
    occupantCount,
    status: currentStatus,
    isArchived,
    changed: false,
  };
}

/**
 * Tính thống kê occupancy cho một danh sách phòng (dùng cho GET /api/rooms để không N+1).
 */
export async function computeBatchRoomOccupancies(
  db: any,
  roomIds: number[]
): Promise<Map<number, { residentCount: number; householdMemberCount: number; occupantCount: number }>> {
  const result = new Map<number, { residentCount: number; householdMemberCount: number; occupantCount: number }>();
  if (roomIds.length === 0) return result;

  for (const rid of roomIds) {
    result.set(rid, { residentCount: 0, householdMemberCount: 0, occupantCount: 0 });
  }

  const [activeUsers, approvedMembers] = await Promise.all([
    db.user.findMany({
      where: {
        roomId: { in: roomIds },
        role: Role.RESIDENT,
        isActive: true,
        isApproved: true,
      },
      select: { id: true, roomId: true },
    }),
    typeof db?.householdMember?.findMany === 'function'
      ? db.householdMember.findMany({
          where: {
            roomId: { in: roomIds },
            status: HouseholdMemberStatus.APPROVED,
          },
          select: { id: true, roomId: true, linkedUserId: true },
        })
      : Promise.resolve([]),
  ]);

  const userIdsByRoom = new Map<number, Set<number>>();
  for (const u of activeUsers) {
    if (!u.roomId) continue;
    let set = userIdsByRoom.get(u.roomId);
    if (!set) {
      set = new Set<number>();
      userIdsByRoom.set(u.roomId, set);
    }
    set.add(u.id);
  }

  const memberCountByRoom = new Map<number, number>();
  const independentCountByRoom = new Map<number, number>();
  for (const m of approvedMembers) {
    memberCountByRoom.set(m.roomId, (memberCountByRoom.get(m.roomId) || 0) + 1);
    const activeSet = userIdsByRoom.get(m.roomId);
    if (!m.linkedUserId || !activeSet || !activeSet.has(m.linkedUserId)) {
      independentCountByRoom.set(m.roomId, (independentCountByRoom.get(m.roomId) || 0) + 1);
    }
  }

  for (const rid of roomIds) {
    const residentCount = userIdsByRoom.get(rid)?.size || 0;
    const householdMemberCount = memberCountByRoom.get(rid) || 0;
    const independentCount = independentCountByRoom.get(rid) || 0;
    result.set(rid, {
      residentCount,
      householdMemberCount,
      occupantCount: residentCount + independentCount,
    });
  }

  return result;
}
