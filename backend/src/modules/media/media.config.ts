import path from 'path';
import dotenv from 'dotenv';
import { v2 as cloudinary } from 'cloudinary';
import { Role } from '@prisma/client';

// Nạp tự động biến môi trường từ .env cục bộ được Git ignore
dotenv.config();
if (!process.env.CLOUDINARY_CLOUD_NAME) {
  dotenv.config({ path: path.resolve(process.cwd(), '.env') });
}
if (!process.env.CLOUDINARY_CLOUD_NAME) {
  dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
}

/**
 * Danh sách mục đích tải lên được whitelist toàn hệ thống
 */
export const WHITELISTED_PURPOSES = ['tickets', 'materials', 'announcements', 'utility_readings', 'documents', 'assets', 'checklists', 'security_logs'] as const;
export type MediaPurpose = typeof WHITELISTED_PURPOSES[number];

/**
 * Mã quyền yêu cầu theo từng mục đích tải lên (Permission-based RBAC)
 */
export const PURPOSE_REQUIRED_PERMISSIONS: Record<MediaPurpose, string> = {
  tickets: 'media.upload_tickets',
  materials: 'media.upload_materials',
  announcements: 'media.upload_announcements',
  utility_readings: 'media.upload_utility_readings',
  documents: 'media.upload_documents',
  assets: 'media.upload_assets',
  checklists: 'checklists.execute',
  security_logs: 'security_logs.create',
};

/**
 * Giữ bản đồ tham chiếu cũ cho tài liệu/test (ánh xạ theo enum Role hiện tại)
 */
export const PURPOSE_ROLE_PERMISSIONS: Record<MediaPurpose, Role[]> = {
  tickets: [Role.RESIDENT, Role.STAFF, Role.ADMIN],
  materials: [Role.STAFF, Role.ADMIN],
  announcements: [Role.STAFF, Role.ADMIN],
  utility_readings: [Role.STAFF, Role.ADMIN],
  documents: [Role.ADMIN, Role.STAFF],
  assets: [Role.ADMIN, Role.STAFF],
  checklists: [Role.ADMIN, Role.STAFF],
  security_logs: [Role.ADMIN, Role.STAFF],
};

/**
 * Chính sách Delivery Type theo mục đích:
 * - announcements: 'upload' (Công khai qua CDN cho toàn cư dân)
 * - tickets, materials, utility_readings, documents: 'authenticated' (Riêng tư, chống xem trực tiếp nếu không có Signed URL)
 */
export const DELIVERY_TYPE_BY_PURPOSE: Record<MediaPurpose, 'upload' | 'authenticated'> = {
  announcements: 'upload',
  tickets: 'authenticated',
  materials: 'authenticated',
  utility_readings: 'authenticated',
  documents: 'authenticated',
  assets: 'authenticated',
  checklists: 'authenticated',
  security_logs: 'authenticated',
};

/**
 * Giới hạn dung lượng tệp
 * - Ảnh: tối đa 5 MB
 * - Video: tối đa 20 MB
 * - Tài liệu tòa nhà (PDF/ảnh): tối đa 10 MB
 */
export const MEDIA_LIMITS = {
  IMAGE: {
    MAX_BYTES: 5 * 1024 * 1024, // 5,242,880 bytes
    ALLOWED_FORMATS: ['jpg', 'jpeg', 'png', 'webp'],
  },
  VIDEO: {
    MAX_BYTES: 20 * 1024 * 1024, // 20,971,520 bytes
    ALLOWED_FORMATS: ['mp4', 'mov'],
  },
  DOCUMENT: {
    MAX_BYTES: 10 * 1024 * 1024, // 10,485,760 bytes
    ALLOWED_FORMATS: ['pdf', 'jpg', 'jpeg', 'png', 'webp'],
  },
};

export interface MediaPurposePolicy {
  purpose: MediaPurpose;
  allowedResourceTypes: Array<'image' | 'video' | 'raw'>;
  allowedFormatsByType: Partial<Record<'image' | 'video' | 'raw', string[]>>;
  maxBytesByType: Partial<Record<'image' | 'video' | 'raw', number>>;
  deliveryType: 'upload' | 'authenticated';
  requiredPermission: string;
  allowsTicketId: boolean;
  cleanupEligible: boolean;
}

