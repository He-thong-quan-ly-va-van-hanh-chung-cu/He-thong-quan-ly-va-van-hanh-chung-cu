import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import type { ApiEnvelope } from '../../utils/auth';
import { formatResidentMoney } from '../../utils/residentPortal';
import {
  AlertBanner,
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FeatureHeader,
  LoadingSpinner,
  StatCard,
} from '../../components/common';

interface DebtReport {
  canViewContact: boolean;
  totalOutstanding: string;
  buckets: {
    current: string;
    d0_30: string;
    d31_60: string;
    d61_90: string;
    over90: string;
  };
  items: Array<{
    invoiceId: number;
    roomNumber: string;
    month: string;
    invoiceKind: string;
    remainingAmount: string;
    dueDate: string | null;
    daysOverdue: number;
    bucket: string;
    resident: { fullName: string; phone?: string | null; email?: string | null } | null;
  }>;
}

export const DebtAgingPage: React.FC = () => {
  const [data, setData] = useState<DebtReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = (await axiosClient.get(API_ENDPOINTS.FINANCE.DEBT)) as unknown as ApiEnvelope<DebtReport>;
      setData(res?.data ?? null);
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải báo cáo tuổi nợ.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <FeatureHeader
        accent="rose"
        eyebrow="Tài chính & Kế toán"
        title="Báo Cáo Công Nợ & Tuổi Nợ"
        description="Phân nhóm nợ chưa thu theo mốc hạn thanh toán (chưa quá hạn, 0–30, 31–60, 61–90, >90 ngày)."
      />

      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}

      {loading ? (
        <LoadingSpinner text="Đang tải báo cáo tuổi nợ..." />
      ) : data ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <StatCard title="Chưa quá hạn" value={formatResidentMoney(data.buckets.current)} colorScheme="emerald" />
            <StatCard title="Quá hạn 0–30 ngày" value={formatResidentMoney(data.buckets.d0_30)} colorScheme="amber" />
            <StatCard title="Quá hạn 31–60 ngày" value={formatResidentMoney(data.buckets.d31_60)} colorScheme="orange" />
            <StatCard title="Quá hạn 61–90 ngày" value={formatResidentMoney(data.buckets.d61_90)} colorScheme="rose" />
            <StatCard title="Trên 90 ngày" value={formatResidentMoney(data.buckets.over90)} colorScheme="rose" />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Chi tiết công nợ ({data.items.length} hóa đơn)</CardTitle>
            </CardHeader>
            <CardContent>
              {!data.canViewContact && (
                <div className="mb-3 text-xs text-slate-500">
                  Thông tin liên hệ (SĐT/Email) đã được ẩn do tài khoản thiếu quyền <code>residents.view_contact</code>.
                </div>
              )}
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                      <th className="py-2.5 px-3">HĐ</th>
                      <th className="py-2.5 px-3">Căn hộ</th>
                      <th className="py-2.5 px-3">Cư dân</th>
                      <th className="py-2.5 px-3">Kỳ / Loại</th>
                      <th className="py-2.5 px-3">Còn nợ</th>
                      <th className="py-2.5 px-3">Quá hạn</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {data.items.map((item) => (
                      <tr key={item.invoiceId}>
                        <td className="py-2.5 px-3 font-semibold">#{item.invoiceId}</td>
                        <td className="py-2.5 px-3">Phòng {item.roomNumber}</td>
                        <td className="py-2.5 px-3 text-xs">
                          <div>{item.resident?.fullName || '—'}</div>
                          {data.canViewContact && item.resident?.phone && (
                            <div className="text-slate-500">{item.resident.phone}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-xs">{item.month} · {item.invoiceKind}</td>
                        <td className="py-2.5 px-3 font-bold text-rose-700">{formatResidentMoney(item.remainingAmount)}</td>
                        <td className="py-2.5 px-3">
                          <Badge variant={item.daysOverdue > 60 ? 'danger' : item.daysOverdue > 0 ? 'warning' : 'success'}>
                            {item.daysOverdue > 0 ? `${item.daysOverdue} ngày` : 'Trong hạn'}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
};

export default DebtAgingPage;
