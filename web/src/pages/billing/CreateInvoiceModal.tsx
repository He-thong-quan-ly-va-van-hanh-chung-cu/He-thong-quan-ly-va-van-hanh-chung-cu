import React from 'react';
import { Modal, AlertBanner, Button } from '../../components/common';
import { CreateInvoiceFormData, RoomOption } from './types';
import { formatCents } from './money';

const inputClass =
  'w-full px-3 py-2 min-h-[44px] sm:min-h-[40px] text-sm rounded-xl border border-slate-200 bg-white text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 outline-none disabled:bg-slate-50 disabled:cursor-not-allowed';

const labelClass = 'block text-xs font-semibold text-slate-700 mb-1.5';

interface CreateInvoiceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  formData: CreateInvoiceFormData;
  setFormData: React.Dispatch<React.SetStateAction<CreateInvoiceFormData>>;
  availableRooms: RoomOption[];
  submitting: boolean;
  error: string;
  success: string;
  calculatedTotalCents: number | null;
}

export const CreateInvoiceModal: React.FC<CreateInvoiceModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  formData,
  setFormData,
  availableRooms,
  submitting,
  error,
  success,
  calculatedTotalCents,
}) => {
  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title="Lập Hóa Đơn Nháp Hàng Tháng (DRAFT)"
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        {error && <AlertBanner type="error" message={error} />}
        {success && <AlertBanner type="success" message={success} />}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelClass}>
              Căn hộ áp dụng <span className="text-rose-500" aria-hidden="true">*</span>
            </label>
            <select
              required
              value={formData.roomId}
              onChange={(e) => setFormData({ ...formData, roomId: e.target.value })}
              disabled={submitting}
              className={inputClass}
            >
              <option value="">-- Chọn căn hộ --</option>
              {availableRooms.map((r) => (
                <option key={r.id} value={r.id}>
                  Phòng {r.roomNumber} (Tầng {r.floor})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className={labelClass}>
              Kỳ hóa đơn (tháng) <span className="text-rose-500" aria-hidden="true">*</span>
            </label>
            <input
              type="month"
              required
              value={formData.month}
              onChange={(e) => setFormData({ ...formData, month: e.target.value })}
              disabled={submitting}
              className={inputClass}
            />
          </div>
        </div>

        <div>
          <label className={labelClass}>Hạn nộp tiền</label>
          <input
            type="date"
            value={formData.dueDate}
            onChange={(e) => setFormData({ ...formData, dueDate: e.target.value })}
            disabled={submitting}
            className={inputClass}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelClass}>Phí quản lý (VND)</label>
            <input
              type="number"
              min="0"
              step="any"
              value={formData.managementFee}
              onChange={(e) => setFormData({ ...formData, managementFee: e.target.value })}
              disabled={submitting}
              className={`${inputClass} tabular-nums`}
            />
          </div>

          <div>
            <label className={labelClass}>Phí gửi xe (VND)</label>
            <input
              type="number"
              min="0"
              step="any"
              value={formData.parkingFee}
              onChange={(e) => setFormData({ ...formData, parkingFee: e.target.value })}
              disabled={submitting}
              className={`${inputClass} tabular-nums`}
            />
          </div>

          <div>
            <label className={labelClass}>Tiền nước sinh hoạt (VND)</label>
            <input
              type="number"
              min="0"
              step="any"
              value={formData.waterFee}
              onChange={(e) => setFormData({ ...formData, waterFee: e.target.value })}
              disabled={submitting}
              className={`${inputClass} tabular-nums`}
            />
          </div>

          <div>
            <label className={labelClass}>Tiền điện (VND)</label>
            <input
              type="number"
              min="0"
              step="any"
              value={formData.electricFee}
              onChange={(e) => setFormData({ ...formData, electricFee: e.target.value })}
              disabled={submitting}
              className={`${inputClass} tabular-nums`}
            />
          </div>

          <div>
            <label className={labelClass}>Phí sửa chữa (VND)</label>
            <input
              type="number"
              min="0"
              step="any"
              value={formData.repairFee}
              onChange={(e) => setFormData({ ...formData, repairFee: e.target.value })}
              disabled={submitting}
              className={`${inputClass} tabular-nums`}
            />
          </div>

          <div>
            <label className={labelClass}>Phí khác (VND)</label>
            <input
              type="number"
              min="0"
              step="any"
              value={formData.otherFee}
              onChange={(e) => setFormData({ ...formData, otherFee: e.target.value })}
              disabled={submitting}
              className={`${inputClass} tabular-nums`}
            />
          </div>
        </div>

        <p className="m-0 text-xs text-slate-500">
          Hóa đơn mới được tạo ở trạng thái DRAFT, cần trình duyệt và người khác phê duyệt (Maker-Checker) để phát hành (ISSUED).
        </p>

        <div className="px-4 py-3 bg-indigo-50/70 rounded-xl border border-indigo-200/80 flex justify-between items-center gap-3">
          <span className="text-sm font-semibold text-slate-900">
            Tổng tiền dự kiến:
          </span>
          <span className="text-lg font-bold text-indigo-700 tabular-nums">
            {formatCents(calculatedTotalCents)}
          </span>
        </div>

        <div className="flex flex-wrap justify-end gap-2.5 pt-3 border-t border-slate-200">
          <Button type="button" variant="secondary" disabled={submitting} onClick={onClose}>
            Hủy bỏ
          </Button>
          <Button variant="primary" isLoading={submitting} type="submit">
            Tạo hóa đơn nháp
          </Button>
        </div>
      </form>
    </Modal>
  );
};
