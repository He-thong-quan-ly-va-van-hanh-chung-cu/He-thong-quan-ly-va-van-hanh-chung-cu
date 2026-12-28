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
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
      <StatCard
        title="Tổng hóa đơn"
        value={systemStats.totalInvoices !== null ? systemStats.totalInvoices : (systemStatsLoading ? '...' : '0')}
        colorScheme="slate"
      />
      <StatCard
        title="Chưa thanh toán"
        value={systemStats.unpaidCount !== null ? systemStats.unpaidCount : (systemStatsLoading ? '...' : '0')}
        colorScheme="amber"
      />
      <StatCard
        title="Đã thanh toán"
        value={systemStats.paidCount !== null ? systemStats.paidCount : (systemStatsLoading ? '...' : '0')}
        colorScheme="emerald"
      />
      <StatCard
        title="Đã thu (trang này)"
        value={pageFinancialSummary.paidFormatted}
        colorScheme="teal"
      />
      <StatCard
        title="Công nợ (trang này)"
        value={pageFinancialSummary.remainingFormatted}
        colorScheme="rose"
      />
    </div>
  );
};
