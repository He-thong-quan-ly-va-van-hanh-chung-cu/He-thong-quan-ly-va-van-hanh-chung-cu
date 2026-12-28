// =========================================================================
// TRANG QUẢN LÝ HÓA ĐƠN & ĐỐI SOÁT THANH TOÁN (BILLING MANAGER PAGE)
// Prompt 4/10: DRAFT -> PENDING_APPROVAL -> ISSUED -> VOIDED, Maker-Checker,
//              Batch monthly billing, InvoiceAdjustment, PaymentReversal,
//              dynamic allowPartialPayment, electricFee/repairFee/otherFee tách biệt.
// =========================================================================

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import axiosClient from '../api/axiosClient';
import { API_ENDPOINTS } from '../api/endpoints';
import { ApiEnvelope, getStoredUser } from '../utils/auth';
import { useAuth } from '../contexts/AuthContext';
import {
  clearPaymentIdempotencyKey,
  getOrCreatePaymentIdempotencyKey,
} from '../utils/idempotency';
import { fetchAllPaginatedItems, formatPaginationWarning } from '../utils/apiPagination';
import {
  Button,
  Modal,
  AlertBanner,
  FeatureHeader,
} from '../components/common';
import {
  ApiErrorShape,
  CreateInvoiceFormData,
  InvoiceItem,
  PaginationMeta,
  PayFormData,
  PaymentMethodType,
  RoomOption,
} from './billing/types';
import {
  MAX_SAFE_FEE_CENTS,
  MAX_INVOICE_CENTS,
  MAX_PAYMENT_CENTS,
  parseDecimalToCents,
  toCents,
  subtractMoney,
  centsToApiNumber,
  formatCents,
} from './billing/money';
import { CreateInvoiceModal } from './billing/CreateInvoiceModal';
import { PaymentReconciliationModal } from './billing/PaymentReconciliationModal';
import { PaymentHistoryModal } from './billing/PaymentHistoryModal';
import { BillingOverviewStats } from './billing/BillingOverviewStats';
import { BillingFilterBar } from './billing/BillingFilterBar';
import { BillingInvoiceTable } from './billing/BillingInvoiceTable';

export * from './billing/types';
export * from './billing/money';

interface BatchPreviewResult {
  month: string;
  allowBillingNonOccupiedRooms?: boolean;
  activeTariffCount?: number;
  eligibleCount: number;
  skippedCount: number;
  eligibleRooms: Array<{
    roomId: number;
    roomNumber: string;
    lineCount: number;
    vehicleCount?: number;
    parkingFee?: string;
    parkingTariffName?: string | null;
    totalAmount: string;
  }>;
  skippedRooms: Array<{
    roomId: number;
    roomNumber: string;
    reason?: string;
  }>;
}

