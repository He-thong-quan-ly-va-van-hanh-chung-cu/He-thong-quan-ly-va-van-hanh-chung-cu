// =========================================================================
// BUILDING CONFIG SERVICE (Singleton id = 1 cho một tòa chung cư duy nhất)
// =========================================================================

import { Role } from '@prisma/client';
import prisma from '../../database/prisma';
import { userHasPermission } from '../rbac/rbac.service';
import { validateFinanceCategory } from '../finance/budget-scope.util';

export const NUMERIC_APPROVAL_THRESHOLD_KEYS = [
  'expenseAdminMax',
  'requireBqtAbove',
  'invoiceBqtAbove',
  'adjustmentBqtAbove',
  'reversalBqtAbove',
] as const;

export const ALLOWED_APPROVAL_THRESHOLD_KEYS = new Set<string>([
  ...NUMERIC_APPROVAL_THRESHOLD_KEYS,
  'allowUnbudgetedExpenses',
  'requireApprovedBudgetCategories',
  'unbudgetedAllowedCategories',
]);

export const DEFAULT_APPROVAL_THRESHOLDS: Record<string, number> = {
  expenseAdminMax: 5000000,
  requireBqtAbove: 20000000,
  invoiceBqtAbove: 20000000,
  adjustmentBqtAbove: 5000000,
  reversalBqtAbove: 5000000,
};

/**
 * Gộp an toàn approvalThresholds hiện tại với bản vá từng phần:
 *   - Các key bị bỏ qua trong patch được GIỮ NGUYÊN (không bao giờ bị xóa ngầm).
 *   - Chỉ key mang giá trị null rõ ràng (sau khi validate confirmDisableThresholds=true) mới bị gỡ bỏ.
 */
export function mergeApprovalThresholds(
  existing: unknown,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const base: Record<string, unknown> =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : { ...DEFAULT_APPROVAL_THRESHOLDS };

  for (const [k, v] of Object.entries(patch)) {
    if (!ALLOWED_APPROVAL_THRESHOLD_KEYS.has(k)) continue;
    if (v === null) {
      delete base[k];
    } else if (v !== undefined) {
      base[k] = v;
    }
  }
  return base;
}

export interface BuildingConfigValidationResult {
  isValid: boolean;
  errors: string[];
  parsed?: {
    buildingName?: string;
    address?: string | null;
    logoUrl?: string | null;
    workingHours?: string | null;
    contactPhone?: string | null;
    contactEmail?: string | null;
    hotlines?: Array<{ label: string; phone: string }> | null;
    bankId?: string | null;
    bankAccountNo?: string | null;
    bankAccountName?: string | null;
    defaultSlaHours?: Record<string, number> | null;
    approvalThresholds?: Record<string, unknown>;
    allowPartialPayment?: boolean;
    allowBillingNonOccupiedRooms?: boolean;
  };
}

export async function getOrCreateBuildingConfig(dbClient: any = prisma) {
  let config = await dbClient.buildingConfig.findUnique({ where: { id: 1 } });
  if (!config) {
    config = await dbClient.buildingConfig.create({
      data: {
        id: 1,
        buildingName: 'Tòa nhà chung cư (Chưa cấu hình)',
        address: null,
        logoUrl: null,
        workingHours: '08:00 - 17:30 (Thứ 2 - Thứ 7)',
        contactPhone: null,
        contactEmail: null,
        hotlines: [
          { label: 'PCCC', phone: '114' },
          { label: 'Công an', phone: '113' },
          { label: 'Cấp cứu', phone: '115' },
        ],
        bankId: null,
        bankAccountNo: null,
        bankAccountName: null,
        defaultSlaHours: { LOW: 72, MEDIUM: 48, HIGH: 24, URGENT: 4 },
        approvalThresholds: {
          expenseAdminMax: 5000000,
          requireBqtAbove: 20000000,
          invoiceBqtAbove: 20000000,
          adjustmentBqtAbove: 5000000,
          reversalBqtAbove: 5000000,
        },
        allowPartialPayment: false,
        allowBillingNonOccupiedRooms: false,
      },
    });
  }
  return config;
}

