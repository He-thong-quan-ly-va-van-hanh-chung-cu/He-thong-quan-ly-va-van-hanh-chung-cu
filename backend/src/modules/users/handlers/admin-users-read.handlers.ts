import { Request, Response } from 'express';
import { Role, StaffDepartment } from '@prisma/client';
import prisma from '../../../database/prisma';
import { sanitizeForLog } from '../../../common/middleware/error-handler';
import { hasRequestPermission } from '../../../common/middleware/auth';
import { validateAdminUsersQuery } from '../users.validator';

/**
 * GET /api/admin/users/summary
 * Thống kê hệ thống tài khoản, nhân sự theo phòng ban và cảnh báo UNASSIGNED
 */
export async function getAdminUsersSummaryHandler(_req: Request, res: Response) {
  try {
    const [
      totalUsers,
      activeUsers,
      inactiveUsers,
      adminCount,
      staffCount,
      bqtCount,
      residentCount,
      pendingResidents,
      unassignedStaffCount,
      deptCountsRaw,
      recentUsers,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { isActive: true } }),
      prisma.user.count({ where: { isActive: false } }),
      prisma.user.count({ where: { role: Role.ADMIN } }),
      prisma.user.count({ where: { role: Role.STAFF } }),
      prisma.user.count({ where: { role: Role.BQT } }),
      prisma.user.count({ where: { role: Role.RESIDENT } }),
      prisma.user.count({ where: { role: Role.RESIDENT, isApproved: false } }),
      prisma.user.count({ where: { role: Role.STAFF, department: StaffDepartment.UNASSIGNED } }),
      typeof (prisma.user as any).groupBy === 'function'
        ? prisma.user.groupBy({
            by: ['department'],
            where: { role: Role.STAFF },
            _count: { _all: true },
          })
        : Promise.resolve([]),
      prisma.user.findMany({
        take: 5,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          username: true,
          fullName: true,
          role: true,
          department: true,
          isActive: true,
          isApproved: true,
          createdAt: true,
        },
      }),
    ]);

    const byDepartment: Record<string, number> = {
      RECEPTION: 0,
      TECHNICAL: 0,
      SECURITY: 0,
      ACCOUNTING: 0,
      OPERATIONS: 0,
      OTHER: 0,
      UNASSIGNED: unassignedStaffCount,
    };
    if (Array.isArray(deptCountsRaw)) {
      for (const row of deptCountsRaw) {
        if (row?.department) {
          byDepartment[row.department] = row._count?._all ?? 0;
        }
      }
    }

    return res.status(200).json({
      success: true,
      data: {
        totalUsers,
        activeUsers,
        inactiveUsers,
        byRole: {
          ADMIN: adminCount,
          STAFF: staffCount,
          BQT: bqtCount,
          RESIDENT: residentCount,
        },
        byDepartment,
        unassignedStaffCount,
        pendingResidents,
        recentUsers,
      },
      message: 'Lấy thống kê hệ thống tài khoản thành công.',
    });
  } catch (error: any) {
    console.error('[Admin Users Error - GET /summary]:', sanitizeForLog(String(error?.message || 'Unknown error')));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi tải thống kê hệ thống.',
    });
  }
}

/**
 * GET /api/admin/users
 * - Có users.view: xem danh sách tài khoản hệ thống (lọc theo role / department / isActive / search).
 * - Chỉ có tickets.assign / staff.view (không có users.view): chỉ xem nhân viên STAFF TECHNICAL hoặc nhân sự phòng ban cơ bản.
 */
