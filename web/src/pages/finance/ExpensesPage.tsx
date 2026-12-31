import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { ApiEnvelope, getStoredUser } from '../../utils/auth';
import { useAuth } from '../../contexts/AuthContext';
import { formatResidentMoney } from '../../utils/money';
import {
  ActionPromptModal,
  AlertBanner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FeatureHeader,
  LoadingSpinner,
  StatusBadge,
} from '../../components/common';

interface ExpenseVoucher {
  id: number;
  voucherNumber: string;
  expenseDate: string;
  period: string;
  category: string;
  payeeName: string | null;
  description: string;
  amount: string;
  paymentMethod: string;
  status: string;
  createdById: number;
  submittedById?: number | null;
  rejectionReason: string | null;
  contractId?: number | null;
  contract?: { id: number; contractNumber: string; status: string } | null;
  vendor?: { id: number; vendorCode: string; legalName: string } | null;
}

export const ExpensesPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const currentUserId = getStoredUser()?.id ?? null;
  const canCreate = hasPermission('expenses.create');
  const canApprove = hasPermission('expenses.approve');
  const canPay = hasPermission('expenses.pay');

  const [vouchers, setVouchers] = useState<ExpenseVoucher[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [category, setCategory] = useState('BAO_TRI');
  const [payeeName, setPayeeName] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [contractId, setContractId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [promptAction, setPromptAction] = useState<{
    kind: 'reject' | 'pay' | 'void';
    voucher: ExpenseVoucher;
  } | null>(null);
  const [promptBusy, setPromptBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = (await axiosClient.get(API_ENDPOINTS.FINANCE.EXPENSES)) as unknown as ApiEnvelope<ExpenseVoucher[]>;
      setVouchers(Array.isArray(res?.data) ? res.data : []);
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải danh sách phiếu chi.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate || submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await axiosClient.post(API_ENDPOINTS.FINANCE.EXPENSES, {
        period,
        category: category.trim(),
        payeeName: payeeName.trim() || null,
        description: description.trim(),
        amount: Number(amount),
        ...(contractId.trim() ? { contractId: Number(contractId) } : {}),
      });
      setNotice('Đã tạo bản nháp phiếu chi.');
      setPayeeName('');
      setDescription('');
      setAmount('');
      setContractId('');
      await load();
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tạo phiếu chi.');
    } finally {
      setSubmitting(false);
    }
  };

  const act = async (url: string, msg: string, body?: unknown) => {
    setError('');
    setNotice('');
    try {
      await axiosClient.post(url, body);
      setNotice(msg);
      await load();
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Thao tác phiếu chi thất bại.');
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <FeatureHeader
        accent="amber"
        eyebrow="Tài chính & Kế toán"
        title="Phiếu Chi Nội Bộ"
        description="Quy trình DRAFT → PENDING_APPROVAL → APPROVED → PAID với Maker-Checker, ngưỡng phê duyệt và kiểm tra ngân sách."
      />

      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}
      {notice && <AlertBanner type="success" message={notice} onClose={() => setNotice('')} />}

      {canCreate && (
        <Card>
          <CardHeader>
            <CardTitle>Lập bản nháp phiếu chi</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleCreate(e)} className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Kỳ</label>
                <input type="month" required value={period} onChange={(e) => setPeriod(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Danh mục *</label>
                <input required value={category} onChange={(e) => setCategory(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Người nhận</label>
                <input value={payeeName} onChange={(e) => setPayeeName(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Số tiền (VND) *</label>
                <input required type="number" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Nội dung chi *</label>
                <input required value={description} onChange={(e) => setDescription(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">ID Hợp đồng (tùy chọn)</label>
                <input type="number" min="1" value={contractId} onChange={(e) => setContractId(e.target.value)} placeholder="VD: 12" className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              <div className="md:col-span-5 flex justify-end">
                <Button type="submit" variant="primary" isLoading={submitting}>
                  Tạo phiếu chi nháp
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Danh sách phiếu chi ({vouchers.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingSpinner text="Đang tải phiếu chi..." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                    <th className="py-2.5 px-3">Số phiếu</th>
                    <th className="py-2.5 px-3">Kỳ / Danh mục</th>
                    <th className="py-2.5 px-3">Nội dung</th>
                    <th className="py-2.5 px-3">Số tiền</th>
                    <th className="py-2.5 px-3">Trạng thái</th>
                    <th className="py-2.5 px-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {vouchers.map((v) => (
                    <tr key={v.id}>
                      <td className="py-2.5 px-3 font-mono font-semibold text-xs">{v.voucherNumber}</td>
                      <td className="py-2.5 px-3 text-xs">{v.period} · {v.category}</td>
                      <td className="py-2.5 px-3 text-xs">
                        <div className="font-medium">{v.description}</div>
                        {v.payeeName && <div className="text-slate-500">Nhận: {v.payeeName}</div>}
                        {v.contract && <div className="text-indigo-700 font-mono">HĐ: {v.contract.contractNumber} ({v.contract.status})</div>}
                      </td>
                      <td className="py-2.5 px-3 font-bold">{formatResidentMoney(v.amount)}</td>
                      <td className="py-2.5 px-3">
                        <StatusBadge status={v.status} />
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="flex flex-wrap gap-1.5 justify-end">
                          {v.status === 'DRAFT' && canCreate && (
                            <Button size="sm" variant="primary" onClick={() => void act(API_ENDPOINTS.FINANCE.EXPENSE_SUBMIT(v.id), 'Đã trình duyệt phiếu chi.')}>
                              Trình duyệt
                            </Button>
                          )}
                          {(v.status === 'PENDING_APPROVAL' ||
                            v.status === 'PENDING_ADMIN_APPROVAL' ||
                            v.status === 'PENDING_BQT_APPROVAL') &&
                            canApprove && (() => {
                              const isMaker =
                                v.createdById === currentUserId ||
                                (v.submittedById !== null &&
                                  v.submittedById !== undefined &&
                                  v.submittedById === currentUserId);
                              const needsFinanceApprove =
                                (v.status === 'PENDING_ADMIN_APPROVAL' ||
                                  v.status === 'PENDING_BQT_APPROVAL') &&
                                !hasPermission('finance.approve');
                              return (
                                <>
                                  <Button
                                    size="sm"
                                    variant="primary"
                                    disabled={isMaker || needsFinanceApprove}
                                    onClick={() =>
                                      void act(
                                        API_ENDPOINTS.FINANCE.EXPENSE_APPROVE(v.id),
                                        'Đã duyệt phiếu chi.'
                                      )
                                    }
                                  >
                                    {isMaker
                                      ? 'Chờ người khác duyệt'
                                      : needsFinanceApprove
                                        ? 'Chờ ADMIN duyệt'
                                        : 'Duyệt'}
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    disabled={isMaker || needsFinanceApprove}
                                    onClick={() => setPromptAction({ kind: 'reject', voucher: v })}
                                  >
                                    Từ chối
                                  </Button>
                                </>
                              );
                            })()}
                          {v.status === 'APPROVED' && canPay && (
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={() => setPromptAction({ kind: 'pay', voucher: v })}
                            >
                              Xác nhận chi
                            </Button>
                          )}
                          {(v.status === 'DRAFT' || v.status === 'APPROVED') && canApprove && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => setPromptAction({ kind: 'void', voucher: v })}
                            >
                              Hủy
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <ActionPromptModal
        isOpen={Boolean(promptAction)}
        onClose={() => setPromptAction(null)}
        title={
          promptAction?.kind === 'reject'
            ? `Từ chối phiếu chi ${promptAction.voucher.voucherNumber}`
            : promptAction?.kind === 'pay'
              ? `Xác nhận chi tiền ${promptAction.voucher.voucherNumber}`
              : `Hủy phiếu chi ${promptAction?.voucher.voucherNumber || ''}`
        }
        description={
          promptAction?.kind === 'pay'
            ? `Ghi nhận đã giải ngân ${formatResidentMoney(promptAction.voucher.amount)}.`
            : 'Vui lòng nhập lý do rõ ràng để lưu vào nhật ký kiểm toán.'
        }
        fieldLabel={
          promptAction?.kind === 'reject'
            ? 'Lý do từ chối'
            : promptAction?.kind === 'pay'
              ? 'Mã chứng từ chi (tùy chọn)'
              : 'Lý do hủy phiếu chi'
        }
        fieldPlaceholder={
          promptAction?.kind === 'pay'
            ? 'VD: UNC-2026-001'
            : 'Nhập lý do tối thiểu 3 ký tự...'
        }
        required={promptAction?.kind !== 'pay'}
        minLength={promptAction?.kind === 'pay' ? 0 : 3}
        multiline={promptAction?.kind !== 'pay'}
        confirmLabel={
          promptAction?.kind === 'reject'
            ? 'Xác nhận từ chối'
            : promptAction?.kind === 'pay'
              ? 'Xác nhận chi tiền'
              : 'Xác nhận hủy'
        }
        confirmVariant={promptAction?.kind === 'pay' ? 'success' : 'danger'}
        isLoading={promptBusy}
        onConfirm={async ({ primary }) => {
          if (!promptAction) return;
          setPromptBusy(true);
          try {
            if (promptAction.kind === 'reject') {
              await act(API_ENDPOINTS.FINANCE.EXPENSE_REJECT(promptAction.voucher.id), 'Đã từ chối phiếu chi.', {
                rejectionReason: primary,
              });
            } else if (promptAction.kind === 'pay') {
              await act(API_ENDPOINTS.FINANCE.EXPENSE_PAY(promptAction.voucher.id), 'Đã ghi nhận chi tiền.', {
                referenceNumber: primary || undefined,
              });
            } else {
              await act(API_ENDPOINTS.FINANCE.EXPENSE_VOID(promptAction.voucher.id), 'Đã hủy phiếu chi.', {
                reason: primary,
              });
            }
            setPromptAction(null);
          } finally {
            setPromptBusy(false);
          }
        }}
      />
    </div>
  );
};

export default ExpensesPage;