export function sanitizePublicBuildingConfig(
  config: any,
  viewer: { role: Role; permissions?: string[] }
) {
  const canViewBankInfo =
    viewer.role === Role.RESIDENT ||
    userHasPermission(viewer, 'invoices.view') ||
    userHasPermission(viewer, 'settings.view');

  return {
    buildingName: config.buildingName,
    address: config.address,
    logoUrl: config.logoUrl,
    workingHours: config.workingHours,
    contactPhone: config.contactPhone,
    contactEmail: config.contactEmail,
    hotlines: config.hotlines,
    ...(canViewBankInfo
      ? {
          bankId: config.bankId,
          bankAccountNo: config.bankAccountNo,
          bankAccountName: config.bankAccountName,
        }
      : {}),
    allowPartialPayment: Boolean(config.allowPartialPayment),
  };
}

function isBlockedSsrfHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }

  // IPv6 private / link-local / loopback / unique-local / IPv4-mapped checks
  if (host.includes(':')) {
    if (
      host === '::1' ||
      host.startsWith('fe80:') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('::ffff:')
    ) {
      return true;
    }
  }

  // IPv4 RFC1918, loopback, link-local (AWS/GCP/Azure metadata 169.254.169.254), unspecified, CGNAT
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  return false;
}

export function validateSafeLogoUrl(rawUrl: string): { ok: boolean; normalized?: string; error?: string } {
  const trimmed = rawUrl.trim();
  if (trimmed.length > 500) {
    return { ok: false, error: 'Logo URL không được vượt quá 500 ký tự.' };
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Logo URL không đúng định dạng URL hợp lệ.' };
  }

  const isProd = (process.env.NODE_ENV || '').toLowerCase() === 'production';
  if (isProd && parsedUrl.protocol !== 'https:') {
    return { ok: false, error: 'Ở môi trường production, Logo URL bắt buộc sử dụng giao thức https://.' };
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    return { ok: false, error: 'Logo URL phải là đường dẫn http:// hoặc https:// hợp lệ.' };
  }
  if (parsedUrl.username || parsedUrl.password) {
    return { ok: false, error: 'Logo URL không được chứa thông tin đăng nhập nhúng (user:pass@).' };
  }
  if (isBlockedSsrfHost(parsedUrl.hostname)) {
    return { ok: false, error: 'Logo URL không được trỏ tới localhost, địa chỉ mạng nội bộ hoặc metadata endpoint.' };
  }
  return { ok: true, normalized: parsedUrl.toString() };
}

