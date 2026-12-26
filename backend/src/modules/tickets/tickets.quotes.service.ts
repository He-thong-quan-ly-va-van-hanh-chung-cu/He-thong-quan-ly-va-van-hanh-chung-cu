// =========================================================================
// DỊCH VỤ BÁO GIÁ SỬA CHỮA CÓ PHÍ (TicketQuote & TicketQuoteLine)
// - Tính toán chính xác bằng Prisma.Decimal (tuyệt đối không tin totalAmount từ client)
// - Kiểm soát Maker-Checker: approvedById !== createdById
// - Kiểm soát Gate thi công PAID_REPAIR: chỉ khi có báo giá ACCEPTED mới được phân công/bắt đầu
// =========================================================================

import { Prisma, TicketQuoteStatus } from '@prisma/client';
import prisma from '../../database/prisma';

export interface ParsedQuoteLineInput {
  description: string;
  category: string | null;
  quantity: Prisma.Decimal;
  unit: string;
  unitPrice: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
}

export interface QuoteValidationResult {
  isValid: boolean;
  errors: string[];
  lines?: ParsedQuoteLineInput[];
  totalAmount?: Prisma.Decimal;
  note?: string | null;
  validUntil?: Date | null;
}

const MAX_QUOTE_LINES = 50;
const MAX_MONEY_AMOUNT = new Prisma.Decimal('9999999999.99'); // DECIMAL(12,2)
const MAX_QUANTITY = new Prisma.Decimal('99999999.99'); // DECIMAL(10,2)

function parseStrictDecimal(raw: unknown, scale = 2): Prisma.Decimal | null {
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') {
    return null;
  }
  const str = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  if (!str || !/^-?\d+(\.\d+)?$/.test(str)) {
    return null;
  }
  const dec = new Prisma.Decimal(str);
  if (!dec.isFinite()) return null;
  return dec.toDecimalPlaces(scale, Prisma.Decimal.ROUND_HALF_UP);
}

/**
 * Validate danh sách hạng mục báo giá và tự tính tổng bằng Prisma.Decimal.
 * Bỏ qua hoàn toàn mọi totalAmount / lineTotal client gửi lên.
 */
