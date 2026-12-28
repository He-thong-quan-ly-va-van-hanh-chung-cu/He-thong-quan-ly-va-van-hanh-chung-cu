import React from 'react';
import { StatCard } from '../../components/common';

export interface BillingSystemStatsSnapshot {
  totalInvoices: number | null;
  unpaidCount: number | null;
  partiallyPaidCount: number | null;
  incompleteCount: number | null;
  paidCount: number | null;
}

interface BillingOverviewStatsProps {
  systemStats: BillingSystemStatsSnapshot;
  systemStatsLoading: boolean;
  pageFinancialSummary: {
    paidFormatted: string;
    remainingFormatted: string;
  };
}

export const BillingOverviewStats: React.FC<BillingOverviewStatsProps> = ({
  systemStats,
  systemStatsLoading,
  pageFinancialSummary,
}) => {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
      <StatCard
        title="Tổng hóa đơn hệ thống"
        value={systemStats.totalInvoices !== null ? systemStats.totalInvoices : (systemStatsLoading ? '...' : '0')}
        colorScheme="slate"
      />
      <StatCard
        title="Chưa thanh toán"
        value={systemStats.unpaidCount !== null ? systemStats.unpaidCount : (systemStatsLoading ? '...' : '0')}
        colorScheme="amber"
      />
      <StatCard
        title="Đã hoàn thành thanh toán"
        value={systemStats.paidCount !== null ? systemStats.paidCount : (systemStatsLoading ? '...' : '0')}
        colorScheme="emerald"
      />
      <StatCard
        title="Đã thu (Trang hiện tại)"
        value={pageFinancialSummary.paidFormatted}
        colorScheme="emerald"
      />
      <StatCard
        title="Công nợ (Trang hiện tại)"
        value={pageFinancialSummary.remainingFormatted}
        colorScheme="rose"
      />
    </div>
  );
};
