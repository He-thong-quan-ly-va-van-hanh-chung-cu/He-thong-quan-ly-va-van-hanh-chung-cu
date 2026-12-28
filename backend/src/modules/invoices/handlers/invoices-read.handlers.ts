import { Request, Response } from 'express';
import {
  InvoiceAdjustmentStatus,
  InvoiceKind,
  InvoiceStatus,
  InvoiceWorkflowStatus,
  Prisma,
  Role,
} from '@prisma/client';
import prisma from '../../../database/prisma';
import { hasRequestPermission } from '../../../common/middleware/auth';
import { sanitizeForLog } from '../../../common/middleware/error-handler';
import { generateVietQRDetails, VietQRConfigError } from '../../../common/utils/vietqr';
import { parsePaginationParams, parsePositiveInt } from '../../../common/utils/validation';
import { getOrCreateBuildingConfig } from '../../settings/settings.service';
import { normalizeMonth } from '../invoices.validator';

const INVOICE_DETAIL_INCLUDE = {
  room: true,
  lineItems: { orderBy: { id: 'asc' as const } },
  payments: {
    orderBy: [{ paidAt: 'desc' as const }, { id: 'desc' as const }],
    include: {
      reversals: { orderBy: { createdAt: 'desc' as const } },
    },
  },
  adjustments: { orderBy: { createdAt: 'desc' as const } },
  sourceQuote: {
    select: { id: true, ticketId: true, version: true, status: true, totalAmount: true },
  },
};

function sanitizeInvoiceForResident(inv: any) {
  return {
    ...inv,
    createdById: undefined,
    approvedById: undefined,
    voidedById: undefined,
    adjustments: Array.isArray(inv.adjustments)
      ? inv.adjustments
          .filter((a: any) => a.status === InvoiceAdjustmentStatus.POSTED)
          .map((a: any) => ({
            id: a.id,
            adjustmentType: a.adjustmentType,
            amount: a.amount,
            reason: a.reason,
            status: a.status,
            postedAt: a.postedAt,
          }))
      : [],
    payments: Array.isArray(inv.payments)
      ? inv.payments.map((p: any) => ({
          id: p.id,
          invoiceId: p.invoiceId,
          amount: p.amount,
          paymentMethod: p.paymentMethod,
          transactionCode: p.transactionCode,
          paidAt: p.paidAt,
          reversals: Array.isArray(p.reversals)
            ? p.reversals
                .filter((r: any) => r.status === 'POSTED')
                .map((r: any) => ({
                  id: r.id,
                  amount: r.amount,
                  reason: r.reason,
                  postedAt: r.postedAt,
                }))
            : [],
        }))
      : [],
  };
}

export async function listInvoicesHandler(req: Request, res: Response) {
  try {
    const currentUser = req.user!;
    const canViewAllInvoices = hasRequestPermission(currentUser, 'invoices.view_all');
    if (currentUser.role !== Role.RESIDENT && !canViewAllInvoices) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền truy cập danh sách hóa đơn/tài chính.',
      });
    }

    const { month, status, workflowStatus, invoiceKind, roomId, page = '1', limit = '20' } = req.query;

    const pag = parsePaginationParams(page, limit);
    if (!pag.isValid) {
      return res.status(400).json({ success: false, data: null, message: pag.error });
    }
    const { page: pageNum, limit: limitNum, skip } = pag;

    const where: any = {};

    if (currentUser.role === Role.RESIDENT) {
      if (!currentUser.roomId) {
        return res.json({
          success: true,
          data: [],
          pagination: { page: pageNum, limit: limitNum, total: 0, totalPages: 0 },
          message: 'Tài khoản của bạn chưa được liên kết với căn hộ nào.',
        });
      }
      where.roomId = currentUser.roomId;
      where.workflowStatus = InvoiceWorkflowStatus.ISSUED;
    } else if (canViewAllInvoices) {
      if (roomId !== undefined && roomId !== '') {
        const parsedRoomFilter = parsePositiveInt(roomId);
        if (!parsedRoomFilter) {
          return res.status(400).json({ success: false, data: null, message: 'Tham số roomId không hợp lệ.' });
        }
        where.roomId = parsedRoomFilter;
      }
      if (workflowStatus) {
        const ws = String(workflowStatus).toUpperCase();
        if (!Object.values(InvoiceWorkflowStatus).includes(ws as InvoiceWorkflowStatus)) {
          return res.status(400).json({
            success: false,
            data: null,
            message: `workflowStatus không hợp lệ. Các giá trị: [${Object.values(InvoiceWorkflowStatus).join(', ')}].`,
          });
        }
        where.workflowStatus = ws as InvoiceWorkflowStatus;
      }
    }

    if (invoiceKind) {
      const ik = String(invoiceKind).toUpperCase();
      if (!Object.values(InvoiceKind).includes(ik as InvoiceKind)) {
        return res.status(400).json({
          success: false,
          data: null,
          message: `invoiceKind không hợp lệ. Các giá trị: [${Object.values(InvoiceKind).join(', ')}].`,
        });
      }
      where.invoiceKind = ik as InvoiceKind;
    }

    if (month) {
      try {
        where.month = normalizeMonth(String(month));
      } catch (err: any) {
        return res.status(400).json({ success: false, data: null, message: err.message || 'Định dạng tháng không hợp lệ.' });
      }
    }

    if (status) {
      const statusStr = String(status).toUpperCase();
      if (Object.values(InvoiceStatus).includes(statusStr as InvoiceStatus)) {
        where.status = statusStr as InvoiceStatus;
      } else {
        return res.status(400).json({
          success: false,
          data: null,
          message: `Trạng thái hóa đơn không hợp lệ. Các giá trị hợp lệ: [${Object.values(InvoiceStatus).join(', ')}].`,
        });
      }
    }

    const [total, invoices] = await Promise.all([
      prisma.invoice.count({ where }),
      prisma.invoice.findMany({
        where,
        include: INVOICE_DETAIL_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limitNum,
      }),
    ]);

    const data = currentUser.role === Role.RESIDENT ? invoices.map(sanitizeInvoiceForResident) : invoices;

    res.json({
      success: true,
      data,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum),
      },
      message: 'Danh sách hóa đơn phí dịch vụ tòa nhà.',
    });
  } catch (error: any) {
    console.error('[Invoices Controller Error - GET /]:', sanitizeForLog(String(error?.message || error)));
    res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi lấy danh sách hóa đơn.' });
  }
}

