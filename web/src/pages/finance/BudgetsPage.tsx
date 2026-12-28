import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { ApiEnvelope, getStoredUser } from '../../utils/auth';
import { useAuth } from '../../contexts/AuthContext';
import { formatResidentMoney } from '../../utils/residentPortal';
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

interface BudgetRow {
  id: number;
  fiscalYear: number;
  period: string;
  category: string;
  allocatedAmount: string;
  approvedAmount: string;
  committedAmount: string;
  actualAmount: string;
  remainingAmount: string;
  utilizationPercent: number;
  status: string;
  createdById: number;
}

export const BudgetsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const currentUserId = getStoredUser()?.id ?? null;
  const canManage = hasPermission('budgets.manage');
  const canApprove = hasPermission('budgets.approve');

  const [budgets, setBudgets] = useState<BudgetRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [fiscalYear, setFiscalYear] = useState(String(new Date().getFullYear()));
  const [period, setPeriod] = useState('ANNUAL');
  const [category, setCategory] = useState('BAO_TRI');
  const [allocatedAmount, setAllocatedAmount] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = (await axiosClient.get(API_ENDPOINTS.FINANCE.BUDGETS)) as unknown as ApiEnvelope<BudgetRow[]>;
      setBudgets(Array.isArray(res?.data) ? res.data : []);
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải danh sách ngân sách.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await axiosClient.post(API_ENDPOINTS.FINANCE.BUDGETS, {
        fiscalYear: Number(fiscalYear),
        period: period.trim(),
        category: category.trim(),
        allocatedAmount: Number(allocatedAmount),
      });
      setNotice('Đã tạo bản nháp ngân sách.');
      setAllocatedAmount('');
      await load();
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Lỗi tạo ngân sách.');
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
      setError((err as { message?: string })?.message || 'Thao tác ngân sách thất bại.');
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <FeatureHeader
        accent="indigo"
        eyebrow="Tài chính & Kế toán"
        title="Ngân Sách Tòa Nhà"
        description="Thiết lập hạn mức chi tiêu theo năm hoặc từng tháng, theo dõi dự chi/thực chi và tỷ lệ sử dụng."
      />

      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}
      {notice && <AlertBanner type="success" message={notice} onClose={() => setNotice('')} />}

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle>Tạo bản nháp ngân sách</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleCreate(e)} className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Năm tài chính</label>
                <input required type="number" min="2020" max="2100" value={fiscalYear} onChange={(e) => setFiscalYear(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Kỳ (ANNUAL hoặc YYYY-MM)</label>
                <input required value={period} onChange={(e) => setPeriod(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Danh mục</label>
                <input required value={category} onChange={(e) => setCategory(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Hạn mức (VND)</label>
                <input required type="number" min="1" value={allocatedAmount} onChange={(e) => setAllocatedAmount(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              <Button type="submit" variant="primary" isLoading={submitting}>
                Lưu bản nháp
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Bảng theo dõi ngân sách ({budgets.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingSpinner text="Đang tải ngân sách..." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                    <th className="py-2.5 px-3">Năm / Kỳ</th>
                    <th className="py-2.5 px-3">Danh mục</th>
                    <th className="py-2.5 px-3">Hạn mức</th>
                    <th className="py-2.5 px-3">Dự chi / Thực chi</th>
                    <th className="py-2.5 px-3">Còn lại (%)</th>
                    <th className="py-2.5 px-3">Trạng thái</th>
                    <th className="py-2.5 px-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {budgets.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2.5 px-3 font-semibold">{b.fiscalYear} · {b.period}</td>
                      <td className="py-2.5 px-3">{b.category}</td>
                      <td className="py-2.5 px-3 font-semibold">{formatResidentMoney(b.status === 'APPROVED' ? b.approvedAmount : b.allocatedAmount)}</td>
                      <td className="py-2.5 px-3 text-xs">
                        <div>Cam kết: {formatResidentMoney(b.committedAmount)}</div>
                        <div className="text-slate-500">Đã chi: {formatResidentMoney(b.actualAmount)}</div>
                      </td>
                      <td className="py-2.5 px-3 text-xs">
                        <div className={Number(b.remainingAmount) < 0 ? 'font-bold text-rose-700' : 'font-semibold text-emerald-700'}>
                          {formatResidentMoney(b.remainingAmount)}
                        </div>
                        <div className="text-slate-500">{b.utilizationPercent}%</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge variant={b.status === 'APPROVED' ? 'success' : b.status === 'PENDING_APPROVAL' ? 'warning' : b.status === 'REJECTED' ? 'danger' : 'neutral'}>
                          {b.status}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="flex gap-1.5 justify-end">
                          {b.status === 'DRAFT' && canManage && (
                            <Button size="sm" variant="primary" onClick={() => void act(API_ENDPOINTS.FINANCE.BUDGET_SUBMIT(b.id), 'Đã trình duyệt ngân sách.')}>
                              Trình duyệt
                            </Button>
                          )}
                          {b.status === 'PENDING_APPROVAL' && canApprove && (
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={b.createdById === currentUserId}
                              onClick={() => void act(API_ENDPOINTS.FINANCE.BUDGET_APPROVE(b.id), 'Đã phê duyệt ngân sách.')}
                            >
                              {b.createdById === currentUserId ? 'Chờ duyệt' : 'Duyệt'}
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
    </div>
  );
};

export default BudgetsPage;
