import React from 'react';
import { Modal, AlertBanner, Button } from '../../components/common';
import { InvoiceItem, PayFormData, PaymentMethodType } from './types';
import { formatCents, formatCurrency, subtractMoney, toCents } from './money';

const inputClass =
  'w-full px-3 py-2 min-h-[44px] sm:min-h-[40px] text-sm rounded-xl border border-slate-200 bg-white text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 outline-none disabled:bg-slate-50 disabled:cursor-not-allowed';

const labelClass = 'block text-xs font-semibold text-slate-700 mb-1.5';

interface PaymentReconciliationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  invoice: InvoiceItem | null;
  formData: PayFormData;
  setFormData: React.Dispatch<React.SetStateAction<PayFormData>>;
  submitting: boolean;
  error: string;
  success: string;
  allowPartialPayment: boolean;
}

export const PaymentReconciliationModal: React.FC<PaymentReconciliationModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  invoice,
  formData,
  setFormData,
  submitting,
  error,
  success,
  allowPartialPayment,
}) => {
  if (!isOpen || !invoice) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title={`Đối Soát & Xác Nhận Thu Tiền [HĐ #${invoice.id}]`}
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        {error && <AlertBanner type="error" message={error} />}
        {success && <AlertBanner type="success" message={success} />}

        <div className="bg-slate-50 px-4 py-3 rounded-xl border border-slate-200 text-xs sm:text-[13px] leading-relaxed space-y-0.5 tabular-nums">
          <div>
            <strong>Căn hộ:</strong> P.{invoice.room?.roomNumber || invoice.roomId} - Kỳ:{' '}
            <span className="font-bold text-indigo-700">{invoice.month}</span>
          </div>
          <div>
            <strong>Tổng tiền:</strong> {formatCurrency(invoice.totalAmount, true)}
          </div>
          {Number(invoice.paidAmount) > 0 && (
            <div>
              <strong>Đã nộp trước:</strong> {formatCurrency(invoice.paidAmount, true)}
            </div>
          )}
          <div>
            <strong>Số tiền còn phải thu:</strong>{' '}
            <span className="font-bold text-rose-600">
              {formatCents(
                subtractMoney(
                  toCents(invoice.totalAmount, true),
                  toCents(invoice.paidAmount, true)
                )
              )}
            </span>
          </div>
        </div>

        <div>
          <label className={labelClass}>
            Số tiền thực thu (VND) <span className="text-rose-500" aria-hidden="true">*</span>
          </label>
          <input
            type="number"
            required
            step="any"
            min="1"
            readOnly={!allowPartialPayment}
            value={formData.paidAmount}
            onChange={(e) => setFormData({ ...formData, paidAmount: e.target.value })}
            disabled={submitting}
            className={`${inputClass} font-bold tabular-nums ${
              allowPartialPayment ? 'bg-white cursor-text' : 'bg-slate-100 cursor-not-allowed'
            }`}
          />
          <p className="mt-1.5 text-xs text-slate-500">
            {allowPartialPayment
              ? 'Hệ thống đang bật thanh toán một phần: có thể nhập số tiền <= số còn lại.'
              : 'Theo cấu hình tòa nhà hiện tại, hóa đơn bắt buộc thanh toán đủ 100% số tiền còn lại trong 1 lần.'}
          </p>
        </div>

        <div>
          <label className={labelClass}>
            Phương thức thanh toán <span className="text-rose-500" aria-hidden="true">*</span>
          </label>
          <select
            value={formData.paymentMethod}
            onChange={(e) =>
              setFormData({
                ...formData,
                paymentMethod: e.target.value as PaymentMethodType,
              })
            }
            disabled={submitting}
            className={inputClass}
          >
            <option value="VIETQR">VietQR (Đối soát thủ công)</option>
            <option value="BANK_TRANSFER">Chuyển khoản trực tiếp</option>
            <option value="CASH">Tiền mặt tại quầy Ban quản lý</option>
          </select>
        </div>

        <div>
          <label className={labelClass}>Mã chuẩn chi / Mã giao dịch ngân hàng</label>
          <input
            type="text"
            maxLength={100}
            placeholder="Ví dụ: FT2610..., VCB987..."
            value={formData.transactionCode}
            onChange={(e) => setFormData({ ...formData, transactionCode: e.target.value })}
            disabled={submitting}
            className={inputClass}
          />
        </div>

        <div>
          <label className={labelClass}>Ghi chú đối soát sao kê</label>
          <textarea
            rows={2}
            maxLength={500}
            placeholder="Ghi chú xác nhận khớp tiền..."
            value={formData.note}
            onChange={(e) => setFormData({ ...formData, note: e.target.value })}
            disabled={submitting}
            className={`${inputClass} min-h-[72px] resize-y`}
          />
        </div>

        <div className="flex flex-wrap justify-end gap-2.5 pt-3 border-t border-slate-200">
          <Button type="button" variant="secondary" disabled={submitting} onClick={onClose}>
            Hủy bỏ
          </Button>
          <Button variant="primary" isLoading={submitting} type="submit">
            {allowPartialPayment ? 'Xác nhận ghi nhận thu tiền' : 'Xác nhận đã thu đủ tiền'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
