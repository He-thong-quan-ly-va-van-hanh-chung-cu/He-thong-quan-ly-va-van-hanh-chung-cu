// =========================================================================
// TIỆN ÍCH KIỂM TRA HỢP LỆ VÀ XÁC THỰC DỮ LIỆU PHÂN HỆ HÓA ĐƠN & BIỂU PHÍ
// Prompt 4/10: Tách bạch electricFee vs otherFee, hỗ trợ InvoiceLineItem,
//              không tin tổng tiền client gửi, hỗ trợ allowPartialPayment động.
// =========================================================================
import {
  InvoiceLineCategory,
  InvoiceLineSourceType,
  InvoiceStatus,
  PaymentMethod,
  Prisma,
} from '@prisma/client';
import { containsBase64Payload, parsePositiveInt } from '../../common/utils/validation';
import {
  MAX_QUANTITY_10_2,
  parseStrictDecimal,
  roundVndHalfUp,
  summarizeInvoiceLineItems,
} from '../finance/finance.policy';

export interface ValidationResult {
  isValid: boolean;
  errors: string[];
}

export const MAX_SAFE_FEE_DECIMAL = new Prisma.Decimal('999999999.99');
export const MAX_INVOICE_TOTAL_DECIMAL = new Prisma.Decimal('9999999999.99');
const MAX_LINE_ITEMS = 100;

export interface ParsedInvoiceLineInput {
  category: InvoiceLineCategory;
  description: string;
  quantity: Prisma.Decimal;
  unit: string;
  unitPrice: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
  sourceType: InvoiceLineSourceType;
  sourceTariffId?: number | null;
}

export function isValidMonthFormat(rawMonth: unknown): boolean {
  if (typeof rawMonth !== 'string') return false;
  const trimmed = rawMonth.trim();
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(trimmed)) return true;
  if (/^(0[1-9]|1[0-2])\/\d{4}$/.test(trimmed)) return true;
  return false;
}

export function normalizeMonth(rawMonth: unknown): string {
  if (typeof rawMonth !== 'string' || !rawMonth.trim()) {
    throw new Error('Định dạng tháng không hợp lệ. Vui lòng nhập định dạng YYYY-MM (ví dụ: "2026-10") hoặc MM/YYYY.');
  }

  const trimmed = rawMonth.trim();
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(trimmed)) {
    return trimmed;
  }

  const match = trimmed.match(/^(0[1-9]|1[0-2])\/(\d{4})$/);
  if (match) {
    return `${match[2]}-${match[1]}`;
  }

  throw new Error('Định dạng tháng không hợp lệ. Vui lòng nhập định dạng YYYY-MM (ví dụ: "2026-10") hoặc MM/YYYY.');
}

export function parseSafeDecimal(
  val: unknown,
  fieldName: string,
  defaultValue = '0',
  maxAllowed: Prisma.Decimal = MAX_SAFE_FEE_DECIMAL
): Prisma.Decimal {
  if (val === undefined || val === null || val === '') {
    return new Prisma.Decimal(defaultValue);
  }

  try {
    const dec = new Prisma.Decimal(val as any);
    if (dec.isNaN() || !dec.isFinite()) {
      throw new Error(`Giá trị ${fieldName} không hợp lệ.`);
    }
    if (dec.isNegative()) {
      throw new Error(`Số tiền ${fieldName} không được âm.`);
    }
    if (dec.greaterThan(maxAllowed)) {
      throw new Error(`Số tiền ${fieldName} vượt quá giới hạn tối đa cho phép (${maxAllowed.toString()} VND).`);
    }
    return dec.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  } catch (err: any) {
    throw new Error(err.message || `Giá trị ${fieldName} không hợp lệ.`);
  }
}

export function buildBillingCycleKey(roomId: number, month: string): string {
  return `room_${roomId}_${month}`;
}