export async function listAdminUsersHandler(req: Request, res: Response) {
  try {
    const currentUser = req.user!;
    const validation = validateAdminUsersQuery(req.query);

    if (!validation.isValid || !validation.parsed) {
      return res.status(400).json({
        success: false,
        data: null,
        message: validation.errors.join('; '),
      });
    }

    const { role, department, isActive, page, limit, search } = validation.parsed;
    const canViewAllUsers = hasRequestPermission(currentUser, 'users.view');
    const canAssignTickets = hasRequestPermission(currentUser, 'tickets.assign');

    const whereCondition: any = {};
    if (!canViewAllUsers) {
      whereCondition.role = Role.STAFF;
      whereCondition.isActive = true;
      if (canAssignTickets && (!department || department === StaffDepartment.TECHNICAL)) {
        whereCondition.department = StaffDepartment.TECHNICAL;
      } else if (currentUser.department && currentUser.department !== StaffDepartment.UNASSIGNED) {
        whereCondition.department = currentUser.department;
      } else {
        whereCondition.id = currentUser.id;
      }
    } else {
      if (isActive !== undefined) {
        whereCondition.isActive = isActive;
      }
      if (role) {
        whereCondition.role = role;
      } else if (department) {
        whereCondition.role = Role.STAFF;
      } else if (isActive !== false) {
        whereCondition.role = { in: [Role.ADMIN, Role.STAFF, Role.BQT] };
      }
      if (department) {
        whereCondition.department = department;
      }
    }

    const canViewResidentContact = hasRequestPermission(req.user, 'residents.view_contact');

    if (search) {
      const normalizedSearch = search
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/gi, 'd')
        .toLowerCase()
        .trim();

      const orConditions: any[] = [
        { fullName: { contains: search, mode: 'insensitive' } },
        { username: { contains: search, mode: 'insensitive' } },
        { room: { is: { roomNumber: { contains: search, mode: 'insensitive' } } } },
      ];
      if (canViewResidentContact) {
        orConditions.push({ phone: { contains: search } });
        orConditions.push({ email: { contains: search, mode: 'insensitive' } });
      }

      const roomMatch = normalizedSearch.match(/^(?:phong|p\.?)\s*([a-z0-9-]+)$/);
      if (roomMatch) {
        orConditions.push({ room: { is: { roomNumber: { contains: roomMatch[1], mode: 'insensitive' } } } });
      }

      const floorMatch = normalizedSearch.match(/^(?:tang|floor|f|t)\s*(\d{1,3})$/);
      if (floorMatch) {
        const parsedFloor = parseInt(floorMatch[1], 10);
        if (Number.isInteger(parsedFloor) && parsedFloor >= 0 && parsedFloor <= 999) {
          orConditions.push({ room: { is: { floor: parsedFloor } } });
        }
      } else if (/^\d{1,2}$/.test(normalizedSearch)) {
        const parsedFloor = parseInt(normalizedSearch, 10);
        if (Number.isInteger(parsedFloor) && parsedFloor >= 0 && parsedFloor <= 99) {
          orConditions.push({ room: { is: { floor: parsedFloor } } });
        }
      }

      whereCondition.OR = orConditions;
    }

    const skip = (page - 1) * limit;

    const [total, users] = await Promise.all([
      prisma.user.count({ where: whereCondition }),
      prisma.user.findMany({
        where: whereCondition,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          username: true,
          fullName: true,
          phone: true,
          email: true,
          role: true,
          department: true,
          roomId: true,
          isApproved: true,
          isActive: true,
          mustChangePassword: true,
          lastLoginAt: true,
          createdAt: true,
          room: {
            select: {
              id: true,
              roomNumber: true,
              floor: true,
            },
          },
          staffProfile: {
            select: {
              employeeCode: true,
              jobTitle: true,
              internalPhone: true,
              joinedAt: true,
              note: true,
            },
          },
        },
      }),
    ]);

    const projectedUsers = canViewResidentContact
      ? users
      : users.map((u: any) => {
          if (u.role === Role.RESIDENT) {
            const { phone: _p, email: _e, ...rest } = u;
            return rest;
          }
          return u;
        });

    const totalPages = Math.ceil(total / limit) || 1;

    return res.status(200).json({
      success: true,
      data: projectedUsers,
      message: 'Lấy danh sách tài khoản thành công.',
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
    });
  } catch (error: any) {
    console.error(
      '[Admin Users Error - GET /]:',
      sanitizeForLog(String(error?.message || 'Unknown error'))
    );
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi lấy danh sách tài khoản.',
    });
  }
}
