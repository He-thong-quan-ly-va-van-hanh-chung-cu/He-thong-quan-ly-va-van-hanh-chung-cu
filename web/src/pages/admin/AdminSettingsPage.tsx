import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import type { ApiEnvelope } from '../../utils/auth';
import { useAuth } from '../../contexts/AuthContext';
import {
  AlertBanner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FeatureHeader,
  LoadingSpinner,
} from '../../components/common';

interface BuildingConfigPayload {
  id: number;
  buildingName: string;
  address?: string | null;
  logoUrl?: string | null;
  workingHours?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  bankId?: string | null;
  bankAccountNo?: string | null;
  bankAccountName?: string | null;
  hotlines?: Array<{ label: string; phone: string }> | null;
  defaultSlaHours?: Record<string, number> | null;
  approvalThresholds?: Record<string, number> | null;
  allowPartialPayment?: boolean;
  allowBillingNonOccupiedRooms?: boolean;
}

export const AdminSettingsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canEdit = hasPermission('settings.manage_settings');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [buildingName, setBuildingName] = useState('');
  const [address, setAddress] = useState('');
  const [workingHours, setWorkingHours] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [bankId, setBankId] = useState('');
  const [bankAccountNo, setBankAccountNo] = useState('');
  const [bankAccountName, setBankAccountName] = useState('');
  const [slaUrgent, setSlaUrgent] = useState('4');
  const [slaHigh, setSlaHigh] = useState('24');
  const [slaMedium, setSlaMedium] = useState('48');
  const [slaLow, setSlaLow] = useState('72');
  const [expenseAdminMax, setExpenseAdminMax] = useState('5000000');
  const [requireBqtAbove, setRequireBqtAbove] = useState('20000000');
  const [invoiceBqtAbove, setInvoiceBqtAbove] = useState('20000000');
  const [adjustmentBqtAbove, setAdjustmentBqtAbove] = useState('5000000');
  const [reversalBqtAbove, setReversalBqtAbove] = useState('5000000');
  const [allowPartialPayment, setAllowPartialPayment] = useState(false);
  const [allowBillingNonOccupiedRooms, setAllowBillingNonOccupiedRooms] = useState(false);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = (await axiosClient.get(
        API_ENDPOINTS.SETTINGS.BUILDING
      )) as unknown as ApiEnvelope<BuildingConfigPayload>;
      const cfg = res?.data;
      if (cfg) {
        setBuildingName(cfg.buildingName || '');
        setAddress(cfg.address || '');
        setWorkingHours(cfg.workingHours || '');
        setContactPhone(cfg.contactPhone || '');
        setContactEmail(cfg.contactEmail || '');
        setLogoUrl(cfg.logoUrl || '');
        setBankId(cfg.bankId || '');
        setBankAccountNo(cfg.bankAccountNo || '');
        setBankAccountName(cfg.bankAccountName || '');
        setSlaUrgent(String(cfg.defaultSlaHours?.URGENT ?? 4));
        setSlaHigh(String(cfg.defaultSlaHours?.HIGH ?? 24));
        setSlaMedium(String(cfg.defaultSlaHours?.MEDIUM ?? 48));
        setSlaLow(String(cfg.defaultSlaHours?.LOW ?? 72));
        setExpenseAdminMax(String(cfg.approvalThresholds?.expenseAdminMax ?? 5000000));
        setRequireBqtAbove(String(cfg.approvalThresholds?.requireBqtAbove ?? 20000000));
        setInvoiceBqtAbove(String(cfg.approvalThresholds?.invoiceBqtAbove ?? 20000000));
        setAdjustmentBqtAbove(String(cfg.approvalThresholds?.adjustmentBqtAbove ?? 5000000));
        setReversalBqtAbove(String(cfg.approvalThresholds?.reversalBqtAbove ?? 5000000));
        setAllowPartialPayment(Boolean(cfg.allowPartialPayment));
        setAllowBillingNonOccupiedRooms(Boolean(cfg.allowBillingNonOccupiedRooms));
      }
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải cấu hình tòa nhà.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await axiosClient.put(API_ENDPOINTS.SETTINGS.BUILDING, {
        buildingName: buildingName.trim(),
        address: address.trim() || null,
        workingHours: workingHours.trim() || null,
        contactPhone: contactPhone.trim() || null,
        contactEmail: contactEmail.trim() || null,
        logoUrl: logoUrl.trim() || null,
        bankId: bankId.trim() || null,
        bankAccountNo: bankAccountNo.trim() || null,
        bankAccountName: bankAccountName.trim() || null,
        defaultSlaHours: {
          URGENT: Number(slaUrgent),
          HIGH: Number(slaHigh),
          MEDIUM: Number(slaMedium),
          LOW: Number(slaLow),
        },
        approvalThresholds: {
          expenseAdminMax: Number(expenseAdminMax),
          requireBqtAbove: Number(requireBqtAbove),
          invoiceBqtAbove: Number(invoiceBqtAbove),
          adjustmentBqtAbove: Number(adjustmentBqtAbove),
          reversalBqtAbove: Number(reversalBqtAbove),
        },
        allowPartialPayment,
        allowBillingNonOccupiedRooms,
      });
      setNotice('Đã lưu cấu hình tòa nhà và ghi nhận vào Audit Log.');
      await loadConfig();
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể lưu cấu hình tòa nhà.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingSpinner text="Đang tải cấu hình tòa nhà..." />;

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="slate"
        eyebrow="Cấu hình hệ thống"
        title="Cấu hình một tòa chung cư"
        description="Thông tin hiển thị, kênh liên hệ, tài khoản ngân hàng, SLA xử lý sự cố và ngưỡng phê duyệt."
      />

      {!canEdit && (
        <AlertBanner
          type="warning"
          message="Bạn đang xem ở chế độ chỉ đọc (thiếu quyền settings.manage_settings)."
        />
      )}
      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}
      {notice && <AlertBanner type="success" message={notice} onClose={() => setNotice('')} />}

      <form onSubmit={(e) => void handleSave(e)} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Thông tin chung</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Tên tòa nhà *</label>
              <input
                required
                disabled={!canEdit}
                value={buildingName}
                onChange={(e) => setBuildingName(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Địa chỉ</label>
              <input
                disabled={!canEdit}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Giờ làm việc</label>
              <input
                disabled={!canEdit}
                value={workingHours}
                onChange={(e) => setWorkingHours(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Logo URL (http/https)</label>
              <input
                disabled={!canEdit}
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Số điện thoại liên hệ</label>
              <input
                disabled={!canEdit}
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Email liên hệ</label>
              <input
                type="email"
                disabled={!canEdit}
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
            </div>
          </CardContent>
        </Card>

        <Card className="border-t-4 border-t-amber-500">
          <CardHeader>
            <CardTitle>Thông tin ngân hàng & Ngưỡng phê duyệt (Nhạy cảm — ghi CRITICAL Audit Log)</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Mã ngân hàng (Bank ID)</label>
              <input
                disabled={!canEdit}
                value={bankId}
                onChange={(e) => setBankId(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Số tài khoản</label>
              <input
                disabled={!canEdit}
                value={bankAccountNo}
                onChange={(e) => setBankAccountNo(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Tên chủ tài khoản</label>
              <input
                disabled={!canEdit}
                value={bankAccountName}
                onChange={(e) => setBankAccountName(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
            </div>
            <div>
              <label htmlFor="threshold-expense-admin-max" className="block text-xs font-semibold text-slate-600 mb-1">
                Ngưỡng phiếu chi chính cần ADMIN độc lập duyệt (VNĐ)
              </label>
              <input
                id="threshold-expense-admin-max"
                type="number"
                min={0}
                disabled={!canEdit}
                value={expenseAdminMax}
                onChange={(e) => setExpenseAdminMax(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Ngưỡng chính cho phiếu chi (ExpenseVoucher): vượt mức này sẽ chuyển sang PENDING_ADMIN_APPROVAL và yêu cầu quyền finance.approve.
              </p>
            </div>
            <div>
              <label htmlFor="threshold-require-fallback" className="block text-xs font-semibold text-slate-600 mb-1">
                Ngưỡng dự phòng toàn cục (Fallback khi thiếu ngưỡng riêng, VNĐ)
              </label>
              <input
                id="threshold-require-fallback"
                type="number"
                min={0}
                disabled={!canEdit}
                value={requireBqtAbove}
                onChange={(e) => setRequireBqtAbove(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Chỉ làm ngưỡng dự phòng khi ngưỡng riêng từng loại bị xóa/để trống; không ghi đè ngưỡng phiếu chi chính đang cấu hình.
              </p>
            </div>
            <div>
              <label htmlFor="threshold-invoice-approve" className="block text-xs font-semibold text-slate-600 mb-1">
                Ngưỡng hóa đơn cần quyền finance.approve (VNĐ)
              </label>
              <input
                id="threshold-invoice-approve"
                type="number"
                min={0}
                disabled={!canEdit}
                value={invoiceBqtAbove}
                onChange={(e) => setInvoiceBqtAbove(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Hóa đơn vượt mức này bắt buộc ADMIN độc lập có quyền finance.approve phê duyệt.
              </p>
            </div>
            <div>
              <label htmlFor="threshold-adjustment-approve" className="block text-xs font-semibold text-slate-600 mb-1">
                Ngưỡng điều chỉnh HĐ cần quyền finance.approve (VNĐ)
              </label>
              <input
                id="threshold-adjustment-approve"
                type="number"
                min={0}
                disabled={!canEdit}
                value={adjustmentBqtAbove}
                onChange={(e) => setAdjustmentBqtAbove(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Phiếu điều chỉnh vượt mức này bắt buộc ADMIN độc lập có quyền finance.approve phê duyệt.
              </p>
            </div>
            <div>
              <label htmlFor="threshold-reversal-approve" className="block text-xs font-semibold text-slate-600 mb-1">
                Ngưỡng đảo thanh toán cần quyền finance.approve (VNĐ)
              </label>
              <input
                id="threshold-reversal-approve"
                type="number"
                min={0}
                disabled={!canEdit}
                value={reversalBqtAbove}
                onChange={(e) => setReversalBqtAbove(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Yêu cầu đảo giao dịch vượt mức này bắt buộc ADMIN độc lập có quyền finance.approve phê duyệt.
              </p>
            </div>
            <div className="md:col-span-3 pt-2 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="flex items-start gap-2.5 cursor-pointer text-sm">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={allowPartialPayment}
                  onChange={(e) => setAllowPartialPayment(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-emerald-600"
                />
                <span>
                  <span className="font-semibold text-slate-800 block">Cho phép thanh toán một phần</span>
                  <span className="text-xs text-slate-500">Khi tắt, hóa đơn bắt buộc thu đủ 100% số tiền còn lại trong một lần.</span>
                </span>
              </label>
              <label className="flex items-start gap-2.5 cursor-pointer text-sm">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={allowBillingNonOccupiedRooms}
                  onChange={(e) => setAllowBillingNonOccupiedRooms(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-emerald-600"
                />
                <span>
                  <span className="font-semibold text-slate-800 block">Cho phép lập hóa đơn hàng loạt cho phòng chưa có người ở</span>
                  <span className="text-xs text-slate-500">Mặc định chỉ lập hóa đơn định kỳ cho phòng OCCUPIED.</span>
                </span>
              </label>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>SLA mặc định theo mức độ sự cố (giờ)</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Khẩn cấp (URGENT)</label>
              <input
                type="number"
                min={1}
                max={720}
                disabled={!canEdit}
                value={slaUrgent}
                onChange={(e) => setSlaUrgent(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Cao (HIGH)</label>
              <input
                type="number"
                min={1}
                max={720}
                disabled={!canEdit}
                value={slaHigh}
                onChange={(e) => setSlaHigh(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Trung bình (MEDIUM)</label>
              <input
                type="number"
                min={1}
                max={720}
                disabled={!canEdit}
                value={slaMedium}
                onChange={(e) => setSlaMedium(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Thấp (LOW)</label>
              <input
                type="number"
                min={1}
                max={720}
                disabled={!canEdit}
                value={slaLow}
                onChange={(e) => setSlaLow(e.target.value)}
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
              />
            </div>
          </CardContent>
        </Card>

        {canEdit && (
          <div className="flex justify-end">
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Đang lưu cấu hình...' : 'Lưu cấu hình tòa nhà'}
            </Button>
          </div>
        )}
      </form>
    </div>
  );
};