export function parseInvoiceLineItemsOrFees(data: any): {
  isValid: boolean;
  errors: string[];
  lines?: ParsedInvoiceLineInput[];
  summary?: ReturnType<typeof summarizeInvoiceLineItems>;
} {
  const errors: string[] = [];
  const lines: ParsedInvoiceLineInput[] = [];

  if (Array.isArray(data.lines) && data.lines.length > 0) {
    if (data.lines.length > MAX_LINE_ITEMS) {
      return { isValid: false, errors: [`Hóa đơn chỉ được chứa tối đa ${MAX_LINE_ITEMS} dòng phí.`] };
    }

    for (let i = 0; i < data.lines.length; i++) {
      const item = data.lines[i];
      const idx = i + 1;
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        errors.push(`Dòng phí #${idx} không hợp lệ.`);
        continue;
      }

      const rawCategory = typeof item.category === 'string' ? item.category.trim().toUpperCase() : '';
      if (!Object.values(InvoiceLineCategory).includes(rawCategory as InvoiceLineCategory)) {
        errors.push(`Dòng phí #${idx}: danh mục không hợp lệ.`);
        continue;
      }
      if (rawCategory === InvoiceLineCategory.ADJUSTMENT) {
        errors.push(`Dòng phí #${idx}: không thể nhập trực tiếp dòng ADJUSTMENT khi lập hóa đơn; hãy sử dụng phiếu điều chỉnh sau phát hành.`);
        continue;
      }

      const description = typeof item.description === 'string' ? item.description.trim() : '';
      const unit = typeof item.unit === 'string' ? item.unit.trim() : 'kỳ';
      if (description.length < 2 || description.length > 300) {
        errors.push(`Dòng phí #${idx}: mô tả phải từ 2 đến 300 ký tự.`);
      }
      if (unit.length < 1 || unit.length > 30) {
        errors.push(`Dòng phí #${idx}: đơn vị tính phải từ 1 đến 30 ký tự.`);
      }

      const quantity = parseStrictDecimal(item.quantity, 2);
      if (!quantity || quantity.lte(0) || quantity.gt(MAX_QUANTITY_10_2)) {
        errors.push(`Dòng phí #${idx}: số lượng phải là số dương hợp lệ.`);
        continue;
      }

      const unitPrice = parseStrictDecimal(item.unitPrice, 2);
      if (!unitPrice || unitPrice.lt(0) || unitPrice.gt(MAX_SAFE_FEE_DECIMAL)) {
        errors.push(`Dòng phí #${idx}: đơn giá phải >= 0 và nằm trong giới hạn cho phép.`);
        continue;
      }

      const lineTotal = roundVndHalfUp(quantity.mul(unitPrice));
      if (lineTotal.gt(MAX_INVOICE_TOTAL_DECIMAL)) {
        errors.push(`Dòng phí #${idx}: thành tiền vượt giới hạn DECIMAL(12,2).`);
        continue;
      }

      lines.push({
        category: rawCategory as InvoiceLineCategory,
        description,
        quantity,
        unit,
        unitPrice,
        lineTotal,
        sourceType: InvoiceLineSourceType.MANUAL,
      });
    }
  } else {
    const feeDefs: Array<{
      field: string;
      label: string;
      category: InvoiceLineCategory;
      description: string;
    }> = [
      { field: 'managementFee', label: 'Phí quản lý', category: InvoiceLineCategory.MANAGEMENT, description: 'Phí quản lý chung cư' },
      { field: 'parkingFee', label: 'Phí gửi xe', category: InvoiceLineCategory.PARKING, description: 'Phí gửi xe tháng' },
      { field: 'waterFee', label: 'Tiền nước', category: InvoiceLineCategory.WATER, description: 'Tiền nước sinh hoạt' },
      { field: 'electricFee', label: 'Tiền điện', category: InvoiceLineCategory.ELECTRIC, description: 'Tiền điện tiêu thụ' },
      { field: 'repairFee', label: 'Phí sửa chữa', category: InvoiceLineCategory.REPAIR, description: 'Phí sửa chữa phát sinh' },
      { field: 'otherFee', label: 'Phí khác', category: InvoiceLineCategory.OTHER, description: 'Phí dịch vụ khác' },
    ];

    for (const def of feeDefs) {
      let amount = new Prisma.Decimal('0.00');
      try {
        amount = parseSafeDecimal(data[def.field], def.label);
      } catch (err: any) {
        errors.push(err.message);
        continue;
      }
      if (amount.gt(0)) {
        lines.push({
          category: def.category,
          description: def.description,
          quantity: new Prisma.Decimal('1.00'),
          unit: 'kỳ',
          unitPrice: amount,
          lineTotal: amount,
          sourceType: InvoiceLineSourceType.MANUAL,
        });
      }
    }
  }

  if (errors.length > 0) {
    return { isValid: false, errors };
  }

  const summary = summarizeInvoiceLineItems(lines);
  if (summary.totalAmount.greaterThan(MAX_INVOICE_TOTAL_DECIMAL)) {
    return { isValid: false, errors: ['Tổng số tiền hóa đơn vượt quá giới hạn lưu trữ DECIMAL(12, 2).'] };
  }
  if (summary.totalAmount.lessThanOrEqualTo(0)) {
    return { isValid: false, errors: ['Tổng số tiền hóa đơn phải lớn hơn 0 VND.'] };
  }

  return { isValid: true, errors: [], lines, summary };
}