export async function getInvoiceDetailHandler(req: Request, res: Response) {
  try {
    const invoiceId = parsePositiveInt(req.params.id);
    if (!invoiceId) {
      return res.status(400).json({ success: false, data: null, message: 'Mã hóa đơn không hợp lệ.' });
    }

    const currentUser = req.user!;
    const canViewAll = hasRequestPermission(currentUser, 'invoices.view_all');
    if (currentUser.role !== Role.RESIDENT && !canViewAll) {
      return res.status(403).json({ success: false, data: null, message: 'Bạn không có quyền xem hóa đơn này.' });
    }

    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: INVOICE_DETAIL_INCLUDE,
    });

    if (
      !invoice ||
      (currentUser.role === Role.RESIDENT &&
        (invoice.roomId !== currentUser.roomId || invoice.workflowStatus !== InvoiceWorkflowStatus.ISSUED))
    ) {
      return res.status(404).json({
        success: false,
        data: null,
        message: 'Không tìm thấy hóa đơn hoặc bạn không có quyền truy cập.',
      });
    }

    return res.json({
      success: true,
      data: currentUser.role === Role.RESIDENT ? sanitizeInvoiceForResident(invoice) : invoice,
      message: 'Lấy chi tiết hóa đơn thành công.',
    });
  } catch (error: any) {
    console.error('[Invoices Controller Error - GET /:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải chi tiết hóa đơn.' });
  }
}

export async function getMyInvoiceHandler(req: Request, res: Response) {
  try {
    const currentUser = req.user!;
    const canViewAllInvoices = hasRequestPermission(currentUser, 'invoices.view_all');
    if (currentUser.role !== Role.RESIDENT && !canViewAllInvoices) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Chỉ Cư dân hoặc nhân sự có quyền xem hóa đơn mới có thể tra cứu hóa đơn căn hộ.',
      });
    }

    let effectiveRoomId: number;
    if (currentUser.role === Role.RESIDENT) {
      if (!currentUser.roomId) {
        return res.status(400).json({
          success: false,
          data: null,
          message: 'Tài khoản của bạn chưa được liên kết với căn hộ nào để tra cứu hóa đơn.',
        });
      }
      effectiveRoomId = currentUser.roomId;
    } else {
      const parsedRoomId = parsePositiveInt(req.query.roomId);
      if (!parsedRoomId) {
        return res.status(400).json({
          success: false,
          data: null,
          message: 'Vui lòng cung cấp tham số roomId hợp lệ của căn hộ cần tra cứu.',
        });
      }
      effectiveRoomId = parsedRoomId;
    }

    const pag = parsePaginationParams(req.query.page, req.query.limit);
    if (!pag.isValid) {
      return res.status(400).json({ success: false, data: null, message: pag.error });
    }

    const where: any = { roomId: effectiveRoomId };
    if (currentUser.role === Role.RESIDENT) {
      where.workflowStatus = InvoiceWorkflowStatus.ISSUED;
    }
    if (req.query.month) {
      try {
        where.month = normalizeMonth(String(req.query.month));
      } catch (err: any) {
        return res.status(400).json({ success: false, data: null, message: err.message || 'Định dạng tháng không hợp lệ.' });
      }
    }

    const [total, invoices] = await Promise.all([
      prisma.invoice.count({ where }),
      prisma.invoice.findMany({
        where,
        include: INVOICE_DETAIL_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: pag.skip,
        take: pag.limit,
      }),
    ]);

    res.json({
      success: true,
      data: currentUser.role === Role.RESIDENT ? invoices.map(sanitizeInvoiceForResident) : invoices,
      pagination: {
        page: pag.page,
        limit: pag.limit,
        total,
        totalPages: Math.ceil(total / pag.limit),
      },
      message: 'Chi tiết hóa đơn căn hộ.',
    });
  } catch (error: any) {
    console.error('[Invoices Controller Error - GET /my-invoice]:', sanitizeForLog(String(error?.message || error)));
    res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tra cứu hóa đơn căn hộ.' });
  }
}

