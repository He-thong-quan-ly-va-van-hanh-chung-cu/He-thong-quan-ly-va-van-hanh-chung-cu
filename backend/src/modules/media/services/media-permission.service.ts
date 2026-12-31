import { DocumentCategory, DocumentVisibility, Role, StaffDepartment, TicketStatus } from '@prisma/client';
import prisma from '../../../database/prisma';
import { sanitizeForLog } from '../../../common/middleware/error-handler';
import { getFallbackBasePermissions, userHasPermission } from '../../rbac/rbac.service';
import { getCloudinaryConfig, MediaPurpose, PURPOSE_REQUIRED_PERMISSIONS } from '../media.config';
import { extractPublicIdFromCloudinaryUrl, isValidCloudinaryUrl } from '../media.validator';
import { confirmedAssetsStore, isInMemoryMediaFallbackAllowed } from './media-intent.service';

/**
 * Kiểm tra quyền hạn hiện tại theo Purpose, permissions hiệu lực và trạng thái Ticket trong CSDL.
 */
export async function validateMediaPermission(
  currentUser: { id: number; role: Role; department?: StaffDepartment | null; roomId?: number | null; permissions?: string[] },
  params: { purpose: MediaPurpose; ticketId?: number },
  options?: { revalidatingConfirm?: boolean }
): Promise<void> {
  const { purpose, ticketId } = params;
  const effectivePermissions = Array.isArray(currentUser.permissions)
    ? currentUser.permissions
    : getFallbackBasePermissions(currentUser.role, currentUser.department ?? null);
  const principal = { permissions: effectivePermissions };

  // 1. Kiểm tra quyền theo mã Permission chuẩn
  const requiredPerm = PURPOSE_REQUIRED_PERMISSIONS[purpose];
  if (!requiredPerm || !userHasPermission(principal, requiredPerm)) {
    throw new Error(
      `FORBIDDEN_PURPOSE: Bạn không có quyền [${requiredPerm || purpose}] để ${
        options?.revalidatingConfirm ? 'xác nhận' : 'yêu cầu'
      } tải lên cho mục đích [${purpose}].`
    );
  }

  // 2. Kiểm tra ràng buộc nghiệp vụ khi gắn với Ticket cụ thể
  if (ticketId) {
    let ticket: {
      id: number;
      residentId: number;
      roomId: number | null;
      technicianId: number | null;
      status: TicketStatus;
      resident?: { roomId: number | null } | null;
    } | null;

    try {
      ticket = await prisma.ticket.findUnique({
        where: { id: ticketId },
        select: {
          id: true,
          residentId: true,
          roomId: true,
          technicianId: true,
          status: true,
          resident: { select: { roomId: true } },
        },
      });
    } catch (dbErr: any) {
      console.error(
        '[Media Permission DB Verification Error]:',
        sanitizeForLog(String(dbErr?.message || 'Database verification failed'))
      );
      throw new Error(
        'MEDIA_PERMISSION_DB_ERROR: Không thể xác minh quyền truy cập phiếu sự cố với cơ sở dữ liệu.'
      );
    }

    if (!ticket) {
      throw new Error(`NOT_FOUND_TICKET: Không tìm thấy phiếu sự cố #${ticketId} trong hệ thống.`);
    }

    if (purpose === 'tickets') {
      if (currentUser.role === Role.RESIDENT) {
        // Prompt 3 §9: Cư dân CHỈ được truy cập/tải ảnh cho phiếu do chính mình tạo (không chia sẻ tự động đồng cư dân)
        if (ticket.residentId !== currentUser.id) {
          throw new Error(
            'FORBIDDEN_TICKET_ACCESS: Bạn không có quyền tải ảnh sự cố cho phiếu của cư dân khác.'
          );
        }

        if (ticket.status === TicketStatus.CLOSED || ticket.status === TicketStatus.CANCELLED) {
          throw new Error(
            `INVALID_TICKET_STATUS: Không thể tải hoặc xác nhận ảnh sự cố cho phiếu đã kết thúc (${ticket.status}).`
          );
        }
      } else if (currentUser.role === Role.STAFF && !userHasPermission(principal, 'tickets.view_all')) {
        throw new Error(
          'FORBIDDEN_TECH_PURPOSE: Nhân viên không có quyền quản lý phiếu toàn tòa nhà không thể tải ảnh báo hỏng sự cố. Vui lòng sử dụng mục đích materials.'
        );
      } else if (ticket.status === TicketStatus.CLOSED || ticket.status === TicketStatus.CANCELLED) {
        throw new Error(
          `INVALID_TICKET_STATUS: Không thể tải hoặc xác nhận ảnh sự cố cho phiếu đã kết thúc (${ticket.status}).`
        );
      }
    } else if (purpose === 'materials') {
      if (currentUser.role === Role.STAFF && !userHasPermission(principal, 'workorders.view_all')) {
        if (ticket.technicianId !== currentUser.id) {
          throw new Error(
            'FORBIDDEN_TECH_TICKET: Bạn không được chỉ định phụ trách phiếu sự cố này nên không thể tải ảnh vật tư/nghiệm thu.'
          );
        }
        if (ticket.status !== TicketStatus.IN_PROGRESS && ticket.status !== TicketStatus.COMPLETED) {
          throw new Error(
            `INVALID_TICKET_STATUS: Chỉ có thể tải ảnh vật tư/nghiệm thu khi phiếu đang ở trạng thái [IN_PROGRESS] hoặc [COMPLETED] (Hiện tại: ${ticket.status}).`
          );
        }
      } else if (currentUser.role === Role.RESIDENT) {
        throw new Error(
          'FORBIDDEN_RESIDENT_MATERIALS: Cư dân không có quyền tải ảnh kê khai vật tư kỹ thuật.'
        );
      } else if (ticket.status === TicketStatus.CLOSED || ticket.status === TicketStatus.CANCELLED) {
        throw new Error(
          `INVALID_TICKET_STATUS: Không thể tải ảnh vật tư/nghiệm thu cho phiếu đã kết thúc (${ticket.status}).`
        );
      }
    }
  } else if (purpose === 'materials') {
    throw new Error(
      'MISSING_TICKET_ID: Ảnh vật tư kỹ thuật (materials) bắt buộc phải chỉ định mã phiếu sự cố (ticketId).'
    );
  }
}

