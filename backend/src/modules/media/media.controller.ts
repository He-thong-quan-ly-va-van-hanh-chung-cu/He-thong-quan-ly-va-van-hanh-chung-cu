// =========================================================================
// CONTROLLER TẢI LÊN ĐA PHƯƠNG TIỆN (MEDIA UPLOAD CONTROLLER)
// Phụ trách: Việt Hoàng — Backend Lead
// =========================================================================
import { Router, Request, Response } from 'express';
import { DocumentCategory, DocumentVisibility, Role } from '@prisma/client';
import prisma from '../../database/prisma';
import { extractUser, requireAuth, requirePasswordChangeCleared } from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import {
  mediaAccessRateLimiter,
  mediaConfirmRateLimiter,
  mediaSignatureRateLimiter,
} from '../../common/middleware/rate-limit';
import { getFallbackBasePermissions, userHasPermission } from '../rbac/rbac.service';
import { validateSignatureRequest, validateConfirmRequest } from './media.validator';
import { createUploadSignature, confirmUploadedAsset, generateSignedAccessUrl } from './media.service';
import { canUserReadDocument, isDocumentAccessibleToResident } from '../documents/documents.policy';

const router = Router();

// Bắt buộc trích xuất/đồng bộ danh tính từ CSDL và xác thực cho toàn bộ endpoint media
router.use(extractUser);
router.use(requireAuth);
router.use(requirePasswordChangeCleared);

/**
 * 1. CẤP CHỮ KÝ TẢI LÊN CLOUDINARY TRỰC TIẾP (DIRECT SIGNED UPLOAD)
 * POST /api/media/signature
 */
router.post('/signature', mediaSignatureRateLimiter, async (req: Request, res: Response) => {
  try {
    const validation = validateSignatureRequest(req.body);
    if (!validation.isValid || !validation.data) {
      return res.status(400).json({
        success: false,
        data: null,
        message: validation.error || 'Dữ liệu yêu cầu cấp chữ ký không hợp lệ.',
      });
    }

    const currentUser = req.user!;
    const signatureData = await createUploadSignature(currentUser, validation.data);

    res.json({
      success: true,
      data: signatureData,
      message: 'Cấp chữ ký tải lên Cloudinary thành công.',
    });
  } catch (error: any) {
    const errorMsg = error?.message || 'Lỗi xử lý cấp chữ ký tải lên';

    if (errorMsg.startsWith('CLOUDINARY_NOT_CONFIGURED')) {
      return res.status(503).json({
        success: false,
        data: null,
        message: 'Dịch vụ lưu trữ tệp Cloudinary chưa được cấu hình trên máy chủ.',
      });
    }

    if (errorMsg.startsWith('MEDIA_PERMISSION_DB_ERROR')) {
      return res.status(503).json({
        success: false,
        data: null,
        message: 'Không thể xác minh quyền truy cập phiếu sự cố với cơ sở dữ liệu.',
      });
    }

    if (errorMsg.startsWith('FORBIDDEN_')) {
      return res.status(403).json({
        success: false,
        data: null,
        message: errorMsg.replace(/^[A-Z0-9_]+:\s*/, ''),
      });
    }

    if (errorMsg.startsWith('NOT_FOUND_')) {
      return res.status(404).json({
        success: false,
        data: null,
        message: errorMsg.replace(/^[A-Z0-9_]+:\s*/, ''),
      });
    }

    if (
      errorMsg.startsWith('INVALID_') ||
      errorMsg.startsWith('MISSING_')
    ) {
      return res.status(400).json({
        success: false,
        data: null,
        message: errorMsg.replace(/^[A-Z0-9_]+:\s*/, ''),
      });
    }

    console.error('[Media Controller - Signature Error]:', sanitizeForLog(String(errorMsg)));
    res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi nội bộ khi khởi tạo phiên tải lên tệp.',
    });
  }
});