export function validateBuildingConfigInput(raw: any): BuildingConfigValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { isValid: false, errors: ['Dữ liệu cấu hình không hợp lệ.'] };
  }

  const parsed: NonNullable<BuildingConfigValidationResult['parsed']> = {};

  if (raw.buildingName !== undefined) {
    if (typeof raw.buildingName !== 'string' || raw.buildingName.trim().length < 2 || raw.buildingName.trim().length > 150) {
      errors.push('Tên tòa nhà phải từ 2 đến 150 ký tự.');
    } else {
      parsed.buildingName = raw.buildingName.trim();
    }
  }

  const optionalStringFields: Array<{ key: 'address' | 'workingHours' | 'contactPhone' | 'contactEmail' | 'bankId' | 'bankAccountNo' | 'bankAccountName'; max: number; label: string }> = [
    { key: 'address', max: 300, label: 'Địa chỉ' },
    { key: 'workingHours', max: 120, label: 'Giờ làm việc' },
    { key: 'contactPhone', max: 30, label: 'Số điện thoại liên hệ' },
    { key: 'contactEmail', max: 120, label: 'Email liên hệ' },
    { key: 'bankId', max: 40, label: 'Mã/Tên ngân hàng' },
    { key: 'bankAccountNo', max: 50, label: 'Số tài khoản ngân hàng' },
    { key: 'bankAccountName', max: 120, label: 'Tên chủ tài khoản' },
  ];

  for (const field of optionalStringFields) {
    if (raw[field.key] !== undefined) {
      if (raw[field.key] === null || String(raw[field.key]).trim() === '') {
        parsed[field.key] = null;
      } else if (typeof raw[field.key] !== 'string' || raw[field.key].trim().length > field.max) {
        errors.push(`${field.label} không được vượt quá ${field.max} ký tự.`);
      } else {
        parsed[field.key] = raw[field.key].trim();
      }
    }
  }

  if (raw.contactEmail && parsed.contactEmail) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(parsed.contactEmail)) {
      errors.push('Email liên hệ không đúng định dạng.');
    }
  }

  if (raw.logoUrl !== undefined) {
    if (raw.logoUrl === null || String(raw.logoUrl).trim() === '') {
      parsed.logoUrl = null;
    } else if (typeof raw.logoUrl !== 'string') {
      errors.push('Logo URL phải là chuỗi đường dẫn hợp lệ (tối đa 500 ký tự).');
    } else {
      const check = validateSafeLogoUrl(raw.logoUrl);
      if (!check.ok || !check.normalized) {
        errors.push(check.error || 'Logo URL không hợp lệ.');
      } else {
        parsed.logoUrl = check.normalized;
      }
    }
  }

  if (raw.hotlines !== undefined) {
    if (raw.hotlines === null) {
      parsed.hotlines = null;
    } else if (!Array.isArray(raw.hotlines) || raw.hotlines.length > 10) {
      errors.push('Danh sách đường dây nóng tối đa 10 mục.');
    } else {
      const cleanHotlines: Array<{ label: string; phone: string }> = [];
      for (const item of raw.hotlines) {
        const label = typeof item?.label === 'string' ? item.label.trim() : '';
        const phone = typeof item?.phone === 'string' ? item.phone.trim() : '';
        if (!label || !phone || label.length > 60 || phone.length > 30) {
          errors.push('Mỗi đường dây nóng phải có nhãn (<=60 ký tự) và số điện thoại (<=30 ký tự).');
          break;
        }
        cleanHotlines.push({ label, phone });
      }
      parsed.hotlines = cleanHotlines;
    }
  }

  if (raw.defaultSlaHours !== undefined) {
    if (raw.defaultSlaHours === null) {
      parsed.defaultSlaHours = null;
    } else if (typeof raw.defaultSlaHours !== 'object' || Array.isArray(raw.defaultSlaHours)) {
      errors.push('Cấu hình SLA mặc định không hợp lệ.');
    } else {
      const cleanSla: Record<string, number> = {};
      for (const k of ['LOW', 'MEDIUM', 'HIGH', 'URGENT']) {
        const v = Number(raw.defaultSlaHours[k]);
        if (raw.defaultSlaHours[k] !== undefined) {
          if (!Number.isFinite(v) || v <= 0 || v > 720) {
            errors.push(`SLA cho mức ${k} phải nằm trong khoảng 1–720 giờ.`);
          } else {
            cleanSla[k] = Math.round(v);
          }
        }
      }
      parsed.defaultSlaHours = cleanSla;
    }
  }

  if (raw.approvalThresholds !== undefined) {
    if (
      raw.approvalThresholds === null ||
      typeof raw.approvalThresholds !== 'object' ||
      Array.isArray(raw.approvalThresholds)
    ) {
      errors.push('approvalThresholds phải là JSON object hợp lệ (không chấp nhận null hoặc rỗng).');
    } else {
      const providedKeys = Object.keys(raw.approvalThresholds);
      if (providedKeys.length === 0) {
        errors.push('approvalThresholds không được là object rỗng.');
      }
      const confirmDisable = raw.confirmDisableThresholds === true;
      const cleanThresh: Record<string, unknown> = {};
      for (const k of providedKeys) {
        if (!ALLOWED_APPROVAL_THRESHOLD_KEYS.has(k)) {
          errors.push(`Khóa approvalThresholds không hợp lệ: ${k}.`);
          continue;
        }
        const val = raw.approvalThresholds[k];
        if (k === 'allowUnbudgetedExpenses') {
          if (typeof val !== 'boolean') {
            errors.push('approvalThresholds.allowUnbudgetedExpenses phải là boolean.');
          } else {
            cleanThresh[k] = val;
          }
          continue;
        }
        if (k === 'requireApprovedBudgetCategories') {
          if (val === null) {
            if (!confirmDisable) {
              errors.push('Xóa cấu hình requireApprovedBudgetCategories yêu cầu confirmDisableThresholds=true.');
            } else {
              cleanThresh[k] = null;
            }
          } else if (!Array.isArray(val) || val.length > 50) {
            errors.push('requireApprovedBudgetCategories phải là mảng tối đa 50 danh mục.');
          } else {
            const normSet = new Set<string>();
            let invalidItem = false;
            for (const item of val) {
              if (typeof item !== 'string') {
                errors.push('Mỗi phần tử trong requireApprovedBudgetCategories phải là chuỗi 1–80 ký tự.');
                invalidItem = true;
                break;
              }
              const trimmedItem = item.trim();
              if (trimmedItem === '*') {
                normSet.add('*');
                continue;
              }
              const check = validateFinanceCategory(item);
              if (!check.isValid) {
                errors.push(`Danh mục requireApprovedBudgetCategories không hợp lệ: ${check.error}`);
                invalidItem = true;
                break;
              }
              normSet.add(check.normalized);
            }
            if (!invalidItem) {
              cleanThresh[k] = Array.from(normSet);
            }
          }
          continue;
        }
        if (k === 'unbudgetedAllowedCategories') {
          if (val === null) {
            if (!confirmDisable) {
              errors.push('Xóa cấu hình unbudgetedAllowedCategories yêu cầu confirmDisableThresholds=true.');
            } else {
              cleanThresh[k] = null;
            }
          } else if (!Array.isArray(val) || val.length > 50) {
            errors.push('unbudgetedAllowedCategories phải là mảng tối đa 50 danh mục.');
          } else {
            const normSet = new Set<string>();
            let invalidItem = false;
            for (const item of val) {
              if (typeof item !== 'string') {
                errors.push('Mỗi phần tử trong unbudgetedAllowedCategories phải là chuỗi 1–80 ký tự.');
                invalidItem = true;
                break;
              }
              if (item.trim() === '*') {
                errors.push('unbudgetedAllowedCategories không được chứa ký tự đại diện "*". Dùng allowUnbudgetedExpenses=true nếu muốn bật opt-in toàn cục.');
                invalidItem = true;
                break;
              }
              const check = validateFinanceCategory(item);
              if (!check.isValid) {
                errors.push(`Danh mục unbudgetedAllowedCategories không hợp lệ: ${check.error}`);
                invalidItem = true;
                break;
              }
              normSet.add(check.normalized);
            }
            if (!invalidItem) {
              cleanThresh[k] = Array.from(normSet);
            }
          }
          continue;
        }
        if (val === null) {
          if (!confirmDisable) {
            errors.push(`Gỡ bỏ ngưỡng phê duyệt ${k} yêu cầu confirmDisableThresholds=true.`);
          } else {
            cleanThresh[k] = null;
          }
        } else if (val === undefined || val === '' || typeof val === 'boolean') {
          errors.push(`Ngưỡng phê duyệt ${k} phải là số > 0 (không chấp nhận rỗng hoặc boolean).`);
        } else {
          const v = Number(val);
          if (!Number.isFinite(v) || v <= 0) {
            errors.push(`Ngưỡng phê duyệt ${k} phải > 0 (nếu muốn gỡ bỏ ngưỡng, truyền null kèm confirmDisableThresholds=true).`);
          } else {
            cleanThresh[k] = Math.round(v);
          }
        }
      }
      if (Object.keys(cleanThresh).length > 0) {
        parsed.approvalThresholds = cleanThresh;
      }
    }
  }

  if (raw.allowPartialPayment !== undefined) {
    if (typeof raw.allowPartialPayment !== 'boolean') {
      errors.push('Cờ allowPartialPayment phải là boolean (true/false).');
    } else {
      parsed.allowPartialPayment = raw.allowPartialPayment;
    }
  }

  if (raw.allowBillingNonOccupiedRooms !== undefined) {
    if (typeof raw.allowBillingNonOccupiedRooms !== 'boolean') {
      errors.push('Cờ allowBillingNonOccupiedRooms phải là boolean (true/false).');
    } else {
      parsed.allowBillingNonOccupiedRooms = raw.allowBillingNonOccupiedRooms;
    }
  }

  if (Object.keys(parsed).length === 0 && errors.length === 0) {
    errors.push('Không có trường cấu hình nào được cung cấp để cập nhật.');
  }

  return {
    isValid: errors.length === 0,
    errors,
    parsed: errors.length === 0 ? parsed : undefined,
  };
}