/**
 * 4. XÁC MINH QUYỀN SỞ HỮU VÀ MỤC ĐÍCH MEDIA KHI GẮN VÀO TICKET
 * Ngăn chặn việc gắn ảnh giả mạo, ảnh chưa qua /api/media/confirm, hoặc tệp của người khác
 */
export async function verifyTicketMediaOwnership(options: {
  mediaUrl?: string | null;
  userId: number;
  purpose: 'tickets' | 'materials';
  ticketId?: number;
}): Promise<{ isValid: boolean; error?: string; assetId?: number }> {
  const { mediaUrl, userId, purpose, ticketId } = options;
  if (!mediaUrl || typeof mediaUrl !== 'string') {
    return { isValid: true };
  }

  // 1. Bắt buộc URL thuộc Cloudinary hợp lệ (và khớp cloud_name nếu máy chủ đã cấu hình)
  const configuredCloudName = getCloudinaryConfig()?.cloudName;
  if (!isValidCloudinaryUrl(mediaUrl, configuredCloudName)) {
    return {
      isValid: false,
      error: 'Đường dẫn tệp đính kèm không hợp lệ hoặc không thuộc máy chủ Cloudinary của hệ thống.',
    };
  }

  // 2. Tra cứu trong cơ sở dữ liệu bền vững (MediaAsset model trong PostgreSQL)
  let dbQuerySucceeded = false;
  try {
    const asset = await prisma.mediaAsset.findFirst({
      where: {
        url: mediaUrl,
        isConfirmed: true,
      },
    });
    dbQuerySucceeded = true;

    if (asset) {
      if ((asset as any).cleanupStatus && (asset as any).cleanupStatus !== 'AVAILABLE') {
        return {
          isValid: false,
          error: 'Tệp đính kèm đang trong quá trình dọn dẹp hoặc không còn khả dụng.',
        };
      }
      if (asset.assetId !== null && asset.assetId !== undefined) {
        return {
          isValid: false,
          error: 'Tệp đính kèm đang liên kết với tài sản tòa nhà, không thể gắn vào phiếu sự cố.',
        };
      }
      if (asset.uploaderId !== userId) {
        return {
          isValid: false,
          error: 'Tệp đính kèm thuộc quyền sở hữu của người dùng khác. Không được phép gắn chéo tài sản.',
        };
      }

      if (asset.purpose !== purpose) {
        return {
          isValid: false,
          error: `Tệp đính kèm không đúng mục đích (${purpose}). Không được phép tráo đổi tệp giữa các phân hệ.`,
        };
      }

      if (!ticketId && asset.ticketId) {
        return {
          isValid: false,
          error: `Tệp đính kèm đã được liên kết với phiếu sự cố #${asset.ticketId}. Không được phép tái sử dụng cùng một tệp cho phiếu mới.`,
        };
      }
      if (ticketId && asset.ticketId && asset.ticketId !== ticketId) {
        return {
          isValid: false,
          error: `Tệp đính kèm được cấp cho phiếu sự cố #${asset.ticketId}, không khớp với phiếu #${ticketId}.`,
        };
      }

      return { isValid: true, assetId: asset.id };
    }
  } catch (err: any) {
    console.warn('[verifyTicketMediaOwnership DB Error]:', sanitizeForLog(String(err?.message || 'Unknown error')));
    if (!isInMemoryMediaFallbackAllowed()) {
      return {
        isValid: false,
        error: 'Không thể xác minh quyền sở hữu tệp đính kèm với cơ sở dữ liệu.',
      };
    }
  }

  // 3. Fallback bộ nhớ cache in-memory CHỈ khi bật tường minh trong unit test
  if (isInMemoryMediaFallbackAllowed() || (!dbQuerySucceeded && isInMemoryMediaFallbackAllowed())) {
    const publicId = extractPublicIdFromCloudinaryUrl(mediaUrl);
    if (publicId && confirmedAssetsStore.has(publicId)) {
      const memoryAsset = confirmedAssetsStore.get(publicId)!;
      if (memoryAsset.uploaderId !== userId) {
        return {
          isValid: false,
          error: 'Tệp đính kèm thuộc quyền sở hữu của người dùng khác. Không được phép gắn chéo tài sản.',
        };
      }
      if (memoryAsset.purpose !== purpose) {
        return {
          isValid: false,
          error: `Tệp đính kèm không đúng mục đích (${purpose}). Không được phép tráo đổi tệp giữa các phân hệ.`,
        };
      }
      if (!ticketId && memoryAsset.ticketId) {
        return {
          isValid: false,
          error: `Tệp đính kèm đã được liên kết với phiếu sự cố #${memoryAsset.ticketId}. Không được phép tái sử dụng cùng một tệp cho phiếu mới.`,
        };
      }
      if (ticketId && memoryAsset.ticketId && memoryAsset.ticketId !== ticketId) {
        return {
          isValid: false,
          error: `Tệp đính kèm được cấp cho phiếu sự cố #${memoryAsset.ticketId}, không khớp với phiếu #${ticketId}.`,
        };
      }
      return { isValid: true };
    }
  }

  // 4. BẢO MẬT: Bất kỳ tệp Cloudinary nào chưa qua /api/media/confirm hoặc không tồn tại trong DB đều bị từ chối
  return {
    isValid: false,
    error: 'Tệp đính kèm Cloudinary chưa được xác minh qua hệ thống (/api/media/confirm) hoặc không tồn tại.',
  };
}