export const MEDIA_PURPOSE_POLICIES: Record<MediaPurpose, MediaPurposePolicy> = {
  tickets: {
    purpose: 'tickets',
    allowedResourceTypes: ['image', 'video'],
    allowedFormatsByType: { image: MEDIA_LIMITS.IMAGE.ALLOWED_FORMATS, video: MEDIA_LIMITS.VIDEO.ALLOWED_FORMATS },
    maxBytesByType: { image: MEDIA_LIMITS.IMAGE.MAX_BYTES, video: MEDIA_LIMITS.VIDEO.MAX_BYTES },
    deliveryType: 'authenticated',
    requiredPermission: PURPOSE_REQUIRED_PERMISSIONS.tickets,
    allowsTicketId: true,
    cleanupEligible: true,
  },
  materials: {
    purpose: 'materials',
    allowedResourceTypes: ['image', 'video'],
    allowedFormatsByType: { image: MEDIA_LIMITS.IMAGE.ALLOWED_FORMATS, video: MEDIA_LIMITS.VIDEO.ALLOWED_FORMATS },
    maxBytesByType: { image: MEDIA_LIMITS.IMAGE.MAX_BYTES, video: MEDIA_LIMITS.VIDEO.MAX_BYTES },
    deliveryType: 'authenticated',
    requiredPermission: PURPOSE_REQUIRED_PERMISSIONS.materials,
    allowsTicketId: true,
    cleanupEligible: true,
  },
  announcements: {
    purpose: 'announcements',
    allowedResourceTypes: ['image', 'video'],
    allowedFormatsByType: { image: MEDIA_LIMITS.IMAGE.ALLOWED_FORMATS, video: MEDIA_LIMITS.VIDEO.ALLOWED_FORMATS },
    maxBytesByType: { image: MEDIA_LIMITS.IMAGE.MAX_BYTES, video: MEDIA_LIMITS.VIDEO.MAX_BYTES },
    deliveryType: 'upload',
    requiredPermission: PURPOSE_REQUIRED_PERMISSIONS.announcements,
    allowsTicketId: false,
    cleanupEligible: false,
  },
  utility_readings: {
    purpose: 'utility_readings',
    allowedResourceTypes: ['image'],
    allowedFormatsByType: { image: MEDIA_LIMITS.IMAGE.ALLOWED_FORMATS },
    maxBytesByType: { image: MEDIA_LIMITS.IMAGE.MAX_BYTES },
    deliveryType: 'authenticated',
    requiredPermission: PURPOSE_REQUIRED_PERMISSIONS.utility_readings,
    allowsTicketId: false,
    cleanupEligible: true,
  },
  documents: {
    purpose: 'documents',
    allowedResourceTypes: ['raw', 'image'],
    allowedFormatsByType: { raw: ['pdf'], image: MEDIA_LIMITS.IMAGE.ALLOWED_FORMATS },
    maxBytesByType: { raw: MEDIA_LIMITS.DOCUMENT.MAX_BYTES, image: MEDIA_LIMITS.DOCUMENT.MAX_BYTES },
    deliveryType: 'authenticated',
    requiredPermission: PURPOSE_REQUIRED_PERMISSIONS.documents,
    allowsTicketId: false,
    cleanupEligible: true,
  },
  assets: {
    purpose: 'assets',
    allowedResourceTypes: ['image'],
    allowedFormatsByType: { image: MEDIA_LIMITS.IMAGE.ALLOWED_FORMATS },
    maxBytesByType: { image: MEDIA_LIMITS.IMAGE.MAX_BYTES },
    deliveryType: 'authenticated',
    requiredPermission: PURPOSE_REQUIRED_PERMISSIONS.assets,
    allowsTicketId: false,
    cleanupEligible: true,
  },
  checklists: {
    purpose: 'checklists',
    allowedResourceTypes: ['image'],
    allowedFormatsByType: { image: MEDIA_LIMITS.IMAGE.ALLOWED_FORMATS },
    maxBytesByType: { image: MEDIA_LIMITS.IMAGE.MAX_BYTES },
    deliveryType: 'authenticated',
    requiredPermission: PURPOSE_REQUIRED_PERMISSIONS.checklists,
    allowsTicketId: false,
    cleanupEligible: true,
  },
  security_logs: {
    purpose: 'security_logs',
    allowedResourceTypes: ['image', 'video'],
    allowedFormatsByType: { image: MEDIA_LIMITS.IMAGE.ALLOWED_FORMATS, video: MEDIA_LIMITS.VIDEO.ALLOWED_FORMATS },
    maxBytesByType: { image: MEDIA_LIMITS.IMAGE.MAX_BYTES, video: MEDIA_LIMITS.VIDEO.MAX_BYTES },
    deliveryType: 'authenticated',
    requiredPermission: PURPOSE_REQUIRED_PERMISSIONS.security_logs,
    allowsTicketId: false,
    cleanupEligible: true,
  },
};

/**
 * Kiểm tra xem các biến môi trường Cloudinary có được cấu hình hợp lệ hay không
 */
export function isCloudinaryConfigured(): boolean {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();


  return Boolean(
    cloudName &&
    apiKey &&
    apiSecret &&
    cloudName !== 'your_cloud_name_here' &&
    apiKey !== 'your_api_key_here' &&
    apiSecret !== 'your_api_secret_here'
  );
}

/**
 * Lấy cấu hình Cloudinary hiện tại (nếu có)
 */
export function getCloudinaryConfig(): { cloudName: string; apiKey: string; apiSecret: string } | null {
  if (!isCloudinaryConfigured()) {
    return null;
  }
  return {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME!.trim(),
    apiKey: process.env.CLOUDINARY_API_KEY!.trim(),
    apiSecret: process.env.CLOUDINARY_API_SECRET!.trim(),
  };
}

/**
 * Lấy cấu hình Cloudinary và ném lỗi rõ ràng nếu thiếu (Fail-Fast)
 */
export function requireCloudinaryConfig(): { cloudName: string; apiKey: string; apiSecret: string } {
  const config = getCloudinaryConfig();
  if (!config) {
    throw new Error(
      'CLOUDINARY_NOT_CONFIGURED: Thiếu biến môi trường CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY hoặc CLOUDINARY_API_SECRET trên máy chủ.'
    );
  }
  return config;
}

/**
 * Khởi tạo Cloudinary SDK với cấu hình hiện tại
 */
export function initCloudinaryClient() {
  const config = getCloudinaryConfig();
  if (config) {
    cloudinary.config({
      cloud_name: config.cloudName,
      api_key: config.apiKey,
      api_secret: config.apiSecret,
      secure: true,
    });
  }
  return cloudinary;
}
