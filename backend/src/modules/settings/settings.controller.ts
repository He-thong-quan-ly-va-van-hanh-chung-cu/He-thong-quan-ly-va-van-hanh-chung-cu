// =========================================================================
// BUILDING CONFIG ROUTER (/api/settings/building)
// =========================================================================

import { Router, Request, Response } from 'express';
import { AuditSeverity, Prisma } from '@prisma/client';
import prisma from '../../database/prisma';
import { extractUser, requireAuth, requirePermissions } from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { sensitiveActionRateLimiter } from '../../common/middleware/rate-limit';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import {
  getOrCreateBuildingConfig,
  mergeApprovalThresholds,
  sanitizePublicBuildingConfig,
  validateBuildingConfigInput,
} from './settings.service';

const router = Router();

router.use(extractUser);

// GET /api/settings/building/public — Thông tin công khai tòa nhà cho người dùng đã đăng nhập
router.get('/public', requireAuth, async (req: Request, res: Response) => {
  try {
    const config = await getOrCreateBuildingConfig();
    return res.status(200).json({
      success: true,
      data: sanitizePublicBuildingConfig(config, req.user!),
      message: 'Lấy thông tin tòa nhà thành công.',
    });
  } catch (error: any) {
    console.error('[Settings Error - GET /public]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi lấy thông tin tòa nhà.',
    });
  }
});

// GET /api/settings/building — Xem đầy đủ cấu hình tòa nhà (ADMIN/BQT có settings.view)
router.get('/', requirePermissions('settings.view'), async (_req: Request, res: Response) => {
  try {
    const config = await getOrCreateBuildingConfig();
    return res.status(200).json({
      success: true,
      data: config,
      message: 'Lấy cấu hình tòa nhà thành công.',
    });
  } catch (error: any) {
    console.error('[Settings Error - GET /]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi lấy cấu hình tòa nhà.',
    });
  }
});

// PUT /api/settings/building — Cập nhật cấu hình tòa nhà (chỉ người có settings.manage_settings)
router.put(
  '/',
  requirePermissions('settings.manage_settings'),
  sensitiveActionRateLimiter,
  async (req: Request, res: Response) => {
    try {
      const validation = validateBuildingConfigInput(req.body);
      if (!validation.isValid || !validation.parsed) {
        return res.status(400).json({
          success: false,
          data: null,
          message: validation.errors.join('; '),
        });
      }

      const parsed = validation.parsed;
      const changedSensitive =
        parsed.bankId !== undefined ||
        parsed.bankAccountNo !== undefined ||
        parsed.bankAccountName !== undefined ||
        parsed.approvalThresholds !== undefined ||
        parsed.allowPartialPayment !== undefined ||
        parsed.allowBillingNonOccupiedRooms !== undefined;

      const auditCtx = buildAuditContextFromRequest(req);
      const updated = await prisma.$transaction(async (tx) => {
        if (typeof (tx as any).$queryRaw === 'function') {
          await tx.$queryRaw`SELECT id FROM "BuildingConfig" WHERE id = 1 FOR UPDATE`;
        }
        const before = await getOrCreateBuildingConfig(tx);
        const mergedThresholds =
          parsed.approvalThresholds !== undefined
            ? mergeApprovalThresholds(before.approvalThresholds, parsed.approvalThresholds)
            : undefined;

        const nextConfig = await tx.buildingConfig.update({
          where: { id: 1 },
          data: {
            ...(parsed.buildingName !== undefined ? { buildingName: parsed.buildingName } : {}),
            ...(parsed.address !== undefined ? { address: parsed.address } : {}),
            ...(parsed.logoUrl !== undefined ? { logoUrl: parsed.logoUrl } : {}),
            ...(parsed.workingHours !== undefined ? { workingHours: parsed.workingHours } : {}),
            ...(parsed.contactPhone !== undefined ? { contactPhone: parsed.contactPhone } : {}),
            ...(parsed.contactEmail !== undefined ? { contactEmail: parsed.contactEmail } : {}),
            ...(parsed.hotlines !== undefined
              ? { hotlines: parsed.hotlines === null ? Prisma.DbNull : (parsed.hotlines as Prisma.InputJsonValue) }
              : {}),
            ...(parsed.bankId !== undefined ? { bankId: parsed.bankId } : {}),
            ...(parsed.bankAccountNo !== undefined ? { bankAccountNo: parsed.bankAccountNo } : {}),
            ...(parsed.bankAccountName !== undefined ? { bankAccountName: parsed.bankAccountName } : {}),
            ...(parsed.defaultSlaHours !== undefined
              ? { defaultSlaHours: parsed.defaultSlaHours === null ? Prisma.DbNull : (parsed.defaultSlaHours as Prisma.InputJsonValue) }
              : {}),
            ...(mergedThresholds !== undefined
              ? { approvalThresholds: mergedThresholds as Prisma.InputJsonValue }
              : {}),
            ...(parsed.allowPartialPayment !== undefined ? { allowPartialPayment: parsed.allowPartialPayment } : {}),
            ...(parsed.allowBillingNonOccupiedRooms !== undefined
              ? { allowBillingNonOccupiedRooms: parsed.allowBillingNonOccupiedRooms }
              : {}),
            updatedById: req.user!.id,
          },
        });

        await writeAuditLog(
          {
            ...auditCtx,
            action: 'BUILDING_CONFIG_UPDATED',
            entityType: 'BuildingConfig',
            entityId: 1,
            severity: changedSensitive ? AuditSeverity.CRITICAL : AuditSeverity.INFO,
            beforeData: before,
            afterData: nextConfig,
          },
          tx
        );

        return nextConfig;
      });

      return res.status(200).json({
        success: true,
        data: updated,
        message: 'Cập nhật cấu hình tòa nhà thành công.',
      });
    } catch (error: any) {
      console.error('[Settings Error - PUT /]:', sanitizeForLog(String(error?.message || error)));
      return res.status(500).json({
        success: false,
        data: null,
        message: 'Lỗi máy chủ khi cập nhật cấu hình tòa nhà.',
      });
    }
  }
);

export default router;