/**
 * 5. XÁC MINH ẢNH MINH CHỨNG CHỈ SỐ ĐIỆN / NƯỚC (purpose = 'utility_readings')
 * Bắt buộc: tồn tại trong PostgreSQL MediaAsset, isConfirmed=true, resourceType='image', đúng người tải.
 */
export async function verifyUtilityReadingMediaOwnership(options: {
  mediaAssetId: number;
  userId: number;
  dbClient?: any;
}): Promise<{ isValid: boolean; error?: string; assetId?: number }> {
  const client = options.dbClient ?? prisma;
  if (!Number.isInteger(options.mediaAssetId) || options.mediaAssetId <= 0) {
    return { isValid: false, error: 'Mã ảnh minh chứng đồng hồ (photoMediaAssetId) không hợp lệ.' };
  }

  const asset = await client.mediaAsset.findUnique({
    where: { id: options.mediaAssetId },
    select: {
      id: true,
      uploaderId: true,
      purpose: true,
      resourceType: true,
      isConfirmed: true,
      cleanupStatus: true,
      ticketId: true,
      assetId: true,
    },
  });

  if (!asset) {
    return { isValid: false, error: 'Không tìm thấy ảnh minh chứng đồng hồ đã xác minh trên hệ thống.' };
  }
  if (!asset.isConfirmed || (asset.cleanupStatus && asset.cleanupStatus !== 'AVAILABLE')) {
    return { isValid: false, error: 'Ảnh minh chứng đồng hồ chưa hoàn tất xác nhận hoặc đang được dọn dẹp.' };
  }
  if (asset.purpose !== 'utility_readings') {
    return { isValid: false, error: 'Tệp đính kèm không thuộc mục đích minh chứng chỉ số điện/nước (utility_readings).' };
  }
  if (asset.resourceType !== 'image') {
    return { isValid: false, error: 'Minh chứng chỉ số điện/nước chỉ chấp nhận tệp ảnh (image).' };
  }
  if (asset.uploaderId !== options.userId) {
    return { isValid: false, error: 'Bạn không được phép dùng ảnh minh chứng do người dùng khác tải lên.' };
  }
  if (asset.ticketId !== null || (asset.assetId !== null && asset.assetId !== undefined)) {
    return { isValid: false, error: 'Tệp đính kèm này đang liên kết với thực thể khác, không thể dùng làm ảnh chỉ số đồng hồ.' };
  }

  return { isValid: true, assetId: asset.id };
}

