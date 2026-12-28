// =========================================================================
// PORTAL MODE CONFIGURATION (REAL MODE VS RUNTIME DEMO MODE)
// DEF-01 / DEF-02: Fail-Closed tuyệt đối ở Production build.
// - Khi PROD === true hoặc DEV !== true: LUÔN khóa về 'real', bỏ qua mọi sessionStorage tamper.
// - Ở Development: chỉ cho phép DEMO MODE khi VITE_ENABLE_DEMO_MODE === 'true'
//   (hoặc khi chạy unit test truyền tường minh input).
// =========================================================================

export type PortalMode = 'test' | 'real';

export const DEMO_MODE_STORAGE_KEY = 'unified_portal_demo_mode_v1';

let memoryDemoModeActive = false;

export interface PortalModeResolutionInput {
  portalModeEnv?: unknown;
  enableDemoEnv?: unknown;
  viteMode?: unknown;
  isProd?: unknown;
  isDev?: unknown;
}

export interface PortalModeConfig {
  mode: PortalMode;
  isTestMode: boolean;
  isRealMode: boolean;
  allowMultiSessionVault: boolean;
  allowActorSwitching: boolean;
  storageType: 'sessionStorage' | 'localStorage';
  label: string;
  shortLabel: string;
  description: string;
}

function readMetaEnv(): Record<string, unknown> | undefined {
  try {
    if (typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, unknown> }).env) {
      return (import.meta as { env?: Record<string, unknown> }).env;
    }
  } catch {
    // Ignore when import.meta.env is unavailable
  }
  return undefined;
}

function normalizeModeValue(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

/**
 * Kiểm tra môi trường hiện tại có được phép mở DEMO MODE hay không (Fail-Closed).
 * Production build LUÔN trả về false bất kể sessionStorage hay biến khác.
 */
export function isDemoModeAvailable(input?: PortalModeResolutionInput): boolean {
  const metaEnv = readMetaEnv();
  const rawIsProd = input && 'isProd' in input ? input.isProd : metaEnv?.PROD;
  const rawIsDev = input && 'isDev' in input ? input.isDev : metaEnv?.DEV;
  const rawViteMode = normalizeModeValue(
    input && 'viteMode' in input ? input.viteMode : metaEnv?.MODE
  );
  const rawPortalMode = normalizeModeValue(
    input && 'portalModeEnv' in input ? input.portalModeEnv : metaEnv?.VITE_PORTAL_MODE
  );
  const rawEnableDemo = normalizeModeValue(
    input && 'enableDemoEnv' in input ? input.enableDemoEnv : metaEnv?.VITE_ENABLE_DEMO_MODE
  );

  // Fail-Closed tuyệt đối: Production/staging hoặc không phải dev -> CẤM DEMO
  if (rawIsProd === true || rawViteMode === 'production' || rawViteMode === 'staging') {
    return false;
  }
  if (rawIsDev !== true) {
    return false;
  }

  return (
    rawEnableDemo === 'true' ||
    (rawViteMode === 'test' && rawPortalMode === 'test')
  );
}

export function isDemoSessionActive(input?: PortalModeResolutionInput): boolean {
  // DEF-02: Luôn kiểm tra build/env guard TRƯỚC khi đọc sessionStorage
  if (!isDemoModeAvailable(input)) {
    return false;
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      return sessionStorage.getItem(DEMO_MODE_STORAGE_KEY) === 'true';
    }
  } catch {
    // Fallback to memory flag when sessionStorage is unavailable
  }
  return memoryDemoModeActive;
}

export function setDemoSessionActive(active: boolean, input?: PortalModeResolutionInput): void {
  if (active && !isDemoModeAvailable(input)) {
    memoryDemoModeActive = false;
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem(DEMO_MODE_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
    return;
  }

  memoryDemoModeActive = active;
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (active) {
        sessionStorage.setItem(DEMO_MODE_STORAGE_KEY, 'true');
      } else {
        sessionStorage.removeItem(DEMO_MODE_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Xác định chế độ Portal theo biến môi trường (giữ Fail-Closed cho static build).
 */
export function resolvePortalMode(input?: PortalModeResolutionInput): PortalMode {
  const metaEnv = readMetaEnv();
  const rawEnvMode = normalizeModeValue(
    input && 'portalModeEnv' in input ? input.portalModeEnv : metaEnv?.VITE_PORTAL_MODE
  );
  const rawViteMode = normalizeModeValue(
    input && 'viteMode' in input ? input.viteMode : metaEnv?.MODE
  );
  const rawIsProd = input && 'isProd' in input ? input.isProd : metaEnv?.PROD;
  const rawIsDev = input && 'isDev' in input ? input.isDev : metaEnv?.DEV;

  // Fail-Closed tuyệt đối: Production build luôn khóa về REAL MODE
  if (rawIsProd === true || rawViteMode === 'production' || rawViteMode === 'staging') {
    return 'real';
  }

  // Chỉ bật TEST MODE khi cả 4 điều kiện đều khớp nghiêm ngặt
  if (
    rawIsDev === true &&
    rawIsProd === false &&
    rawViteMode === 'test' &&
    rawEnvMode === 'test'
  ) {
    return 'test';
  }

  return 'real';
}

export function getPortalMode(input?: PortalModeResolutionInput): PortalMode {
  if (!isDemoModeAvailable(input)) {
    return 'real';
  }
  if (isDemoSessionActive(input)) {
    return 'test';
  }
  return resolvePortalMode(input);
}

export function isTestPortalMode(mode: PortalMode = getPortalMode()): boolean {
  return mode === 'test';
}

export function getPortalModeConfig(mode: PortalMode = getPortalMode()): PortalModeConfig {
  if (mode === 'test') {
    return {
      mode: 'test',
      isTestMode: true,
      isRealMode: false,
      allowMultiSessionVault: true,
      allowActorSwitching: true,
      storageType: 'sessionStorage',
      label: 'DEMO MODE',
      shortLabel: 'DEMO',
      description: 'Chế độ DEMO phát triển nội bộ (chuyển đổi vai trò bằng JWT thật)',
    };
  }

  return {
    mode: 'real',
    isTestMode: false,
    isRealMode: true,
    allowMultiSessionVault: false,
    allowActorSwitching: false,
    storageType: 'localStorage',
    label: 'CHẾ ĐỘ VẬN HÀNH',
    shortLabel: 'VẬN HÀNH',
    description: 'Môi trường vận hành chuẩn phân quyền (1 phiên duy nhất theo vai trò)',
  };
}