/**
 * 2. XÁC NHẬN TÀI SẢN ĐÃ TẢI LÊN (CONFIRM UPLOADED ASSET)
 * POST /api/media/confirm
 */
router.post('/confirm', mediaConfirmRateLimiter, async (req: Request, res: Response) => {
  try {
    const validation = validateConfirmRequest(req.body);
    if (!validation.isValid || !validation.data) {
      return res.status(400).json({
        success: false,
        data: null,
        message: validation.error || 'Dữ liệu yêu cầu xác nhận không hợp lệ.',
      });
    }

    const currentUser = req.user!;
    const confirmedData = await confirmUploadedAsset(currentUser, validation.data);

    res.json({
      success: true,
      data: confirmedData,
      message: 'Xác nhận tệp tải lên thành công.',
    });
  } catch (error: any) {
    const errorMsg = error?.message || 'Lỗi xử lý xác nhận tải lên';

    if (errorMsg.startsWith('FORBIDDEN_')) {
      return res.status(403).json({
        success: false,
        data: null,
        message: errorMsg.replace(/^[A-Z0-9_]+:\s*/, ''),
      });
    }

    if (errorMsg.startsWith('ASSET_NOT_FOUND') || errorMsg.startsWith('NOT_FOUND_')) {
      return res.status(404).json({
        success: false,
        data: null,
        message: errorMsg.replace(/^[A-Z0-9_]+:\s*/, ''),
      });
    }

    if (
      errorMsg.startsWith('FILE_TOO_LARGE') ||
      errorMsg.startsWith('INVALID_FORMAT') ||
      errorMsg.startsWith('MISMATCHED_') ||
      errorMsg.startsWith('INVALID_INTENT_') ||
      errorMsg.startsWith('EXPIRED_INTENT_') ||
      errorMsg.startsWith('MALFORMED_INTENT_') ||
      errorMsg.startsWith('INVALID_TICKET_STATUS') ||
      errorMsg.startsWith('MISSING_TICKET_ID')
    ) {
      return res.status(400).json({
        success: false,
        data: null,
        message: errorMsg.replace(/^[A-Z0-9_]+:\s*/, ''),
      });
    }

    if (errorMsg.startsWith('CLOUDINARY_NOT_CONFIGURED')) {
      return res.status(503).json({
        success: false,
        data: null,
        message: 'Dịch vụ lưu trữ tệp Cloudinary chưa được cấu hình trên máy chủ.',
      });
    }

    if (errorMsg.startsWith('MEDIA_PERMISSION_DB_ERROR')) {
      return res.status(503).json({
        success: false,
        data: null,
        message: 'Không thể xác minh quyền truy cập phiếu sự cố với cơ sở dữ liệu.',
      });
    }

    if (errorMsg.startsWith('MEDIA_PERSISTENCE_FAILED')) {
      return res.status(503).json({
        success: false,
        data: null,
        message: 'Không thể lưu thông tin tài sản vào cơ sở dữ liệu.',
      });
    }

    if (errorMsg.startsWith('CLOUDINARY_API_ERROR')) {
      return res.status(502).json({
        success: false,
        data: null,
        message: errorMsg.replace(/^[A-Z0-9_]+:\s*/, ''),
      });
    }

    console.error('[Media Controller - Confirm Error]:', sanitizeForLog(String(errorMsg)));
    res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi nội bộ khi xác nhận tệp đã tải lên.',
    });
  }
});

/**
 * 3. LẤY ĐƯỜNG DẪN TRUY CẬP CÓ CHỮ KÝ CÓ THỜI HẠN (SIGNED EXPIRING ACCESS URL)
 * GET /api/media/access/:publicId
 * Áp dụng Record-Level Access Control dựa tuyệt đối trên bản ghi MediaAsset đã xác nhận trong CSDL
 */