/**
 * 6. XÁC MINH TỆP ĐÍNH KÈM TÀI LIỆU TÒA NHÀ (purpose = 'documents')
 * Bắt buộc: tồn tại trong PostgreSQL MediaAsset, isConfirmed=true, purpose='documents',
 *           resourceType in ('raw', 'image'), đúng người tải (hoặc media.view_all khi giữ nguyên tệp cũ),
 *           chưa gắn ticket, và KHÔNG dùng chung chéo phạm vi INTERNAL_SOP/STAFF_ONLY <-> RESIDENTS.
 */
export async function verifyDocumentMediaOwnership(options: {
  mediaAssetId: number;
  userId: number;
  allowExistingSharedByPermission?: boolean;
  authorizedInheritedMediaAssetId?: number | null;
  targetVisibility?: DocumentVisibility;
  targetCategory?: DocumentCategory;
  excludeDocumentId?: number;
  dbClient?: any;
}): Promise<{ isValid: boolean; error?: string; assetId?: number }> {
  const client = options.dbClient ?? prisma;
  if (!Number.isInteger(options.mediaAssetId) || options.mediaAssetId <= 0) {
    return { isValid: false, error: 'Mã tệp đính kèm tài liệu (mediaAssetId) không hợp lệ.' };
  }

  const asset = await client.mediaAsset.findUnique({
    where: { id: options.mediaAssetId },
    select: {
      id: true,
      uploaderId: true,
      purpose: true,
      resourceType: true,
      isConfirmed: true,
      cleanupStatus: true,
      ticketId: true,
      assetId: true,
    },
  });

  if (!asset) {
    return { isValid: false, error: 'Không tìm thấy tệp tài liệu đã xác minh trên hệ thống.' };
  }
  if (!asset.isConfirmed || (asset.cleanupStatus && asset.cleanupStatus !== 'AVAILABLE')) {
    return { isValid: false, error: 'Tệp tài liệu chưa hoàn tất xác nhận hoặc đang được dọn dẹp.' };
  }
  if (asset.purpose !== 'documents') {
    return { isValid: false, error: 'Tệp đính kèm không thuộc mục đích tài liệu tòa nhà (documents).' };
  }
  if (!['raw', 'image'].includes(asset.resourceType)) {
    return { isValid: false, error: 'Tài liệu tòa nhà chỉ chấp nhận tệp PDF (raw) hoặc ảnh (image).' };
  }
  if (asset.ticketId !== null || (asset.assetId !== null && asset.assetId !== undefined)) {
    return { isValid: false, error: 'Tệp này đang liên kết với thực thể khác, không thể gắn vào tài liệu tòa nhà.' };
  }
  const isAuthorizedLineageReuse = Boolean(
    options.authorizedInheritedMediaAssetId &&
      options.authorizedInheritedMediaAssetId === options.mediaAssetId
  );
  if (
    !isAuthorizedLineageReuse &&
    !options.allowExistingSharedByPermission &&
    asset.uploaderId !== options.userId
  ) {
    return { isValid: false, error: 'Bạn không được phép sử dụng tệp tài liệu do người dùng khác tải lên.' };
  }

  // Cross-scope shared MediaAsset guard (prevent leaking INTERNAL_SOP/STAFF_ONLY files through RESIDENTS docs)
  if (options.targetVisibility || options.targetCategory) {
    const linkedDocs = await client.buildingDocument.findMany({
      where: {
        mediaAssetId: options.mediaAssetId,
        ...(options.excludeDocumentId ? { id: { not: options.excludeDocumentId } } : {}),
      },
      select: { id: true, category: true, visibility: true },
    });
    const targetIsInternal =
      options.targetCategory === DocumentCategory.INTERNAL_SOP ||
      options.targetVisibility === DocumentVisibility.STAFF_ONLY;

    for (const linked of linkedDocs) {
      const linkedIsInternal =
        linked.category === DocumentCategory.INTERNAL_SOP ||
        linked.visibility === DocumentVisibility.STAFF_ONLY;
      if (linkedIsInternal !== targetIsInternal) {
        return {
          isValid: false,
          error:
            'Không thể dùng chung một tệp đính kèm giữa tài liệu nội bộ (INTERNAL_SOP/STAFF_ONLY) và tài liệu cư dân (RESIDENTS).',
        };
      }
    }
  }

  return { isValid: true, assetId: asset.id };
}

