import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import type { ApiEnvelope } from '../../utils/auth';
import { formatResidentMoney } from '../../utils/residentPortal';
import {
  AlertBanner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FeatureHeader,
  LoadingSpinner,
  StatCard,
} from '../../components/common';

interface FinanceSummary {
  period: string | null;
  issuedInvoiceCount: number;
  unpaidInvoiceCount: number;
  draftInvoiceCount: number;
  pendingApprovalInvoiceCount: number;
  totalReceivable: string;
  totalCollected: string;
  totalOutstanding: string;
  totalPaidExpense: string;
  totalCommittedExpense: string;
  netCashflow: string;
  pendingQueues: {
    invoices: number;
    expenses: number;
    adjustments: number;
    reversals: number;
    utilityReadings: number;
  };
}

export const FinanceOverviewPage: React.FC = () => {
  const [period, setPeriod] = useState('');
  const [data, setData] = useState<FinanceSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const url = period
        ? `${API_ENDPOINTS.FINANCE.SUMMARY}?period=${encodeURIComponent(period)}`
        : API_ENDPOINTS.FINANCE.SUMMARY;
      const res = (await axiosClient.get(url)) as unknown as ApiEnvelope<FinanceSummary>;
      setData(res?.data ?? null);
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải báo cáo tài chính.');
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <FeatureHeader
        accent="emerald"
        eyebrow="Kế toán & Tài chính"
        title="Tổng Quan Tài Chính Tòa Nhà"
        description="Theo dõi dòng tiền thực thu, thực chi, công nợ phải thu và các hàng đợi chờ phê duyệt Maker-Checker."
        actions={
          <div className="flex items-center gap-2">
            <input
              type="month"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className="min-h-[38px] border border-slate-300 rounded-lg px-3 text-sm bg-white"
            />
            {period && (
              <Button size="sm" variant="secondary" onClick={() => setPeriod('')}>
                Toàn bộ
              </Button>
            )}
          </div>
        }
      />

      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}

      {loading ? (
        <LoadingSpinner text="Đang tổng hợp số liệu tài chính..." />
      ) : data ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              title="Tổng phải thu (ISSUED)"
              value={formatResidentMoney(data.totalReceivable)}
              subtitle={`${data.issuedInvoiceCount} hóa đơn`}
              colorScheme="blue"
            />
            <StatCard
              title="Đã thu thực tế"
              value={formatResidentMoney(data.totalCollected)}
              subtitle="Đối soát thủ công / VietQR"
              colorScheme="emerald"
            />
            <StatCard
              title="Công nợ còn thiếu"
              value={formatResidentMoney(data.totalOutstanding)}
              subtitle={`${data.unpaidInvoiceCount} hóa đơn chưa thu đủ`}
              colorScheme="rose"
            />
            <StatCard
              title="Dòng tiền ròng (Thu - Chi)"
              value={formatResidentMoney(data.netCashflow)}
              subtitle={`Đã chi: ${formatResidentMoney(data.totalPaidExpense)}`}
              colorScheme="indigo"
            />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Hàng đợi chờ phê duyệt (Maker-Checker)</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 md:grid-cols-5 gap-3 text-sm">
              <Link to="/finance/invoices" className="p-3 rounded-lg border border-slate-200 hover:bg-slate-50">
                <div className="text-xs text-slate-500">Hóa đơn chờ duyệt</div>
                <div className="text-2xl font-bold text-amber-600">{data.pendingQueues.invoices}</div>
              </Link>
              <Link to="/finance/expenses" className="p-3 rounded-lg border border-slate-200 hover:bg-slate-50">
                <div className="text-xs text-slate-500">Phiếu chi chờ duyệt</div>
                <div className="text-2xl font-bold text-amber-600">{data.pendingQueues.expenses}</div>
              </Link>
              <Link to="/finance/invoices" className="p-3 rounded-lg border border-slate-200 hover:bg-slate-50">
                <div className="text-xs text-slate-500">Điều chỉnh HĐ</div>
                <div className="text-2xl font-bold text-amber-600">{data.pendingQueues.adjustments}</div>
              </Link>
              <Link to="/finance/invoices" className="p-3 rounded-lg border border-slate-200 hover:bg-slate-50">
                <div className="text-xs text-slate-500">Đảo giao dịch</div>
                <div className="text-2xl font-bold text-rose-600">{data.pendingQueues.reversals}</div>
              </Link>
              <Link to="/meters" className="p-3 rounded-lg border border-slate-200 hover:bg-slate-50">
                <div className="text-xs text-slate-500">Chỉ số điện/nước</div>
                <div className="text-2xl font-bold text-sky-600">{data.pendingQueues.utilityReadings}</div>
              </Link>
            </CardContent>
          </Card>

          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 text-sm">
            {[
              { label: 'Biểu phí', to: '/finance/tariffs' },
              { label: 'Hóa đơn', to: '/finance/invoices' },
              { label: 'Công nợ', to: '/finance/debt' },
              { label: 'Phiếu chi', to: '/finance/expenses' },
              { label: 'Ngân sách', to: '/finance/budgets' },
              { label: 'Kỳ kế toán', to: '/finance/periods' },
            ].map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="p-3 text-center font-semibold rounded-lg border border-emerald-200 bg-emerald-50/50 text-emerald-800 hover:bg-emerald-100"
              >
                {item.label}
              </Link>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
};

export default FinanceOverviewPage;
