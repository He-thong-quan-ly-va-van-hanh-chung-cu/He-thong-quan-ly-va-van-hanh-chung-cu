import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { ApiEnvelope, getStoredUser } from '../../utils/auth';
import { useAuth } from '../../contexts/AuthContext';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FeatureHeader,
  LoadingSpinner,
} from '../../components/common';

interface AccountingPeriod {
  id: number;
  period: string;
  status: 'OPEN' | 'LOCKED' | 'CLOSED';
  lockedById: number | null;
  lockedBy?: { fullName: string } | null;
  lockedAt: string | null;
  unlockedBy?: { fullName: string } | null;
  unlockedAt: string | null;
  reason: string | null;
}

export const AccountingPeriodsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const currentUserId = getStoredUser()?.id ?? null;
  const canManage = hasPermission('accounting_periods.manage');
  const canReopen = hasPermission('accounting_periods.reopen');

  const [periods, setPeriods] = useState<AccountingPeriod[]>([]);
  const [targetPeriod, setTargetPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = (await axiosClient.get(API_ENDPOINTS.FINANCE.PERIODS)) as unknown as ApiEnvelope<AccountingPeriod[]>;
      setPeriods(Array.isArray(res?.data) ? res.data : []);
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải danh sách kỳ kế toán.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (url: string, msg: string, body?: unknown) => {
    setError('');
    setNotice('');
    try {
      await axiosClient.post(url, body);
      setNotice(msg);
      setReason('');
      await load();
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Thao tác kỳ kế toán thất bại.');
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <FeatureHeader
        accent="slate"
        eyebrow="Kiểm soát kế toán"
        title="Kỳ Kế Toán & Khóa Sổ"
        description="Khóa/chốt kỳ để chặn mọi chỉnh sửa tài chính phát sinh. Mở lại kỳ yêu cầu quyền đặc biệt, lý do >= 5 ký tự và Maker-Checker."
      />

      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}
      {notice && <AlertBanner type="success" message={notice} onClose={() => setNotice('')} />}

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle>Khóa / Chốt kỳ kế toán mới</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Kỳ (YYYY-MM)</label>
              <input
                type="month"
                value={targetPeriod}
                onChange={(e) => setTargetPeriod(e.target.value)}
                className="min-h-[40px] border rounded-lg px-3 text-sm"
              />
            </div>
            <div className="flex-1 min-w-[220px]">
              <label className="block text-xs font-semibold text-slate-600 mb-1">Ghi chú / Lý do</label>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="VD: Hoàn tất đối soát tháng..."
                className="w-full min-h-[40px] border rounded-lg px-3 text-sm"
              />
            </div>
            <Button
              variant="secondary"
              onClick={() => void act(API_ENDPOINTS.FINANCE.PERIOD_LOCK(targetPeriod), `Đã khóa kỳ ${targetPeriod}.`, { reason })}
            >
              Khóa kỳ (LOCK)
            </Button>
            <Button
              variant="primary"
              onClick={() => void act(API_ENDPOINTS.FINANCE.PERIOD_CLOSE(targetPeriod), `Đã chốt kỳ ${targetPeriod}.`, { reason })}
            >
              Chốt kỳ (CLOSE)
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Lịch sử trạng thái kỳ kế toán</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingSpinner text="Đang tải kỳ kế toán..." />
          ) : periods.length === 0 ? (
            <p className="text-sm text-slate-500">Chưa có kỳ nào bị khóa/chốt. Mọi kỳ hiện mặc định ở trạng thái OPEN.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                    <th className="py-2.5 px-3">Kỳ</th>
                    <th className="py-2.5 px-3">Trạng thái</th>
                    <th className="py-2.5 px-3">Người khóa / chốt</th>
                    <th className="py-2.5 px-3">Lý do</th>
                    <th className="py-2.5 px-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {periods.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2.5 px-3 font-bold">{p.period}</td>
                      <td className="py-2.5 px-3">
                        <Badge variant={p.status === 'OPEN' ? 'success' : p.status === 'LOCKED' ? 'warning' : 'danger'}>
                          {p.status}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3 text-xs">{p.lockedBy?.fullName || '—'}</td>
                      <td className="py-2.5 px-3 text-xs">{p.reason || '—'}</td>
                      <td className="py-2.5 px-3 text-right">
                        {(p.status === 'LOCKED' || p.status === 'CLOSED') && canReopen && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={p.lockedById === currentUserId}
                            title={p.lockedById === currentUserId ? 'Maker-Checker: người khóa không được tự mở lại' : undefined}
                            onClick={() => {
                              const reopenReason = window.prompt(`Nhập lý do mở lại kỳ ${p.period} (tối thiểu 5 ký tự):`);
                              if (!reopenReason || reopenReason.trim().length < 5) return;
                              void act(API_ENDPOINTS.FINANCE.PERIOD_REOPEN(p.period), `Đã mở lại kỳ ${p.period}.`, {
                                reason: reopenReason.trim(),
                              });
                            }}
                          >
                            {p.lockedById === currentUserId ? 'Chờ người khác mở lại' : 'Mở lại (Reopen)'}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default AccountingPeriodsPage;