/**
 * 7. XÁC MINH ẢNH TÀI SẢN TÒA NHÀ (purpose = 'assets')
 * Bắt buộc: tồn tại trong PostgreSQL MediaAsset, isConfirmed=true, purpose='assets',
 *           resourceType='image', đúng người tải (hoặc media.view_all), chưa gắn ticket.
 */
export async function verifyAssetMediaOwnership(options: {
  mediaAssetId: number;
  userId: number;
  allowExistingSharedByPermission?: boolean;
  dbClient?: any;
}): Promise<{ isValid: boolean; error?: string; assetId?: number }> {
  const client = options.dbClient ?? prisma;
  if (!Number.isInteger(options.mediaAssetId) || options.mediaAssetId <= 0) {
    return { isValid: false, error: 'Mã ảnh tài sản (mediaAssetId) không hợp lệ.' };
  }

  const asset = await client.mediaAsset.findUnique({
    where: { id: options.mediaAssetId },
    select: {
      id: true,
      uploaderId: true,
      purpose: true,
      resourceType: true,
      isConfirmed: true,
      cleanupStatus: true,
      ticketId: true,
      assetId: true,
    },
  });

  if (!asset) {
    return { isValid: false, error: 'Không tìm thấy ảnh tài sản đã xác minh trên hệ thống.' };
  }
  if (!asset.isConfirmed || (asset.cleanupStatus && asset.cleanupStatus !== 'AVAILABLE')) {
    return { isValid: false, error: 'Ảnh tài sản chưa hoàn tất xác nhận hoặc đang được dọn dẹp.' };
  }
  if (asset.purpose !== 'assets') {
    return { isValid: false, error: 'Tệp đính kèm không thuộc mục đích ảnh tài sản (assets).' };
  }
  if (asset.resourceType !== 'image') {
    return { isValid: false, error: 'Ảnh tài sản chỉ chấp nhận tệp ảnh (image).' };
  }
  if (asset.ticketId !== null || (asset.assetId !== null && asset.assetId !== undefined)) {
    return { isValid: false, error: 'Tệp này đang liên kết với thực thể khác, không thể gắn vào tài sản mới.' };
  }
  if (!options.allowExistingSharedByPermission && asset.uploaderId !== options.userId) {
    return { isValid: false, error: 'Bạn không được phép sử dụng ảnh tài sản do người dùng khác tải lên.' };
  }

  return { isValid: true, assetId: asset.id };
}