router.get('/access/:publicId(*)', mediaAccessRateLimiter, async (req: Request, res: Response) => {
  try {
    const rawPublicId = req.params.publicId;
    if (!rawPublicId || typeof rawPublicId !== 'string' || !rawPublicId.trim()) {
      return res.status(400).json({ success: false, data: null, message: 'Thiếu định danh publicId.' });
    }

    const trimmedPublicId = rawPublicId.trim();
    if (
      trimmedPublicId.length > 300 ||
      trimmedPublicId.includes('..') ||
      trimmedPublicId.startsWith('/') ||
      trimmedPublicId.includes('\\')
    ) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Định danh tài sản (publicId) không hợp lệ.',
      });
    }

    const asset = await prisma.mediaAsset.findUnique({
      where: { publicId: trimmedPublicId },
      include: {
        ticket: {
          select: {
            id: true,
            residentId: true,
            roomId: true,
            technicianId: true,
            resident: { select: { roomId: true } },
          },
        },
      },
    });

    if (!asset) {
      return res.status(404).json({
        success: false,
        data: null,
        message: 'Không tìm thấy tài sản đa phương tiện yêu cầu.',
      });
    }

    if (!asset.isConfirmed || ((asset as any).cleanupStatus && (asset as any).cleanupStatus !== 'AVAILABLE')) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Tài sản đa phương tiện chưa được xác nhận hợp lệ hoặc đang được dọn dẹp.',
      });
    }

    const currentUser = req.user!;
    const principal = {
      permissions: Array.isArray(currentUser.permissions)
        ? currentUser.permissions
        : getFallbackBasePermissions(currentUser.role, currentUser.department ?? null),
    };
    const canViewAllMedia = userHasPermission(principal, 'media.view_all');

    // Không cho phép media.view_all vượt rào quyền security_logs.view_sensitive
    if (asset.purpose === 'security_logs') {
      const linkedLogs = await prisma.securityLog.findMany({
        where: { mediaAssetId: asset.id },
        select: { isSensitive: true },
      });
      if (
        linkedLogs.some((l) => l.isSensitive) &&
        !userHasPermission(principal, 'security_logs.view_sensitive')
      ) {
        return res.status(403).json({
          success: false,
          data: null,
          message: 'Bạn không có quyền xem minh chứng an ninh nhạy cảm.',
        });
      }
    }

    // P0-03: Kiểm tra phạm vi tài liệu TRƯỚC media.view_all (ngăn media.view_all vượt rào phòng ban)
    if (asset.purpose === 'documents') {
      const docs = await prisma.buildingDocument.findMany({
        where: { mediaAssetId: asset.id },
        select: {
          id: true,
          category: true,
          visibility: true,
          status: true,
          ownerDepartment: true,
          effectiveFrom: true,
          effectiveTo: true,
        },
      });
      if (docs.length === 0) {
        if (asset.uploaderId !== currentUser.id && currentUser.role !== Role.ADMIN) {
          return res.status(403).json({
            success: false,
            data: null,
            message: 'Bạn không có quyền truy cập tệp tài liệu chưa phát hành của người khác.',
          });
        }
      } else if (currentUser.role === Role.RESIDENT) {
        // Cross-scope fail-closed guard: block resident access if ANY linked document is INTERNAL_SOP or STAFF_ONLY
        const linkedToInternalDoc = docs.some(
          (d) =>
            d.category === DocumentCategory.INTERNAL_SOP ||
            d.visibility === DocumentVisibility.STAFF_ONLY
        );
        if (linkedToInternalDoc) {
          return res.status(403).json({
            success: false,
            data: null,
            message: 'Bạn không có quyền truy cập tệp đính kèm liên kết với tài liệu nội bộ.',
          });
        }
        const now = new Date();
        const hasAccessibleResidentDoc = docs.some((d) => isDocumentAccessibleToResident(d, now));
        if (!hasAccessibleResidentDoc) {
          return res.status(403).json({
            success: false,
            data: null,
            message: 'Bạn không có quyền truy cập tài liệu nội bộ, chưa phát hành hoặc ngoài thời gian hiệu lực.',
          });
        }
      } else if (
        !userHasPermission(principal, 'documents.view') &&
        !userHasPermission(principal, 'documents.manage')
      ) {
        return res.status(403).json({
          success: false,
          data: null,
          message: 'Bạn không có quyền truy cập tài liệu tòa nhà này.',
        });
      } else {
        if (currentUser.role === Role.STAFF) {
          const linkedToForeignInternal = docs.some(
            (d) =>
              (d.category === DocumentCategory.INTERNAL_SOP ||
                d.visibility === DocumentVisibility.STAFF_ONLY) &&
              (!currentUser.department || d.ownerDepartment !== currentUser.department)
          );
          if (linkedToForeignInternal) {
            return res.status(403).json({
              success: false,
              data: null,
              message: 'Bạn không có quyền truy cập tệp tài liệu nội bộ thuộc phòng ban khác.',
            });
          }
        }
        const now = new Date();
        const hasReadableDoc = docs.some((d) => canUserReadDocument(d, currentUser, now));
        if (!hasReadableDoc) {
          return res.status(403).json({
            success: false,
            data: null,
            message: 'Bạn không có quyền truy cập tài liệu thuộc phòng ban khác hoặc chưa phát hành.',
          });
        }
      }
    }

    // Phân quyền đọc tài sản dựa trên dữ liệu đáng tin cậy từ CSDL + permission media.view_all
    if (!canViewAllMedia && asset.purpose !== 'documents') {
      if (asset.purpose === 'announcements') {
        // Tài sản thông báo tòa nhà hợp lệ trong CSDL: mọi người dùng đã xác thực đều được xem
      } else if (asset.purpose === 'assets') {
        if (currentUser.role === Role.RESIDENT || !userHasPermission(principal, 'assets.view')) {
          return res.status(403).json({
            success: false,
            data: null,
            message: 'Bạn không có quyền xem ảnh tài sản nội bộ của tòa nhà.',
          });
        }
      } else if (asset.purpose === 'checklists') {
        if (currentUser.role === Role.RESIDENT) {
          return res.status(403).json({
            success: false,
            data: null,
            message: 'Bạn không có quyền xem minh chứng checklist nội bộ.',
          });
        }
        const canReview = userHasPermission(principal, 'checklists.review');
        const linkedItems = await prisma.checklistRunItem.findMany({
          where: { evidenceMediaAssetId: asset.id },
          select: {
            checkedById: true,
            checklistRun: {
              select: {
                assignedUserId: true,
                assignedDepartment: true,
              },
            },
          },
        });
        if (linkedItems.length === 0) {
          if (asset.uploaderId !== currentUser.id && !canReview) {
            return res.status(403).json({
              success: false,
              data: null,
              message: 'Bạn không có quyền xem minh chứng checklist chưa gắn của người khác.',
            });
          }
        } else if (!canReview) {
          const allowed = linkedItems.some((item) => {
            if (item.checkedById === currentUser.id || item.checklistRun?.assignedUserId === currentUser.id) return true;
            return (
              userHasPermission(principal, 'checklists.view') &&
              currentUser.department &&
              item.checklistRun?.assignedDepartment === currentUser.department
            );
          });
          if (!allowed) {
            return res.status(403).json({
              success: false,
              data: null,
              message: 'Bạn không có quyền xem minh chứng checklist thuộc bộ phận khác.',
            });
          }
        }
      } else if (asset.purpose === 'security_logs') {
        if (currentUser.role === Role.RESIDENT || !userHasPermission(principal, 'security_logs.view')) {
          return res.status(403).json({
            success: false,
            data: null,
            message: 'Bạn không có quyền xem minh chứng nhật ký an ninh.',
          });
        }
      } else if (asset.purpose === 'utility_readings') {
        const canInspectMeterPhotos =
          asset.uploaderId === currentUser.id ||
          userHasPermission(principal, 'meters.approve') ||
          userHasPermission(principal, 'meters.view') ||
          userHasPermission(principal, 'invoices.view_all');
        if (currentUser.role === Role.RESIDENT) {
          const reading = await prisma.utilityReading.findFirst({
            where: { photoMediaAssetId: asset.id },
            select: { meter: { select: { roomId: true } } },
          });
          if (!reading || !currentUser.roomId || reading.meter.roomId !== currentUser.roomId) {
            return res.status(403).json({
              success: false,
              data: null,
              message: 'Bạn không có quyền xem ảnh đồng hồ của căn hộ khác.',
            });
          }
        } else if (!canInspectMeterPhotos) {
          return res.status(403).json({
            success: false,
            data: null,
            message: 'Bạn không có quyền xem ảnh minh chứng chỉ số điện/nước này.',
          });
        }
      } else if (asset.purpose === 'tickets' || asset.purpose === 'materials') {
        if (asset.ticketId !== null) {
          if (!asset.ticket) {
            return res.status(404).json({
              success: false,
              data: null,
              message: 'Không tìm thấy phiếu sự cố liên quan.',
            });
          }

          if (currentUser.role === Role.RESIDENT) {
            const isOwner = asset.ticket.residentId === currentUser.id;
            const creatorStillInRoom = !asset.ticket.resident || asset.ticket.resident.roomId === asset.ticket.roomId;
            const isActiveCoResident = !!(
              asset.ticket.roomId &&
              currentUser.roomId &&
              asset.ticket.roomId === currentUser.roomId &&
              creatorStillInRoom
            );
            if (!isOwner && !isActiveCoResident) {
              return res.status(403).json({
                success: false,
                data: null,
                message: 'Bạn không có quyền truy cập hình ảnh sự cố của căn hộ khác.',
              });
            }
          } else if (userHasPermission(principal, 'workorders.view')) {
            if (!userHasPermission(principal, 'workorders.view_all') && asset.ticket.technicianId !== currentUser.id) {
              return res.status(403).json({
                success: false,
                data: null,
                message: 'Kỹ thuật viên chỉ có quyền xem ảnh của phiếu sự cố được phân công trực tiếp cho mình.',
              });
            }
          } else {
            return res.status(403).json({
              success: false,
              data: null,
              message: 'Bạn không có quyền truy cập tài sản này.',
            });
          }
        } else if (asset.uploaderId !== currentUser.id) {
          return res.status(403).json({
            success: false,
            data: null,
            message: 'Bạn không có quyền truy cập tệp tải lên của người dùng khác.',
          });
        }
      } else {
        return res.status(403).json({
          success: false,
          data: null,
          message: 'Mục đích tài sản không hợp lệ để truy cập.',
        });
      }
    }

    const resourceType: 'image' | 'video' | 'raw' =
      asset.resourceType === 'video'
        ? 'video'
        : asset.resourceType === 'raw'
          ? 'raw'
          : 'image';
    const deliveryType =
      asset.deliveryType === 'authenticated' || asset.deliveryType === 'private'
        ? asset.deliveryType
        : 'upload';
    const signedUrl = generateSignedAccessUrl(
      asset.publicId,
      resourceType,
      3600,
      asset.format,
      deliveryType
    );

    if (deliveryType === 'authenticated' || deliveryType === 'private') {
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('Pragma', 'no-cache');
    }

    res.json({
      success: true,
      data: { publicId: asset.publicId, accessUrl: signedUrl },
      message: 'Tạo đường dẫn truy cập có chữ ký thành công.',
    });
  } catch (error: any) {
    const errorMsg = String(error?.message || '');
    if (errorMsg.startsWith('CLOUDINARY_NOT_CONFIGURED')) {
      return res.status(503).json({
        success: false,
        data: null,
        message: 'Dịch vụ lưu trữ tệp Cloudinary chưa được cấu hình trên máy chủ.',
      });
    }

    console.error('[Media Controller - Access Error]:', sanitizeForLog(errorMsg || 'Unknown error'));
    res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi tạo đường dẫn truy cập tệp.',
    });
  }
});

export default router;