export function validateQuoteInput(body: any): QuoteValidationResult {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Dữ liệu báo giá không đúng định dạng JSON.'] };
  }

  const rawLines = body.lines;
  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    errors.push('Báo giá phải có ít nhất 1 hạng mục chi phí (lines).');
    return { isValid: false, errors };
  }
  if (rawLines.length > MAX_QUOTE_LINES) {
    errors.push(`Báo giá chỉ được phép tối đa ${MAX_QUOTE_LINES} hạng mục.`);
    return { isValid: false, errors };
  }

  const parsedLines: ParsedQuoteLineInput[] = [];
  let totalAmount = new Prisma.Decimal('0.00');

  for (let i = 0; i < rawLines.length; i++) {
    const item = rawLines[i];
    const idx = i + 1;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`Hạng mục #${idx} không hợp lệ.`);
      continue;
    }

    const description = typeof item.description === 'string' ? item.description.trim() : '';
    const unit = typeof item.unit === 'string' ? item.unit.trim() : '';
    const category =
      item.category !== undefined && item.category !== null && String(item.category).trim()
        ? String(item.category).trim().slice(0, 60)
        : null;

    if (description.length < 2 || description.length > 300) {
      errors.push(`Hạng mục #${idx}: mô tả phải từ 2 đến 300 ký tự.`);
    }
    if (unit.length < 1 || unit.length > 30) {
      errors.push(`Hạng mục #${idx}: đơn vị tính (unit) phải từ 1 đến 30 ký tự.`);
    }

    const quantity = parseStrictDecimal(item.quantity, 2);
    if (!quantity || quantity.lte(0) || quantity.gt(MAX_QUANTITY)) {
      errors.push(`Hạng mục #${idx}: số lượng (quantity) phải là số dương hợp lệ.`);
      continue;
    }

    const unitPrice = parseStrictDecimal(item.unitPrice, 2);
    if (!unitPrice || unitPrice.lt(0) || unitPrice.gt(MAX_MONEY_AMOUNT)) {
      errors.push(`Hạng mục #${idx}: đơn giá (unitPrice) phải >= 0 và nằm trong giới hạn cho phép.`);
      continue;
    }

    const lineTotal = quantity.mul(unitPrice).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    if (lineTotal.gt(MAX_MONEY_AMOUNT)) {
      errors.push(`Hạng mục #${idx}: thành tiền vượt giới hạn DECIMAL(12,2).`);
      continue;
    }

    totalAmount = totalAmount.plus(lineTotal);
    parsedLines.push({ description, category, quantity, unit, unitPrice, lineTotal });
  }

  if (totalAmount.gt(MAX_MONEY_AMOUNT)) {
    errors.push('Tổng giá trị báo giá vượt giới hạn DECIMAL(12,2).');
  }

  let note: string | null = null;
  if (body.note !== undefined && body.note !== null) {
    if (typeof body.note !== 'string') {
      errors.push('Ghi chú báo giá phải là chuỗi văn bản.');
    } else {
      const trimmed = body.note.trim();
      if (trimmed.length > 1000) {
        errors.push('Ghi chú báo giá không được vượt quá 1000 ký tự.');
      }
      note = trimmed || null;
    }
  }

  let validUntil: Date | null = null;
  if (body.validUntil !== undefined && body.validUntil !== null && String(body.validUntil).trim() !== '') {
    const parsedDate = new Date(body.validUntil);
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.getTime() <= Date.now()) {
      errors.push('Hạn hiệu lực báo giá (validUntil) phải là thời điểm trong tương lai.');
    } else {
      validUntil = parsedDate;
    }
  }

  if (errors.length > 0) {
    return { isValid: false, errors };
  }

  return {
    isValid: true,
    errors: [],
    lines: parsedLines,
    totalAmount,
    note,
    validUntil,
  };
}

/**
 * Kiểm tra ràng buộc Maker-Checker cho báo giá (tuyệt đối cấm tự duyệt).
 */
export function canApproveQuoteMakerChecker(createdById: number, approverUserId: number): boolean {
  return Number.isInteger(createdById) && Number.isInteger(approverUserId) && createdById !== approverUserId;
}

/**
 * Kiểm tra xem Ticket đã có báo giá được cư dân chấp nhận (ACCEPTED) hợp lệ hay chưa.
 */
export async function hasAcceptedQuoteForTicket(
  ticketId: number,
  dbClient: any = prisma
): Promise<boolean> {
  if (typeof dbClient?.ticketQuote?.findFirst !== 'function') {
    return false;
  }
  const accepted = await dbClient.ticketQuote.findFirst({
    where: {
      ticketId,
      status: TicketQuoteStatus.ACCEPTED,
    },
    select: { id: true },
  });
  return Boolean(accepted);
}

/**
 * Kiểm tra tính hợp lệ của số tiền hiển thị từ Decimal (chuyển string 2 chữ số thập phân).
 */
export function serializeQuote(quote: any): any {
  if (!quote) return quote;
  return {
    ...quote,
    totalAmount:
      quote.totalAmount !== undefined && quote.totalAmount !== null
        ? new Prisma.Decimal(quote.totalAmount).toFixed(2)
        : '0.00',
    lines: Array.isArray(quote.lines)
      ? quote.lines.map((l: any) => ({
          ...l,
          quantity: new Prisma.Decimal(l.quantity).toFixed(2),
          unitPrice: new Prisma.Decimal(l.unitPrice).toFixed(2),
          lineTotal: new Prisma.Decimal(l.lineTotal).toFixed(2),
        }))
      : [],
  };
}