/**
 * 8. XÁC MINH ẢNH MINH CHỨNG CHECKLIST (purpose = 'checklists')
 */
export async function verifyChecklistEvidenceMedia(options: {
  mediaAssetId: number;
  userId: number;
  allowExistingSharedByPermission?: boolean;
  dbClient?: any;
}): Promise<{ isValid: boolean; error?: string; assetId?: number }> {
  const client = options.dbClient ?? prisma;
  if (!Number.isInteger(options.mediaAssetId) || options.mediaAssetId <= 0) {
    return { isValid: false, error: 'Mã ảnh minh chứng checklist (evidenceMediaAssetId) không hợp lệ.' };
  }
  const asset = await client.mediaAsset.findUnique({
    where: { id: options.mediaAssetId },
    select: { id: true, uploaderId: true, purpose: true, resourceType: true, isConfirmed: true, cleanupStatus: true, ticketId: true, assetId: true },
  });
  if (!asset) return { isValid: false, error: 'Không tìm thấy ảnh minh chứng checklist đã xác minh.' };
  if (!asset.isConfirmed || (asset.cleanupStatus && asset.cleanupStatus !== 'AVAILABLE')) {
    return { isValid: false, error: 'Ảnh minh chứng checklist chưa xác nhận hoặc đang được dọn dẹp.' };
  }
  if (asset.purpose !== 'checklists') return { isValid: false, error: 'Tệp đính kèm không thuộc mục đích checklists.' };
  if (asset.resourceType !== 'image') return { isValid: false, error: 'Minh chứng checklist chỉ chấp nhận tệp ảnh (image).' };
  if (asset.ticketId !== null || (asset.assetId !== null && asset.assetId !== undefined)) {
    return { isValid: false, error: 'Tệp này đang liên kết với thực thể khác.' };
  }
  if (!options.allowExistingSharedByPermission && asset.uploaderId !== options.userId) {
    return { isValid: false, error: 'Bạn không được phép dùng ảnh minh chứng checklist do người khác tải lên.' };
  }
  return { isValid: true, assetId: asset.id };
}

/**
 * 9. XÁC MINH MINH CHỨNG NHẬT KÝ AN NINH (purpose = 'security_logs')
 */
export async function verifySecurityLogMedia(options: {
  mediaAssetId: number;
  userId: number;
  allowExistingSharedByPermission?: boolean;
  dbClient?: any;
}): Promise<{ isValid: boolean; error?: string; assetId?: number }> {
  const client = options.dbClient ?? prisma;
  if (!Number.isInteger(options.mediaAssetId) || options.mediaAssetId <= 0) {
    return { isValid: false, error: 'Mã minh chứng an ninh (mediaAssetId) không hợp lệ.' };
  }
  const asset = await client.mediaAsset.findUnique({
    where: { id: options.mediaAssetId },
    select: { id: true, uploaderId: true, purpose: true, resourceType: true, isConfirmed: true, cleanupStatus: true, ticketId: true, assetId: true },
  });
  if (!asset) return { isValid: false, error: 'Không tìm thấy minh chứng an ninh đã xác minh.' };
  if (!asset.isConfirmed || (asset.cleanupStatus && asset.cleanupStatus !== 'AVAILABLE')) {
    return { isValid: false, error: 'Minh chứng an ninh chưa xác nhận hoặc đang được dọn dẹp.' };
  }
  if (asset.purpose !== 'security_logs') return { isValid: false, error: 'Tệp đính kèm không thuộc mục đích security_logs.' };
  if (!['image', 'video'].includes(asset.resourceType)) {
    return { isValid: false, error: 'Minh chứng an ninh chỉ chấp nhận ảnh (image) hoặc video (video).' };
  }
  if (asset.ticketId !== null || (asset.assetId !== null && asset.assetId !== undefined)) {
    return { isValid: false, error: 'Tệp này đang liên kết với thực thể khác.' };
  }
  if (!options.allowExistingSharedByPermission && asset.uploaderId !== options.userId) {
    return { isValid: false, error: 'Bạn không được phép dùng minh chứng an ninh do người khác tải lên.' };
  }
  return { isValid: true, assetId: asset.id };
}
