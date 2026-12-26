// =========================================================================
// AUDIT LOG REDACTION POLICY
// Tuyệt đối không lưu password, hash, JWT, secret, OTP, tokenHash vào AuditLog
// =========================================================================

const SENSITIVE_KEY_PATTERN =
  /(password|passwd|pwd|secret|token|jwt|otp|api[_-]?key|authorization|cookie|credential|private[_-]?key|tokenHash|intentToken|signature)/i;

const BCRYPT_PATTERN = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

const MAX_DEPTH = 6;
const MAX_ARRAY_LENGTH = 50;
const MAX_STRING_LENGTH = 2000;

export function redactAuditValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > MAX_DEPTH) return '[TRUNCATED]';

  if (typeof value === 'string') {
    if (BCRYPT_PATTERN.test(value) || JWT_PATTERN.test(value)) {
      return '[REDACTED]';
    }
    if (value.length > MAX_STRING_LENGTH) {
      return `${value.slice(0, MAX_STRING_LENGTH)}...[TRUNCATED]`;
    }
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY_LENGTH).map((item) => redactAuditValue(item, depth + 1));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactAuditValue(val, depth + 1);
      }
    }
    return out;
  }

  return String(value);
}

export function redactAuditPayload(data: unknown): Record<string, unknown> | null {
  if (data === null || data === undefined) return null;
  if (typeof data !== 'object' || Array.isArray(data)) {
    return { value: redactAuditValue(data, 1) };
  }
  return redactAuditValue(data, 0) as Record<string, unknown>;
}
