// =========================================================================
// OWASP INPUT SANITIZATION & PROTOTYPE POLLUTION GUARD (PROMPT 10/10)
// Rejects requests containing dangerous own keys (__proto__, constructor,
// prototype) anywhere in req.body, req.query, or req.params (bounded depth).
// =========================================================================

import { Request, Response, NextFunction } from 'express';

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_INSPECTION_DEPTH = 20;

export function findDangerousObjectKey(value: unknown, depth = 0): string | null {
  if (depth > MAX_INSPECTION_DEPTH) {
    return '__MAX_DEPTH_EXCEEDED__';
  }
  if (value === null || typeof value !== 'object') {
    return null;
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const found = findDangerousObjectKey(value[i], depth + 1);
      if (found) return found;
    }
    return null;
  }

  const keys = Object.keys(value as Record<string, unknown>);
  for (const key of keys) {
    if (DANGEROUS_KEYS.has(key)) {
      return key;
    }
    const found = findDangerousObjectKey((value as Record<string, unknown>)[key], depth + 1);
    if (found) return found;
  }

  // Also explicitly inspect non-enumerable own property '__proto__' if defined via Object.defineProperty / JSON.parse
  if (Object.prototype.hasOwnProperty.call(value, '__proto__')) {
    return '__proto__';
  }

  return null;
}

const RAW_QUERY_POLLUTION_RE = /(?:^|[?&])(?:__proto__|constructor|prototype)(?:[=\[&]|$)/i;

export function sanitizeInputMiddleware(req: Request, res: Response, next: NextFunction): void {
  const rawQueryIdx = (req.originalUrl || req.url || '').indexOf('?');
  if (rawQueryIdx >= 0) {
    const rawQuery = (req.originalUrl || req.url).slice(rawQueryIdx);
    let decodedQuery = rawQuery;
    try {
      decodedQuery = decodeURIComponent(rawQuery);
    } catch {
      // keep rawQuery if malformed percent-encoding
    }
    if (RAW_QUERY_POLLUTION_RE.test(rawQuery) || RAW_QUERY_POLLUTION_RE.test(decodedQuery)) {
      res.status(400).json({
        success: false,
        data: null,
        message: 'Dữ liệu đầu vào (query) chứa thuộc tính bị cấm.',
      });
      return;
    }
  }

  const sources: Array<[string, unknown]> = [
    ['body', req.body],
    ['query', req.query],
    ['params', req.params],
  ];

  for (const [sourceName, payload] of sources) {
    const dangerousKey = findDangerousObjectKey(payload);
    if (dangerousKey) {
      if (dangerousKey === '__MAX_DEPTH_EXCEEDED__') {
        res.status(400).json({
          success: false,
          data: null,
          message: `Cấu trúc dữ liệu đầu vào (${sourceName}) vượt quá độ sâu cho phép.`,
        });
        return;
      }
      res.status(400).json({
        success: false,
        data: null,
        message: `Dữ liệu đầu vào (${sourceName}) chứa thuộc tính bị cấm.`,
      });
      return;
    }
  }

  next();
}