export const BillingManagerPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const currentUserId = getStoredUser()?.id ?? null;

  const canCreate = hasPermission('invoices.create');
  const canSubmit = hasPermission('invoices.create') || hasPermission('invoices.update');
  const canApprove = hasPermission('invoices.approve');
  const canReconcile = hasPermission('invoices.reconcile');
  const canVoid = hasPermission('invoices.void');
  const canAdjust = hasPermission('invoices.adjust');
  const canRequestReversal = hasPermission('payments.reverse');
  const canApproveReversal = hasPermission('payment_reversals.approve');
  const canViewFinanceSummary = hasPermission('finance.view');
  const canViewExpenses = hasPermission('expenses.view');
  const canViewBudgets = hasPermission('budgets.view');
  const canViewPeriods = hasPermission('accounting_periods.view');
  const canViewTariffs = hasPermission('tariffs.view');
  const canViewFinReports = hasPermission('reports.financial.view');

  const [pendingExpensesCount, setPendingExpensesCount] = useState<number>(0);
  const [activePeriodLabel, setActivePeriodLabel] = useState<string>('');

  useEffect(() => {
    let active = true;
    const tasks: Array<{ key: 'exp' | 'periods'; promise: Promise<unknown> }> = [];
    if (canViewExpenses) {
      tasks.push({ key: 'exp', promise: axiosClient.get(`${API_ENDPOINTS.FINANCE.EXPENSES}?status=PENDING_APPROVAL&limit=1`) });
    }
    if (canViewPeriods) {
      tasks.push({ key: 'periods', promise: axiosClient.get(`${API_ENDPOINTS.FINANCE.PERIODS}?limit=5`) });
    }
    if (tasks.length === 0) return;

    Promise.allSettled(tasks.map((t) => t.promise)).then((settled) => {
      if (!active) return;
      settled.forEach((res, idx) => {
        if (res.status !== 'fulfilled') return;
        const env = res.value as ApiEnvelope<any[]>;
        if (tasks[idx].key === 'exp') {
          setPendingExpensesCount(env?.pagination?.total ?? (Array.isArray(env?.data) ? env.data.length : 0));
        } else if (tasks[idx].key === 'periods' && Array.isArray(env?.data)) {
          const openPeriod = env.data.find((p: any) => p.status === 'OPEN') ?? env.data[0];
          if (openPeriod?.period) {
            setActivePeriodLabel(`${openPeriod.period} (${openPeriod.status === 'OPEN' ? 'Đang mở' : openPeriod.status})`);
          }
        }
      });
    });
    return () => {
      active = false;
    };
  }, [canViewExpenses, canViewPeriods]);

  const isMountedRef = useRef<boolean>(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearCreateCloseTimer();
      clearPayCloseTimer();
    };
  }, []);

  const invoicesListSeqRef = useRef<number>(0);
  const invoicesStatsSeqRef = useRef<number>(0);
  const roomsOptionsSeqRef = useRef<number>(0);
  const createCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const payCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCreateCloseTimer = () => {
    if (createCloseTimerRef.current) {
      clearTimeout(createCloseTimerRef.current);
      createCloseTimerRef.current = null;
    }
  };
  const clearPayCloseTimer = () => {
    if (payCloseTimerRef.current) {
      clearTimeout(payCloseTimerRef.current);
      payCloseTimerRef.current = null;
    }
  };

  const [allowPartialPayment, setAllowPartialPayment] = useState<boolean>(false);
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
  });

  const [monthFilter, setMonthFilter] = useState<string>('');
  const [roomFilter, setRoomFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [availableRooms, setAvailableRooms] = useState<RoomOption[]>([]);
  const [roomsPaginationWarning, setRoomsPaginationWarning] = useState<string>('');

  const [systemStats, setSystemStats] = useState<{
    totalInvoices: number | null;
    unpaidCount: number | null;
    partiallyPaidCount: number | null;
    incompleteCount: number | null;
    paidCount: number | null;
  }>({
    totalInvoices: null,
    unpaidCount: null,
    partiallyPaidCount: null,
    incompleteCount: null,
    paidCount: null,
  });
  const [systemStatsLoading, setSystemStatsLoading] = useState<boolean>(false);
  const [systemStatsError, setSystemStatsError] = useState<string>('');

  const [isCreateModalOpen, setIsCreateModalOpen] = useState<boolean>(false);
  const [createFormData, setCreateFormData] = useState<CreateInvoiceFormData>({
    roomId: '',
    month: new Date().toISOString().slice(0, 7),
    dueDate: '',
    managementFee: '0',
    parkingFee: '0',
    waterFee: '0',
    electricFee: '0',
    repairFee: '0',
    otherFee: '0',
  });
  const [createSubmitting, setCreateSubmitting] = useState<boolean>(false);
  const [createError, setCreateError] = useState<string>('');
  const [createSuccess, setCreateSuccess] = useState<string>('');

  const createSubmittingRef = useRef<boolean>(false);
  const paySubmittingRef = useRef<boolean>(false);

  const [isPayModalOpen, setIsPayModalOpen] = useState<boolean>(false);
  const [payInvoice, setPayInvoice] = useState<InvoiceItem | null>(null);
  const [payFormData, setPayFormData] = useState<PayFormData>({
    paidAmount: '',
    paymentMethod: 'VIETQR' as PaymentMethodType,
    transactionCode: '',
    note: '',
  });
  const [paySubmitting, setPaySubmitting] = useState<boolean>(false);
  const [payError, setPayError] = useState<string>('');
  const [paySuccess, setPaySuccess] = useState<string>('');

  const [viewingPaymentsInvoice, setViewingPaymentsInvoice] = useState<InvoiceItem | null>(null);
  const [actionNotice, setActionNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Batch monthly modal
  const [isBatchModalOpen, setIsBatchModalOpen] = useState(false);
  const [batchMonth, setBatchMonth] = useState(new Date().toISOString().slice(0, 7));
  const [batchDueDate, setBatchDueDate] = useState('');
  const [batchPreview, setBatchPreview] = useState<BatchPreviewResult | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchError, setBatchError] = useState('');

  // Adjustment modal
  const [adjustInvoice, setAdjustInvoice] = useState<InvoiceItem | null>(null);
  const [adjType, setAdjType] = useState<'DEBIT' | 'CREDIT'>('DEBIT');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjBusy, setAdjBusy] = useState(false);
  const [adjError, setAdjError] = useState('');

  // Void invoice modal
  const [voidTargetInvoice, setVoidTargetInvoice] = useState<InvoiceItem | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidBusy, setVoidBusy] = useState(false);
  const [voidError, setVoidError] = useState('');

  const parseErrorMessage = (err: unknown, fallback: string): string => {
    if (typeof err === 'object' && err !== null) {
      const apiErr = err as ApiErrorShape;
      if (typeof apiErr.message === 'string' && apiErr.message.trim()) {
        return apiErr.message;
      }
    }
    return fallback;
  };

  useEffect(() => {
    axiosClient
      .get(API_ENDPOINTS.SETTINGS.BUILDING_PUBLIC)
      .then((res: unknown) => {
        const env = res as ApiEnvelope<{ allowPartialPayment?: boolean }>;
        if (isMountedRef.current && typeof env?.data?.allowPartialPayment === 'boolean') {
          setAllowPartialPayment(env.data.allowPartialPayment);
        }
      })
      .catch(() => {});
  }, []);

  const fetchRoomsForFilter = useCallback(async () => {
    const seq = ++roomsOptionsSeqRef.current;
    try {
      const roomsRes = await fetchAllPaginatedItems<RoomOption>(API_ENDPOINTS.ROOMS.LIST);
      if (seq !== roomsOptionsSeqRef.current || !isMountedRef.current) return;
      setAvailableRooms(roomsRes.items);
      setRoomsPaginationWarning(
        roomsRes.truncated && !roomsRes.aborted
          ? formatPaginationWarning('căn hộ trong bộ lọc', roomsRes)
          : ''
      );
    } catch {
      // ignore
    }
  }, []);

  const fetchSystemStats = useCallback(async () => {
    const seq = ++invoicesStatsSeqRef.current;
    setSystemStatsLoading(true);
    setSystemStatsError('');
    try {
      const [totalRes, unpaidRes, partialRes, paidRes] = await Promise.allSettled([
        axiosClient.get(`${API_ENDPOINTS.INVOICES.LIST}?page=1&limit=1`),
        axiosClient.get(`${API_ENDPOINTS.INVOICES.LIST}?status=UNPAID&page=1&limit=1`),
        axiosClient.get(`${API_ENDPOINTS.INVOICES.LIST}?status=PARTIALLY_PAID&page=1&limit=1`),
        axiosClient.get(`${API_ENDPOINTS.INVOICES.LIST}?status=PAID&page=1&limit=1`),
      ]);
      if (seq !== invoicesStatsSeqRef.current || !isMountedRef.current) return;

      let hasFailures = false;
      const extractTotal = (res: PromiseSettledResult<unknown>): number | null => {
        if (res.status === 'fulfilled') {
          const env = res.value as unknown as ApiEnvelope<unknown[]>;
          if (typeof env?.pagination?.total === 'number' && Number.isFinite(env.pagination.total)) {
            return env.pagination.total;
          }
        }
        hasFailures = true;
        return null;
      };
      const total = extractTotal(totalRes);
      const unpaid = extractTotal(unpaidRes);
      const partial = extractTotal(partialRes);
      const paid = extractTotal(paidRes);
      setSystemStatsError(hasFailures ? 'Không thể nạp đầy đủ số liệu thống kê hóa đơn.' : '');
      setSystemStats({
        totalInvoices: total,
        unpaidCount: unpaid !== null && partial !== null ? unpaid + partial : unpaid,
        partiallyPaidCount: partial,
        incompleteCount: unpaid !== null && partial !== null ? unpaid + partial : null,
        paidCount: paid,
      });
    } catch (err: unknown) {
      if (seq === invoicesStatsSeqRef.current && isMountedRef.current) {
        setSystemStatsError(parseErrorMessage(err, 'Lỗi nạp thống kê hóa đơn.'));
      }
    } finally {
      if (seq === invoicesStatsSeqRef.current && isMountedRef.current) {
        setSystemStatsLoading(false);
      }
    }
  }, []);

  const fetchInvoices = useCallback(
    async (targetPage = 1) => {
      const currentSeq = ++invoicesListSeqRef.current;
      setLoading(true);
      setErrorMessage('');
      try {
        const queryParams = new URLSearchParams();
        queryParams.set('page', String(targetPage));
        queryParams.set('limit', String(pagination.limit));
        if (monthFilter) queryParams.set('month', monthFilter);
        if (roomFilter) queryParams.set('roomId', roomFilter);
        if (statusFilter) queryParams.set('status', statusFilter);

        const res = (await axiosClient.get(
          `${API_ENDPOINTS.INVOICES.LIST}?${queryParams.toString()}`
        )) as unknown as ApiEnvelope<InvoiceItem[]>;
        if (currentSeq !== invoicesListSeqRef.current || !isMountedRef.current) return;

        setInvoices(Array.isArray(res?.data) ? res.data : []);
        setPagination(
          res?.pagination ?? { page: targetPage, limit: pagination.limit, total: 0, totalPages: 1 }
        );
      } catch (err: unknown) {
        if (currentSeq !== invoicesListSeqRef.current || !isMountedRef.current) return;
        setErrorMessage(parseErrorMessage(err, 'Không thể nạp danh sách hóa đơn.'));
        setInvoices([]);
      } finally {
        if (currentSeq === invoicesListSeqRef.current && isMountedRef.current) {
          setLoading(false);
        }
      }
    },
    [monthFilter, roomFilter, statusFilter, pagination.limit]
  );

  useEffect(() => {
    void fetchRoomsForFilter();
    void fetchSystemStats();
  }, [fetchRoomsForFilter, fetchSystemStats]);

  useEffect(() => {
    void fetchInvoices(1);
  }, [fetchInvoices]);

  const pageFinancialSummary = useMemo(() => {
    let sumTotalCents = 0;
    let sumPaidCents = 0;
    let sumRemainingCents = 0;
    let hasInvalidData = false;
    for (const inv of invoices) {
      const totalC = toCents(inv.totalAmount, true);
      const paidC = toCents(inv.paidAmount, true);
      if (totalC === null || paidC === null) {
        hasInvalidData = true;
        break;
      }
      const remC = subtractMoney(totalC, paidC);
      if (remC === null) {
        hasInvalidData = true;
        break;
      }
      sumTotalCents += totalC;
      sumPaidCents += paidC;
      sumRemainingCents += remC;
    }
    return {
      hasInvalidData,
      totalFormatted: hasInvalidData ? 'N/A' : formatCents(sumTotalCents),
      paidFormatted: hasInvalidData ? 'N/A' : formatCents(sumPaidCents),
      remainingFormatted: hasInvalidData ? 'N/A' : formatCents(sumRemainingCents),
    };
  }, [invoices]);

  const calculatedTotalNewInvoiceCents = useMemo(() => {
    const mgmt = toCents(createFormData.managementFee, false, MAX_SAFE_FEE_CENTS);
    const park = toCents(createFormData.parkingFee, false, MAX_SAFE_FEE_CENTS);
    const water = toCents(createFormData.waterFee, false, MAX_SAFE_FEE_CENTS);
    const elec = toCents(createFormData.electricFee, false, MAX_SAFE_FEE_CENTS);
    const repair = toCents(createFormData.repairFee, false, MAX_SAFE_FEE_CENTS);
    const other = toCents(createFormData.otherFee, false, MAX_SAFE_FEE_CENTS);
    if (mgmt === null || park === null || water === null || elec === null || repair === null || other === null) {
      return null;
    }
    const sum = mgmt + park + water + elec + repair + other;
    return Number.isSafeInteger(sum) && sum <= MAX_INVOICE_CENTS ? sum : null;
  }, [createFormData]);

  const handleOpenCreateModal = () => {
    setCreateFormData({
      roomId: availableRooms.length > 0 ? String(availableRooms[0].id) : '',
      month: new Date().toISOString().slice(0, 7),
      dueDate: '',
      managementFee: '0',
      parkingFee: '0',
      waterFee: '0',
      electricFee: '0',
      repairFee: '0',
      otherFee: '0',
    });
    setCreateError('');
    setCreateSuccess('');
    setIsCreateModalOpen(true);
  };

  const handleSubmitCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createSubmittingRef.current || createSubmitting) return;
    setCreateError('');
    setCreateSuccess('');

    const parsedRoomId = parseInt(createFormData.roomId, 10);
    if (isNaN(parsedRoomId) || parsedRoomId <= 0) {
      setCreateError('Vui lòng chọn căn hộ hợp lệ.');
      return;
    }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(createFormData.month.trim())) {
      setCreateError('Kỳ hóa đơn phải theo dạng YYYY-MM.');
      return;
    }

    const mgmtRes = parseDecimalToCents(createFormData.managementFee, 'Phí quản lý', true, MAX_SAFE_FEE_CENTS);
    const parkRes = parseDecimalToCents(createFormData.parkingFee, 'Phí gửi xe', true, MAX_SAFE_FEE_CENTS);
    const waterRes = parseDecimalToCents(createFormData.waterFee, 'Tiền nước', true, MAX_SAFE_FEE_CENTS);
    const elecRes = parseDecimalToCents(createFormData.electricFee, 'Tiền điện', true, MAX_SAFE_FEE_CENTS);
    const repairRes = parseDecimalToCents(createFormData.repairFee, 'Phí sửa chữa', true, MAX_SAFE_FEE_CENTS);
    const otherRes = parseDecimalToCents(createFormData.otherFee, 'Phí khác', true, MAX_SAFE_FEE_CENTS);
    for (const r of [mgmtRes, parkRes, waterRes, elecRes, repairRes, otherRes]) {
      if (!r.isValid) {
        setCreateError(r.error || 'Khoản phí không hợp lệ.');
        return;
      }
    }

    const totalNewInvoiceCents = mgmtRes.cents + parkRes.cents + waterRes.cents + elecRes.cents + repairRes.cents + otherRes.cents;
    if (totalNewInvoiceCents <= 0) {
      setCreateError('Tổng số tiền hóa đơn phải lớn hơn 0 VND.');
      return;
    }
    if (!Number.isSafeInteger(totalNewInvoiceCents) || totalNewInvoiceCents > MAX_INVOICE_CENTS) {
      setCreateError('Tổng hóa đơn vượt quá giới hạn Decimal(12,2).');
      return;
    }

    createSubmittingRef.current = true;
    setCreateSubmitting(true);
    try {
      await axiosClient.post(API_ENDPOINTS.INVOICES.CREATE, {
        roomId: parsedRoomId,
        month: createFormData.month.trim(),
        dueDate: createFormData.dueDate ? new Date(createFormData.dueDate).toISOString() : undefined,
        managementFee: centsToApiNumber(mgmtRes.cents),
        parkingFee: centsToApiNumber(parkRes.cents),
        waterFee: centsToApiNumber(waterRes.cents),
        electricFee: centsToApiNumber(elecRes.cents),
        repairFee: centsToApiNumber(repairRes.cents),
        otherFee: centsToApiNumber(otherRes.cents),
      });

      if (isMountedRef.current) {
        setCreateSuccess(`Đã tạo hóa đơn nháp (DRAFT) kỳ ${createFormData.month}!`);
        await fetchInvoices(1);
        void fetchSystemStats();
        clearCreateCloseTimer();
        createCloseTimerRef.current = setTimeout(() => {
          createCloseTimerRef.current = null;
          if (isMountedRef.current) {
            setIsCreateModalOpen(false);
            setCreateSuccess('');
          }
        }, 700);
      }
    } catch (err: unknown) {
      if (isMountedRef.current) {
        const apiErr = err as ApiErrorShape;
        if (apiErr?.status === 409 && apiErr?.message?.includes('đã được lập hóa đơn')) {
          setCreateError('Căn hộ này đã được lập hóa đơn tháng này rồi');
        } else {
          setCreateError(parseErrorMessage(err, 'Lỗi khi lập hóa đơn nháp.'));
        }
      }
    } finally {
      createSubmittingRef.current = false;
      if (isMountedRef.current) setCreateSubmitting(false);
    }
  };

  const handleSubmitForApproval = async (invoice: InvoiceItem) => {
    try {
      await axiosClient.post(API_ENDPOINTS.INVOICES.SUBMIT(invoice.id));
      setActionNotice({ type: 'success', text: `Đã trình duyệt hóa đơn #${invoice.id}.` });
      await fetchInvoices(pagination.page);
    } catch (err: unknown) {
      setActionNotice({ type: 'error', text: parseErrorMessage(err, 'Không thể trình duyệt hóa đơn.') });
    }
  };

  const handleApproveInvoice = async (invoice: InvoiceItem) => {
    try {
      await axiosClient.post(API_ENDPOINTS.INVOICES.APPROVE(invoice.id));
      setActionNotice({ type: 'success', text: `Đã phê duyệt phát hành hóa đơn #${invoice.id}.` });
      await fetchInvoices(pagination.page);
      void fetchSystemStats();
    } catch (err: unknown) {
      setActionNotice({ type: 'error', text: parseErrorMessage(err, 'Không thể phê duyệt hóa đơn.') });
    }
  };

  const handleVoidInvoice = (invoice: InvoiceItem) => {
    setVoidTargetInvoice(invoice);
    setVoidReason('');
    setVoidError('');
  };

  const handleConfirmVoidInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTargetInvoice || voidBusy) return;
    if (voidReason.trim().length < 5) {
      setVoidError('Vui lòng nhập lý do hủy (VOID) tối thiểu 5 ký tự.');
      return;
    }
    setVoidBusy(true);
    setVoidError('');
    try {
      await axiosClient.post(API_ENDPOINTS.INVOICES.VOID(voidTargetInvoice.id), {
        reason: voidReason.trim(),
      });
      setActionNotice({ type: 'success', text: `Đã hủy (VOID) hóa đơn #${voidTargetInvoice.id}.` });
      setVoidTargetInvoice(null);
      setVoidReason('');
      await fetchInvoices(pagination.page);
      void fetchSystemStats();
    } catch (err: unknown) {
      setVoidError(parseErrorMessage(err, 'Không thể hủy hóa đơn.'));
    } finally {
      setVoidBusy(false);
    }
  };

  const handleOpenPayModal = (invoice: InvoiceItem) => {
    if (invoice.status === 'PAID') {
      setActionNotice({ type: 'error', text: 'Hóa đơn này đã thanh toán đầy đủ.' });
      return;
    }
    const totalCents = toCents(invoice.totalAmount, true);
    const paidCents = toCents(invoice.paidAmount, true);
    if (totalCents === null || paidCents === null) return;
    const remainingCents = subtractMoney(totalCents, paidCents);
    if (remainingCents === null) return;
    const remainingAmountStr =
      remainingCents % 100 === 0 ? String(remainingCents / 100) : (remainingCents / 100).toFixed(2);
    setPayInvoice(invoice);
    setPayFormData({
      paidAmount: remainingAmountStr,
      paymentMethod: 'VIETQR',
      transactionCode: '',
      note: '',
    });
    setPayError('');
    setPaySuccess('');
    setIsPayModalOpen(true);
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payInvoice || paySubmittingRef.current || paySubmitting) return;
    setPayError('');
    setPaySuccess('');

    const totalCents = toCents(payInvoice.totalAmount, true);
    const currentPaidCents = toCents(payInvoice.paidAmount, true);
    if (totalCents === null || currentPaidCents === null) return;
    const remainingCents = subtractMoney(totalCents, currentPaidCents);
    if (remainingCents === null) return;

    const payRes = parseDecimalToCents(payFormData.paidAmount, 'Số tiền thanh toán', true, MAX_PAYMENT_CENTS);
    if (!payRes.isValid || payRes.cents <= 0) {
      setPayError(payRes.error || 'Số tiền thanh toán phải lớn hơn 0.');
      return;
    }
    if (payRes.cents > remainingCents) {
      setPayError('Số tiền thanh toán vượt quá số tiền còn thiếu. Vui lòng kiểm tra lại.');
      return;
    }
    if (!allowPartialPayment && payRes.cents < remainingCents) {
      setPayError('Không hỗ trợ thanh toán một phần. Vui lòng thanh toán đủ toàn bộ số tiền còn lại trong 1 lần.');
      return;
    }

    paySubmittingRef.current = true;
    setPaySubmitting(true);
    const uid = currentUserId ?? 0;
    const payload = {
      paidAmount: centsToApiNumber(payRes.cents),
      paymentMethod: payFormData.paymentMethod,
      transactionCode: payFormData.transactionCode.trim() || undefined,
      note: payFormData.note.trim() || undefined,
    };
    const idempotencyKey = getOrCreatePaymentIdempotencyKey(uid, { invoiceId: payInvoice.id, ...payload });
    try {
      await axiosClient.put(API_ENDPOINTS.INVOICES.UPDATE_STATUS(payInvoice.id), payload, {
        headers: { 'Idempotency-Key': idempotencyKey },
      });
      clearPaymentIdempotencyKey(uid, payInvoice.id);
      if (isMountedRef.current) {
        setPaySuccess('Xác nhận thanh toán thành công!');
        await fetchInvoices(pagination.page);
        void fetchSystemStats();
        clearPayCloseTimer();
        payCloseTimerRef.current = setTimeout(() => {
          payCloseTimerRef.current = null;
          if (isMountedRef.current) {
            setIsPayModalOpen(false);
            setPaySuccess('');
            setPayInvoice(null);
          }
        }, 700);
      }
    } catch (err: unknown) {
      if (isMountedRef.current) {
        const apiErr = err as ApiErrorShape;
        if (apiErr?.status && apiErr.status < 500 && apiErr.status !== 429 && !(apiErr.status === 409 && apiErr.retryAfter)) {
          clearPaymentIdempotencyKey(uid, payInvoice.id);
        }
        setPayError(parseErrorMessage(err, 'Lỗi cập nhật thanh toán.'));
      }
    } finally {
      paySubmittingRef.current = false;
      if (isMountedRef.current) setPaySubmitting(false);
    }
  };

  const handleBatchPreview = async () => {
    setBatchBusy(true);
    setBatchError('');
    try {
      const res = (await axiosClient.post(API_ENDPOINTS.INVOICES.BATCH_PREVIEW, {
        month: batchMonth,
        dueDate: batchDueDate ? new Date(batchDueDate).toISOString() : undefined,
      })) as unknown as ApiEnvelope<BatchPreviewResult>;
      setBatchPreview(res?.data ?? null);
    } catch (err: unknown) {
      setBatchError(parseErrorMessage(err, 'Không thể xem trước hóa đơn hàng loạt.'));
    } finally {
      setBatchBusy(false);
    }
  };

  const handleBatchExecute = async () => {
    setBatchBusy(true);
    setBatchError('');
    try {
      const res = (await axiosClient.post(API_ENDPOINTS.INVOICES.BATCH_EXECUTE, {
        month: batchMonth,
        dueDate: batchDueDate ? new Date(batchDueDate).toISOString() : undefined,
      })) as unknown as ApiEnvelope<{ createdCount: number; skippedCount: number }>;
      setActionNotice({
        type: 'success',
        text: `Đã tạo ${res?.data?.createdCount ?? 0} hóa đơn nháp kỳ ${batchMonth} (bỏ qua ${res?.data?.skippedCount ?? 0} phòng).`,
      });
      setIsBatchModalOpen(false);
      setBatchPreview(null);
      await fetchInvoices(1);
      void fetchSystemStats();
    } catch (err: unknown) {
      setBatchError(parseErrorMessage(err, 'Lỗi khi chạy lập hóa đơn hàng loạt.'));
    } finally {
      setBatchBusy(false);
    }
  };

  const handleSubmitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustInvoice) return;
    setAdjBusy(true);
    setAdjError('');
    try {
      await axiosClient.post(API_ENDPOINTS.INVOICES.ADJUSTMENTS(adjustInvoice.id), {
        adjustmentType: adjType,
        amount: Number(adjAmount),
        reason: adjReason.trim(),
      });
      setActionNotice({ type: 'success', text: `Đã lập đề xuất điều chỉnh hóa đơn #${adjustInvoice.id}.` });
      setAdjustInvoice(null);
      setAdjAmount('');
      setAdjReason('');
      await fetchInvoices(pagination.page);
    } catch (err: unknown) {
      setAdjError(parseErrorMessage(err, 'Không thể tạo điều chỉnh hóa đơn.'));
    } finally {
      setAdjBusy(false);
    }
  };

  const resetBillingFilters = () => {
    setMonthFilter('');
    setRoomFilter('');
    setStatusFilter('');
  };

  return (
    <div className="w-full max-w-7xl mx-auto space-y-6">
      <FeatureHeader
        accent="emerald"
        eyebrow="Tài chính & Kế toán"
        title="Quản Lý Hóa Đơn & Đối Soát Thanh Toán"
        description="Quy trình DRAFT → PENDING_APPROVAL → ISSUED → VOIDED, Maker-Checker, điều chỉnh & đảo giao dịch"
        actions={
          canCreate ? (
            <div className="flex gap-2 flex-wrap">
              <Button variant="secondary" onClick={() => setIsBatchModalOpen(true)}>
                Lập hàng loạt theo tháng
              </Button>
              <Button variant="primary" onClick={handleOpenCreateModal}>
                Lập hóa đơn mới
              </Button>
            </div>
          ) : undefined
        }
      />

      {actionNotice && (
        <AlertBanner
          type={actionNotice.type}
          message={actionNotice.text}
          onClose={() => setActionNotice(null)}
        />
      )}

      <BillingOverviewStats
        systemStats={systemStats}
        systemStatsLoading={systemStatsLoading}
        pageFinancialSummary={pageFinancialSummary}
      />

      {(canViewFinanceSummary || canViewExpenses || canViewBudgets || canViewPeriods || canViewTariffs || canViewFinReports) && (
        <div className="rounded-2xl bg-white border border-slate-200/85 p-3.5 flex flex-wrap items-center justify-between gap-2 shadow-xs">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-slate-700">Nghiệp vụ Kế toán:</span>
            {activePeriodLabel && (
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold">
                Kỳ: {activePeriodLabel}
              </span>
            )}
            {canViewExpenses && pendingExpensesCount > 0 && (
              <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                {pendingExpensesCount} phiếu chi chờ duyệt
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {canViewFinanceSummary && (
              <Link to="/finance/overview" className="min-h-[34px] inline-flex items-center px-3 rounded-lg bg-slate-50 hover:bg-teal-50 border border-slate-200 text-xs font-semibold text-slate-700 hover:text-teal-800 transition">
                Tổng quan thu chi
              </Link>
            )}
            {canViewFinanceSummary && (
              <Link to="/finance/debt-aging" className="min-h-[34px] inline-flex items-center px-3 rounded-lg bg-slate-50 hover:bg-teal-50 border border-slate-200 text-xs font-semibold text-slate-700 hover:text-teal-800 transition">
                Tuổi nợ
              </Link>
            )}
            {canViewExpenses && (
              <Link to="/finance/expenses" className="min-h-[34px] inline-flex items-center px-3 rounded-lg bg-slate-50 hover:bg-teal-50 border border-slate-200 text-xs font-semibold text-slate-700 hover:text-teal-800 transition">
                Phiếu chi
              </Link>
            )}
            {canViewBudgets && (
              <Link to="/finance/budgets" className="min-h-[34px] inline-flex items-center px-3 rounded-lg bg-slate-50 hover:bg-teal-50 border border-slate-200 text-xs font-semibold text-slate-700 hover:text-teal-800 transition">
                Ngân sách
              </Link>
            )}
            {canViewPeriods && (
              <Link to="/finance/periods" className="min-h-[34px] inline-flex items-center px-3 rounded-lg bg-slate-50 hover:bg-teal-50 border border-slate-200 text-xs font-semibold text-slate-700 hover:text-teal-800 transition">
                Kỳ kế toán
              </Link>
            )}
            {canViewTariffs && (
              <Link to="/finance/tariffs" className="min-h-[34px] inline-flex items-center px-3 rounded-lg bg-slate-50 hover:bg-teal-50 border border-slate-200 text-xs font-semibold text-slate-700 hover:text-teal-800 transition">
                Biểu phí
              </Link>
            )}
            {canViewFinReports && (
              <Link to="/reports" className="min-h-[34px] inline-flex items-center px-3 rounded-lg bg-teal-50 hover:bg-teal-100 border border-teal-200 text-xs font-semibold text-teal-800 transition">
                Báo cáo →
              </Link>
            )}
          </div>
        </div>
      )}

      {systemStatsError && <AlertBanner type="warning" message={systemStatsError} />}
      {roomsPaginationWarning && <AlertBanner type="warning" message={roomsPaginationWarning} />}

      <BillingFilterBar
        monthFilter={monthFilter}
        setMonthFilter={setMonthFilter}
        roomFilter={roomFilter}
        setRoomFilter={setRoomFilter}
        statusFilter={statusFilter}
        setStatusFilter={setStatusFilter}
        availableRooms={availableRooms}
        onResetFilters={resetBillingFilters}
      />

      <BillingInvoiceTable
        invoices={invoices}
        loading={loading}
        errorMessage={errorMessage}
        pagination={pagination}
        hasActiveFilter={Boolean(monthFilter || roomFilter || statusFilter)}
        onResetFilters={resetBillingFilters}
        onOpenCreateModal={handleOpenCreateModal}
        onOpenPayModal={handleOpenPayModal}
        onViewPayments={setViewingPaymentsInvoice}
        onPageChange={(p) => void fetchInvoices(p)}
        currentUserId={currentUserId}
        canSubmit={canSubmit}
        canApprove={canApprove}
        canReconcile={canReconcile}
        canVoid={canVoid}
        canAdjust={canAdjust}
        onSubmitForApproval={(inv) => void handleSubmitForApproval(inv)}
        onApproveInvoice={(inv) => void handleApproveInvoice(inv)}
        onVoidInvoice={(inv) => void handleVoidInvoice(inv)}
        onOpenAdjustModal={(inv) => {
          setAdjustInvoice(inv);
          setAdjError('');
        }}
      />

      <CreateInvoiceModal
        isOpen={isCreateModalOpen}
        onClose={() => {
          clearCreateCloseTimer();
          setIsCreateModalOpen(false);
        }}
        onSubmit={(e) => void handleSubmitCreateInvoice(e)}
        formData={createFormData}
        setFormData={setCreateFormData}
        availableRooms={availableRooms}
        submitting={createSubmitting}
        error={createError}
        success={createSuccess}
        calculatedTotalCents={calculatedTotalNewInvoiceCents}
      />

      <PaymentReconciliationModal
        isOpen={isPayModalOpen}
        onClose={() => {
          clearPayCloseTimer();
          setIsPayModalOpen(false);
        }}
        onSubmit={(e) => void handleSubmitPayment(e)}
        invoice={payInvoice}
        formData={payFormData}
        setFormData={setPayFormData}
        submitting={paySubmitting}
        error={payError}
        success={paySuccess}
        allowPartialPayment={allowPartialPayment}
      />

      <PaymentHistoryModal
        invoice={viewingPaymentsInvoice}
        onClose={() => setViewingPaymentsInvoice(null)}
        canRequestReversal={canRequestReversal}
        canApproveReversal={canApproveReversal}
        currentUserId={currentUserId}
        onRequestReversal={async (invoiceId, paymentId, amount, reason) => {
          await axiosClient.post(API_ENDPOINTS.INVOICES.PAYMENT_REVERSALS(invoiceId, paymentId), {
            amount: Number(amount),
            reason,
          });
          setActionNotice({ type: 'success', text: 'Đã gửi đề xuất đảo giao dịch (chờ duyệt).' });
          await fetchInvoices(pagination.page);
          setViewingPaymentsInvoice(null);
        }}
        onApproveReversal={async (invoiceId, paymentId, revId) => {
          await axiosClient.post(API_ENDPOINTS.INVOICES.PAYMENT_REVERSAL_APPROVE(invoiceId, paymentId, revId));
          setActionNotice({ type: 'success', text: 'Đã duyệt đảo giao dịch và cập nhật công nợ.' });
          await fetchInvoices(pagination.page);
          setViewingPaymentsInvoice(null);
        }}
        onRejectReversal={async (invoiceId, paymentId, revId, reason) => {
          await axiosClient.post(API_ENDPOINTS.INVOICES.PAYMENT_REVERSAL_REJECT(invoiceId, paymentId, revId), {
            reason,
          });
          setActionNotice({ type: 'success', text: 'Đã từ chối đề xuất đảo giao dịch.' });
          await fetchInvoices(pagination.page);
          setViewingPaymentsInvoice(null);
        }}
      />

      <Modal
        isOpen={isBatchModalOpen}
        onClose={() => setIsBatchModalOpen(false)}
        title="Lập Hóa Đơn Định Kỳ Hàng Loạt"
        maxWidth="lg"
      >
        <div className="space-y-4">
          {batchError && <AlertBanner type="error" message={batchError} />}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Kỳ hóa đơn (YYYY-MM)</label>
              <input
                type="month"
                value={batchMonth}
                onChange={(e) => setBatchMonth(e.target.value)}
                className="w-full min-h-[40px] border border-slate-300 rounded-lg px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Hạn thanh toán</label>
              <input
                type="date"
                value={batchDueDate}
                onChange={(e) => setBatchDueDate(e.target.value)}
                className="w-full min-h-[40px] border border-slate-300 rounded-lg px-3 text-sm"
              />
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" isLoading={batchBusy} onClick={() => void handleBatchPreview()}>
              Xem trước (Preview)
            </Button>
            <Button
              variant="primary"
              isLoading={batchBusy}
              disabled={!batchPreview || batchPreview.eligibleCount === 0}
              onClick={() => void handleBatchExecute()}
            >
              Thực thi tạo hóa đơn nháp ({batchPreview?.eligibleCount ?? 0})
            </Button>
          </div>
          {batchPreview && (
            <div className="text-xs space-y-2 max-h-64 overflow-y-auto border rounded-lg p-3 bg-slate-50">
              <div className="font-semibold">
                Quét {batchPreview.eligibleCount + batchPreview.skippedCount} phòng · Đủ điều kiện: {batchPreview.eligibleCount} · Bỏ qua: {batchPreview.skippedCount}
                {typeof batchPreview.activeTariffCount === 'number' ? ` · Biểu phí hiệu lực: ${batchPreview.activeTariffCount}` : ''}
              </div>
              {batchPreview.eligibleRooms.map((row) => (
                <div key={`ok-${row.roomId}`} className="flex flex-wrap justify-between gap-2 border-b py-1 last:border-b-0">
                  <span className="font-medium text-slate-800">Phòng {row.roomNumber}</span>
                  <span className="text-right text-slate-700">
                    {Number(row.totalAmount).toLocaleString('vi-VN')} ₫ ({row.lineCount} dòng)
                    {typeof row.vehicleCount === 'number' && row.vehicleCount > 0 && (
                      <span className="ml-1 text-emerald-700">
                        · {row.vehicleCount} xe ({Number(row.parkingFee || 0).toLocaleString('vi-VN')} ₫
                        {row.parkingTariffName ? ` - ${row.parkingTariffName}` : ''})
                      </span>
                    )}
                  </span>
                </div>
              ))}
              {batchPreview.skippedRooms.map((row) => (
                <div key={`skip-${row.roomId}`} className="flex justify-between gap-2 border-b py-1 last:border-b-0 text-slate-500">
                  <span>Phòng {row.roomNumber}</span>
                  <span>
                    Bỏ qua:{' '}
                    {row.reason === 'ROOM_ARCHIVED'
                      ? 'Căn hộ đã lưu trữ'
                      : row.reason === 'ROOM_NOT_OCCUPIED'
                        ? 'Căn hộ chưa có người ở'
                        : row.reason === 'ALREADY_BILLED'
                          ? 'Đã lập hóa đơn kỳ này'
                          : row.reason === 'ZERO_AMOUNT_OR_NO_LINES'
                            ? 'Không có khoản phí phát sinh'
                            : row.reason || 'Không đủ điều kiện'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      <Modal
        isOpen={adjustInvoice !== null}
        onClose={() => setAdjustInvoice(null)}
        title={adjustInvoice ? `Đề xuất điều chỉnh Hóa đơn #${adjustInvoice.id}` : ''}
      >
        <form onSubmit={(e) => void handleSubmitAdjustment(e)} className="space-y-3">
          {adjError && <AlertBanner type="error" message={adjError} />}
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Loại điều chỉnh</label>
            <select
              value={adjType}
              onChange={(e) => setAdjType(e.target.value as 'DEBIT' | 'CREDIT')}
              className="w-full min-h-[40px] border border-slate-300 rounded-lg px-3 text-sm"
            >
              <option value="DEBIT">Ghi tăng (DEBIT)</option>
              <option value="CREDIT">Giảm trừ (CREDIT)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Số tiền (VND)</label>
            <input
              type="number"
              required
              min="1"
              value={adjAmount}
              onChange={(e) => setAdjAmount(e.target.value)}
              className="w-full min-h-[40px] border border-slate-300 rounded-lg px-3 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Lý do điều chỉnh</label>
            <textarea
              required
              rows={2}
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAdjustInvoice(null)}>
              Hủy
            </Button>
            <Button type="submit" variant="primary" isLoading={adjBusy}>
              Gửi đề xuất
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={voidTargetInvoice !== null}
        onClose={() => { if (!voidBusy) setVoidTargetInvoice(null); }}
        title={voidTargetInvoice ? `Xác nhận hủy (VOID) Hóa đơn #${voidTargetInvoice.id}` : ''}
        description="Bắt buộc nhập lý do hủy tối thiểu 5 ký tự để lưu vào AuditLog."
      >
        <form onSubmit={(e) => void handleConfirmVoidInvoice(e)} className="space-y-3">
          {voidError && <AlertBanner type="error" message={voidError} />}
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Lý do hủy hóa đơn *
            </label>
            <textarea
              required
              rows={3}
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="Nhập lý do hủy (tối thiểu 5 ký tự)..."
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20 outline-none"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" disabled={voidBusy} onClick={() => setVoidTargetInvoice(null)}>
              Hủy
            </Button>
            <Button type="submit" variant="danger" isLoading={voidBusy}>
              Xác nhận VOID
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default BillingManagerPage;