export function validateCreateInvoiceInput(data: any): {
  isValid: boolean;
  errors: string[];
  parsed?: {
    roomId: number;
    normalizedMonth: string;
    billingCycleKey: string;
    managementFee: Prisma.Decimal;
    parkingFee: Prisma.Decimal;
    waterFee: Prisma.Decimal;
    electricFee: Prisma.Decimal;
    repairFee: Prisma.Decimal;
    otherFee: Prisma.Decimal;
    totalAmount: Prisma.Decimal;
    lines: ParsedInvoiceLineInput[];
    dueDate: Date | null;
  };
} {
  const errors: string[] = [];

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { isValid: false, errors: ['Dữ liệu lập hóa đơn không đúng định dạng JSON.'] };
  }

  const parsedRoomId = parsePositiveInt(data.roomId);
  if (!parsedRoomId) {
    errors.push('Mã căn hộ (roomId) là bắt buộc và phải là số nguyên dương.');
  }

  let normalizedMonth = '';
  try {
    normalizedMonth = normalizeMonth(data.month);
  } catch (err: any) {
    errors.push(err.message);
  }

  const lineResult = parseInvoiceLineItemsOrFees(data);
  if (!lineResult.isValid || !lineResult.lines || !lineResult.summary) {
    errors.push(...lineResult.errors);
  }

  let dueDate: Date | null = null;
  if (data.dueDate !== undefined && data.dueDate !== null && data.dueDate !== '') {
    if (typeof data.dueDate !== 'string') {
      errors.push('Hạn nộp tiền (dueDate) phải là chuỗi ngày tháng hợp lệ.');
    } else {
      const parsedDate = new Date(data.dueDate);
      if (isNaN(parsedDate.getTime())) {
        errors.push('Hạn nộp tiền (dueDate) không đúng định dạng ngày tháng hợp lệ.');
      } else {
        dueDate = parsedDate;
      }
    }
  }

  if (errors.length > 0 || !lineResult.lines || !lineResult.summary) {
    return { isValid: false, errors };
  }

  return {
    isValid: true,
    errors: [],
    parsed: {
      roomId: parsedRoomId!,
      normalizedMonth,
      billingCycleKey: buildBillingCycleKey(parsedRoomId!, normalizedMonth),
      managementFee: lineResult.summary.managementFee,
      parkingFee: lineResult.summary.parkingFee,
      waterFee: lineResult.summary.waterFee,
      electricFee: lineResult.summary.electricFee,
      repairFee: lineResult.summary.repairFee,
      otherFee: lineResult.summary.otherFee,
      totalAmount: lineResult.summary.totalAmount,
      lines: lineResult.lines,
      dueDate,
    },
  };
}