export async function getInvoiceVietQrHandler(req: Request, res: Response) {
  try {
    const currentUser = req.user!;
    const canViewAllInvoices = hasRequestPermission(currentUser, 'invoices.view_all');
    if (currentUser.role !== Role.RESIDENT && !canViewAllInvoices) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Chỉ Cư dân hoặc nhân sự có quyền xem hóa đơn mới có thể tạo mã thanh toán VietQR.',
      });
    }

    const invoiceId = parsePositiveInt(req.params.id);
    if (!invoiceId) {
      return res.status(400).json({ success: false, data: null, message: 'Mã hóa đơn (id) không hợp lệ.' });
    }

    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: { room: true },
    });

    if (!invoice || (currentUser.role === Role.RESIDENT && invoice.roomId !== currentUser.roomId)) {
      return res.status(404).json({
        success: false,
        data: null,
        message: 'Không tìm thấy hóa đơn hoặc bạn không có quyền truy cập hóa đơn này.',
      });
    }

    if (invoice.workflowStatus !== InvoiceWorkflowStatus.ISSUED) {
      return res.status(409).json({
        success: false,
        data: null,
        code: 'INVOICE_NOT_ISSUED',
        message: `Chỉ hóa đơn đã phát hành (ISSUED) mới có thể tạo mã QR thanh toán (hiện tại: ${invoice.workflowStatus}).`,
      });
    }

    const totalDec = new Prisma.Decimal(invoice.totalAmount);
    const paidDec = new Prisma.Decimal(invoice.paidAmount);
    const remainingDec = Prisma.Decimal.max(new Prisma.Decimal(0), totalDec.minus(paidDec));

    if (remainingDec.isZero() || invoice.status === InvoiceStatus.PAID) {
      return res.json({
        success: true,
        data: {
          invoiceId: invoice.id,
          roomNumber: invoice.room.roomNumber,
          totalAmount: invoice.totalAmount,
          paidAmount: invoice.paidAmount,
          remainingAmount: new Prisma.Decimal(0),
          isFullyPaid: true,
          bankId: null,
          accountNo: null,
          accountName: null,
          transferContent: null,
          vietQrUrl: null,
        },
        message: 'Hóa đơn này đã được thanh toán đầy đủ 100%. Không cần sinh mã VietQR.',
      });
    }

    // Prompt 4 §12.2: KHÔNG dùng Math.ceil() tạo lệch số tiền QR vs overpayment
    if (!remainingDec.isInteger()) {
      return res.status(409).json({
        success: false,
        data: null,
        code: 'VIETQR_FRACTIONAL_RECONCILIATION_REQUIRED',
        message:
          'Số tiền còn lại của hóa đơn lịch sử có phần thập phân lẻ VND. Vui lòng liên hệ Kế toán đối soát/điều chỉnh về số nguyên VND trước khi tạo mã VietQR.',
      });
    }

    const remainingVnd = remainingDec.toNumber();
    const buildingCfg = await getOrCreateBuildingConfig();
    const bankOverrides =
      buildingCfg?.bankId && buildingCfg?.bankAccountNo
        ? {
            bankId: String(buildingCfg.bankId),
            accountNo: String(buildingCfg.bankAccountNo),
            accountName: buildingCfg.bankAccountName ? String(buildingCfg.bankAccountName) : undefined,
          }
        : undefined;

    const transferDesc =
      invoice.invoiceKind === InvoiceKind.REPAIR
        ? `HD SC #${invoice.id} P${invoice.room.roomNumber} T${invoice.month}`
        : `HD P${invoice.room.roomNumber} T${invoice.month}`;

    const qrDetails = generateVietQRDetails({
      ...(bankOverrides || {}),
      amount: remainingVnd,
      description: transferDesc,
    });

    res.json({
      success: true,
      data: {
        invoiceId: invoice.id,
        invoiceKind: invoice.invoiceKind,
        roomNumber: invoice.room.roomNumber,
        totalAmount: invoice.totalAmount,
        paidAmount: invoice.paidAmount,
        remainingAmount: remainingDec,
        isFullyPaid: false,
        bankId: qrDetails.bankId,
        accountNo: qrDetails.accountNo,
        accountName: qrDetails.accountName,
        transferContent: qrDetails.transferContent,
        vietQrUrl: qrDetails.vietQrUrl,
        isDemo: qrDetails.isDemo,
      },
      message: 'Sinh mã VietQR thanh toán thành công.',
    });
  } catch (error: any) {
    if (error instanceof VietQRConfigError) {
      const status = error.code === 'VIETQR_INVALID_INPUT' ? 400 : 503;
      return res.status(status).json({ success: false, data: null, message: error.message });
    }
    console.error('[Invoices Controller Error - GET /:id/vietqr]:', sanitizeForLog(String(error?.message || error)));
    res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi sinh mã VietQR thanh toán.' });
  }
}
