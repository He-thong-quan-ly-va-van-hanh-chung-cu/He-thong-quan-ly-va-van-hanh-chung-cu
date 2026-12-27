// =========================================================================
// SAFE RFC-4180 CSV GENERATOR WITH FORMULA INJECTION PROTECTION (PROMPT 9/10)
//   - UTF-8 BOM cho tương thích Excel
//   - Trung hòa công thức độc hại: =, +, -, @, \t, \r, \n (kể cả có khoảng trắng / control char đứng trước)
//   - Giữ nguyên số âm hợp lệ CHỈ cho cột số đáng tin cậy (isTrustedNumeric = true)
// =========================================================================

export interface ExportColumn {
  key: string;
  label: string;
  isNumeric?: boolean;
}

export interface ExportMetadata {
  reportType: string;
  snapshotAt: string;
  timezone: string;
  filters: Record<string, unknown>;
  rowCount: number;
}

const LEADING_CONTROL_RE = /^[\u0000-\u001F\u007F]+/;
const TRUSTED_NUMERIC_RE = /^-?\d+(?:\.\d+)?$/;
const DANGEROUS_PREFIX_RE = /^[=+\-@\t\r\n]/;

/**
 * Trung hòa CSV/Spreadsheet Formula Injection.
 */
export function neutralizeCsvFormula(rawValue: unknown, isTrustedNumeric = false): string {
  if (rawValue === null || rawValue === undefined) return '';
  if (rawValue instanceof Date) return rawValue.toISOString();
  if (typeof rawValue === 'number') {
    if (!Number.isFinite(rawValue)) return '';
    return String(rawValue);
  }
  if (typeof rawValue === 'boolean') return rawValue ? 'true' : 'false';

  const str = String(rawValue);
  if (str === '') return '';

  const trimmed = str.trim();
  if (isTrustedNumeric && TRUSTED_NUMERIC_RE.test(trimmed)) {
    return trimmed;
  }

  // Kiểm tra cả chuỗi gốc, chuỗi bỏ control char đầu và chuỗi bỏ whitespace/control char đầu
  const noLeadingCtrl = str.replace(LEADING_CONTROL_RE, '');
  const noLeadingWsAndCtrl = str.replace(/^[\s\u0000-\u001F\u007F]+/, '');

  if (
    DANGEROUS_PREFIX_RE.test(str) ||
    DANGEROUS_PREFIX_RE.test(noLeadingCtrl) ||
    DANGEROUS_PREFIX_RE.test(noLeadingWsAndCtrl)
  ) {
    return `'${str}`;
  }

  return str;
}

function escapeCsvCell(value: string): string {
  if (value.includes('"') || value.includes(',') || value.includes('\n') || value.includes('\r')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function buildSafeCsvBuffer(opts: {
  columns: ExportColumn[];
  rows: Array<Record<string, unknown>>;
  metadata: ExportMetadata;
}): Buffer {
  const chunks: string[] = [];

  // Metadata comment lines (sanitized so metadata values cannot inject formulas either)
  const metaPairs: Array<[string, unknown]> = [
    ['report_type', opts.metadata.reportType],
    ['snapshot_at', opts.metadata.snapshotAt],
    ['timezone', opts.metadata.timezone],
    ['row_count', opts.metadata.rowCount],
    ['filters', JSON.stringify(opts.metadata.filters || {})],
  ];
  for (const [k, v] of metaPairs) {
    const line = `# ${k}: ${String(v ?? '').replace(/[\r\n]+/g, ' ')}`;
    chunks.push(`${escapeCsvCell(neutralizeCsvFormula(line, false))}\r\n`);
  }

  // Header row
  const headerLine = opts.columns
    .map((col) => escapeCsvCell(neutralizeCsvFormula(col.label, false)))
    .join(',');
  chunks.push(`${headerLine}\r\n`);

  // Data rows
  for (const row of opts.rows) {
    const cells = opts.columns.map((col) =>
      escapeCsvCell(neutralizeCsvFormula(row[col.key], Boolean(col.isNumeric)))
    );
    chunks.push(`${cells.join(',')}\r\n`);
  }

  // UTF-8 BOM
  return Buffer.concat([Buffer.from('\uFEFF', 'utf8'), Buffer.from(chunks.join(''), 'utf8')]);
}