export function validatePaymentUpdateInput(data: any): {
  isValid: boolean;
  errors: string[];
  parsed?: {
    status?: InvoiceStatus;
    paymentMethod: PaymentMethod;
    paidAmount?: Prisma.Decimal;
    transactionCode: string | null;
    note: string | null;
  };
} {
  const errors: string[] = [];

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { isValid: false, errors: ['Dữ liệu cập nhật thanh toán không đúng định dạng JSON.'] };
  }

  const hasStatus = data.status !== undefined && data.status !== null && data.status !== '';
  const hasPaidAmount = data.paidAmount !== undefined && data.paidAmount !== null && data.paidAmount !== '';
  if (!hasStatus && !hasPaidAmount) {
    errors.push('Vui lòng cung cấp ít nhất một trong hai thông tin: trạng thái (status) hoặc số tiền thanh toán (paidAmount).');
  }

  let status: InvoiceStatus | undefined = undefined;
  if (hasStatus) {
    if (!Object.values(InvoiceStatus).includes(data.status)) {
      errors.push(`Trạng thái hóa đơn không hợp lệ. Các trạng thái được phép: [${Object.values(InvoiceStatus).join(', ')}].`);
    } else {
      status = data.status as InvoiceStatus;
    }
  }

  let paymentMethod: PaymentMethod = PaymentMethod.VIETQR;
  if (data.paymentMethod !== undefined && data.paymentMethod !== null) {
    if (!Object.values(PaymentMethod).includes(data.paymentMethod)) {
      errors.push(`Phương thức thanh toán không hợp lệ. Các phương thức được phép: [${Object.values(PaymentMethod).join(', ')}].`);
    } else {
      paymentMethod = data.paymentMethod as PaymentMethod;
    }
  }

  let paidAmount: Prisma.Decimal | undefined = undefined;
  if (hasPaidAmount) {
    try {
      paidAmount = parseSafeDecimal(data.paidAmount, 'Số tiền thanh toán', '0', MAX_INVOICE_TOTAL_DECIMAL);
      if (paidAmount.isZero()) {
        errors.push('Số tiền thanh toán phải lớn hơn 0.');
      }
    } catch (err: any) {
      errors.push(err.message);
    }
  }

  let transactionCode: string | null = null;
  if (data.transactionCode !== undefined && data.transactionCode !== null && data.transactionCode !== '') {
    if (typeof data.transactionCode !== 'string') {
      errors.push('Mã giao dịch (transactionCode) phải là chuỗi ký tự.');
    } else if (containsBase64Payload(data.transactionCode)) {
      errors.push('Mã giao dịch không được chứa dữ liệu Base64.');
    } else {
      const normalizedTx = data.transactionCode.trim().toUpperCase();
      if (normalizedTx.length > 100) {
        errors.push('Mã giao dịch không được vượt quá 100 ký tự.');
      } else if (normalizedTx.length > 0) {
        transactionCode = normalizedTx;
      }
    }
  }

  let note: string | null = null;
  if (data.note !== undefined && data.note !== null && data.note !== '') {
    if (typeof data.note !== 'string') {
      errors.push('Ghi chú thanh toán (note) phải là chuỗi ký tự.');
    } else if (data.note.length > 500) {
      errors.push('Ghi chú thanh toán không được vượt quá 500 ký tự.');
    } else if (containsBase64Payload(data.note)) {
      errors.push('Ghi chú thanh toán không được chứa dữ liệu Base64.');
    } else {
      note = data.note.trim();
    }
  }

  if (errors.length > 0) {
    return { isValid: false, errors };
  }

  return {
    isValid: true,
    errors: [],
    parsed: {
      status,
      paymentMethod,
      paidAmount,
      transactionCode,
      note,
    },
  };
}
