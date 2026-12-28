import React, { useState } from 'react';
import { Modal, Button, Badge, AlertBanner } from '../../components/common';
import { InvoiceItem } from './types';
import { formatCurrency, MAX_PAYMENT_CENTS } from './money';

interface PaymentHistoryModalProps {
  invoice: InvoiceItem | null;
  onClose: () => void;
  canRequestReversal?: boolean;
  canApproveReversal?: boolean;
  currentUserId?: number | null;
  onRequestReversal?: (invoiceId: number, paymentId: number, amount: string, reason: string) => Promise<void>;
  onApproveReversal?: (invoiceId: number, paymentId: number, revId: number) => Promise<void>;
  onRejectReversal?: (invoiceId: number, paymentId: number, revId: number, reason: string) => Promise<void>;
}

export const PaymentHistoryModal: React.FC<PaymentHistoryModalProps> = ({
  invoice,
  onClose,
  canRequestReversal = false,
  canApproveReversal = false,
  currentUserId = null,
  onRequestReversal,
  onApproveReversal,
  onRejectReversal,
}) => {
  const [targetPaymentId, setTargetPaymentId] = useState<number | null>(null);
  const [revAmount, setRevAmount] = useState('');
  const [revReason, setRevReason] = useState('');
  const [rejectTarget, setRejectTarget] = useState<{ paymentId: number; revId: number } | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  if (!invoice) return null;

  const submitReversal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetPaymentId || !onRequestReversal) return;
    setBusy(true);
    setErr('');
    try {
      await onRequestReversal(invoice.id, targetPaymentId, revAmount, revReason);
      setTargetPaymentId(null);
      setRevAmount('');
      setRevReason('');
    } catch (error: unknown) {
      setErr((error as { message?: string })?.message || 'Không thể lập đề xuất đảo giao dịch.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen={!!invoice}
      onClose={onClose}
      title={`Lịch Sử Thanh Toán & Đảo Giao Dịch [HĐ #${invoice.id}]`}
      maxWidth="lg"
    >
      <div className="space-y-3">
        {err && <AlertBanner type="error" message={err} onClose={() => setErr('')} />}

        <div className="space-y-2 max-h-80 overflow-y-auto">
          {invoice.payments?.map((payment) => (
            <div
              key={payment.id}
              className="p-3 bg-slate-50 rounded-lg border border-slate-200 text-xs space-y-1.5"
            >
              <div className="flex justify-between items-center gap-2">
                <span className="font-bold text-emerald-700 text-sm">
                  +{formatCurrency(payment.amount, true, MAX_PAYMENT_CENTS)}
                </span>
                <span className="text-slate-500">
                  {payment.paidAt ? new Date(payment.paidAt).toLocaleString('vi-VN') : '-'}
                </span>
              </div>
              <div>
                <strong>Phương thức:</strong>{' '}
                {payment.paymentMethod === 'VIETQR'
                  ? 'VietQR'
                  : payment.paymentMethod === 'BANK_TRANSFER'
                  ? 'Chuyển khoản ngân hàng'
                  : payment.paymentMethod === 'CASH'
                  ? 'Tiền mặt'
                  : payment.paymentMethod}
              </div>
              {payment.transactionCode && (
                <div>
                  <strong>Mã chuẩn chi:</strong>{' '}
                  <span className="font-mono">{payment.transactionCode}</span>
                </div>
              )}
              {payment.note && (
                <div>
                  <strong>Ghi chú:</strong> {payment.note}
                </div>
              )}

              {canRequestReversal && onRequestReversal && (
                <div className="pt-1">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setTargetPaymentId(payment.id);
                      setRevAmount(String(payment.amount));
                      setRevReason('');
                    }}
                  >
                    Đề xuất đảo giao dịch
                  </Button>
                </div>
              )}

              {payment.reversals && payment.reversals.length > 0 && (
                <div className="mt-2 pt-2 border-t border-slate-200 space-y-1.5">
                  <div className="font-semibold text-slate-700">Lịch sử đảo giao dịch:</div>
                  {payment.reversals.map((rev) => (
                    <div key={rev.id} className="flex flex-wrap items-center justify-between gap-2 bg-white p-2 rounded border border-slate-200">
                      <div>
                        <span className="font-semibold text-rose-700">
                          -{formatCurrency(rev.amount)}
                        </span>{' '}
                        · <span>{rev.reason}</span>{' '}
                        <Badge
                          variant={
                            rev.status === 'POSTED'
                              ? 'success'
                              : rev.status === 'REJECTED'
                              ? 'danger'
                              : 'warning'
                          }
                        >
                          {rev.status}
                        </Badge>
                      </div>
                      {rev.status === 'PENDING_APPROVAL' && canApproveReversal && onApproveReversal && onRejectReversal && (
                        <div className="flex gap-1.5">
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={busy || rev.createdById === currentUserId}
                            title={rev.createdById === currentUserId ? 'Maker-Checker: không thể tự duyệt' : undefined}
                            onClick={() => {
                              setBusy(true);
                              onApproveReversal(invoice.id, payment.id, rev.id)
                                .catch((e) => setErr((e as { message?: string })?.message || 'Lỗi duyệt đảo giao dịch.'))
                                .finally(() => setBusy(false));
                            }}
                          >
                            Duyệt
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => {
                              setErr('');
                              setRejectTarget({ paymentId: payment.id, revId: rev.id });
                              setRejectReason('');
                            }}
                          >
                            Từ chối
                          </Button>
                        </div>
                      )}
                      {rejectTarget?.paymentId === payment.id && rejectTarget?.revId === rev.id && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!onRejectReversal) return;
                            const trimmed = rejectReason.trim();
                            if (trimmed.length < 5) {
                              setErr('Lý do từ chối đảo giao dịch phải có tối thiểu 5 ký tự.');
                              return;
                            }
                            setBusy(true);
                            setErr('');
                            onRejectReversal(invoice.id, payment.id, rev.id, trimmed)
                              .then(() => {
                                setRejectTarget(null);
                                setRejectReason('');
                              })
                              .catch((error) =>
                                setErr((error as { message?: string })?.message || 'Lỗi từ chối đảo giao dịch.')
                              )
                              .finally(() => setBusy(false));
                          }}
                          className="w-full pt-2 mt-1 border-t border-slate-100 flex flex-wrap items-center gap-2"
                        >
                          <input
                            type="text"
                            required
                            minLength={5}
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            placeholder="Nhập lý do từ chối (tối thiểu 5 ký tự)"
                            className="flex-1 min-w-[200px] border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white"
                          />
                          <Button size="sm" type="submit" variant="danger" isLoading={busy}>
                            Xác nhận từ chối
                          </Button>
                          <Button
                            size="sm"
                            type="button"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => {
                              setRejectTarget(null);
                              setRejectReason('');
                            }}
                          >
                            Hủy
                          </Button>
                        </form>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>

        {targetPaymentId !== null && (
          <form onSubmit={(e) => void submitReversal(e)} className="p-3 rounded-lg border border-amber-300 bg-amber-50 space-y-2">
            <div className="text-xs font-bold text-amber-900">
              Đề xuất đảo giao dịch Payment #{targetPaymentId} (cần Maker-Checker phê duyệt)
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <input
                type="number"
                required
                min="1"
                step="any"
                value={revAmount}
                onChange={(e) => setRevAmount(e.target.value)}
                placeholder="Số tiền đảo (VND)"
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white"
              />
              <input
                type="text"
                required
                value={revReason}
                onChange={(e) => setRevReason(e.target.value)}
                placeholder="Lý do đảo giao dịch (tối thiểu 5 ký tự)"
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" type="button" variant="secondary" onClick={() => setTargetPaymentId(null)}>
                Hủy
              </Button>
              <Button size="sm" type="submit" variant="primary" isLoading={busy}>
                Gửi đề xuất đảo
              </Button>
            </div>
          </form>
        )}

        <div className="flex justify-end pt-2 border-t border-slate-200">
          <Button variant="secondary" onClick={onClose}>
            Đóng
          </Button>
        </div>
      </div>
    </Modal>
  );
};
