import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope } from '../../utils/auth';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  FeatureHeader,
  LoadingSpinner,
  Modal,
} from '../../components/common';

export const MaintenancePage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('maintenance.manage');
  const canAssign = hasPermission('maintenance.assign');
  const canExecute = hasPermission('maintenance.execute');

  const [tab, setTab] = useState<'PLANS' | 'RUNS' | 'WORK_ORDERS'>('PLANS');
  const [plans, setPlans] = useState<any[]>([]);
  const [runs, setRuns] = useState<any[]>([]);
  const [workOrders, setWorkOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    assetId: '',
    name: '',
    frequency: 'MONTHLY',
    intervalValue: '1',
    startDate: new Date().toISOString().slice(0, 10),
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [pRes, rRes, wRes] = await Promise.all([
        axiosClient.get(`${API_ENDPOINTS.MAINTENANCE.PLANS}?limit=50`) as Promise<ApiEnvelope<any[]>>,
        axiosClient.get(`${API_ENDPOINTS.MAINTENANCE.RUNS}?limit=50`) as Promise<ApiEnvelope<any[]>>,
        axiosClient.get(`${API_ENDPOINTS.MAINTENANCE.WORK_ORDERS}?limit=50`) as Promise<ApiEnvelope<any[]>>,
      ]);
      setPlans(Array.isArray(pRes?.data) ? pRes.data : []);
      setRuns(Array.isArray(rRes?.data) ? rRes.data : []);
      setWorkOrders(Array.isArray(wRes?.data) ? wRes.data : []);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải dữ liệu bảo trì định kỳ.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      await axiosClient.post(API_ENDPOINTS.MAINTENANCE.PLANS, {
        assetId: Number(form.assetId),
        name: form.name.trim(),
        frequency: form.frequency,
        intervalValue: Number(form.intervalValue),
        startDate: new Date(form.startDate).toISOString(),
      });
      setCreateOpen(false);
      setNotice({ type: 'success', text: 'Đã tạo kế hoạch bảo trì định kỳ.' });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể tạo kế hoạch.' });
    } finally {
      setSubmitting(false);
    }
  };

  const act = async (url: string, msg: string, body?: any) => {
    setNotice(null);
    try {
      const res = (await axiosClient.post(url, body)) as unknown as ApiEnvelope<any>;
      setNotice({ type: 'success', text: res?.message || msg });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Thao tác thất bại.' });
    }
  };

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="emerald"
        eyebrow="Tài sản & Thiết bị"
        title="Bảo Trì Định Kỳ & WorkOrder"
        description="Lập lịch định kỳ theo múi giờ tòa nhà (Asia/Ho_Chi_Minh), sinh Run và WorkOrder nguyên tử chống trùng lặp."
      />

      {notice && <AlertBanner type={notice.type} message={notice.text} onClose={() => setNotice(null)} />}
      {error && <AlertBanner type="error" message={error} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          {(['PLANS', 'RUNS', 'WORK_ORDERS'] as const).map((t) => (
            <Button key={t} size="sm" variant={tab === t ? 'primary' : 'secondary'} onClick={() => setTab(t)}>
              {t === 'PLANS' ? `Kế hoạch (${plans.length})` : t === 'RUNS' ? `Đợt bảo trì (${runs.length})` : `WorkOrders (${workOrders.length})`}
            </Button>
          ))}
        </div>
        <div className="flex gap-2">
          {canAssign && (
            <Button size="sm" variant="secondary" onClick={() => void act(API_ENDPOINTS.MAINTENANCE.RUN_GENERATE, 'Đã chạy sinh đợt bảo trì đến hạn.')}>
              Sinh đợt đến hạn
            </Button>
          )}
          {canManage && <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>+ Tạo kế hoạch</Button>}
        </div>
      </div>

      {loading ? (
        <LoadingSpinner text="Đang tải dữ liệu bảo trì..." />
      ) : tab === 'PLANS' ? (
        plans.length === 0 ? (
          <EmptyState title="Chưa có kế hoạch bảo trì" description="Tạo kế hoạch để hệ thống lập lịch tự động cho tài sản." />
        ) : (
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="bg-slate-50 border-b text-xs font-bold uppercase text-slate-600">
                    <th className="px-4 py-3">Kế hoạch</th>
                    <th className="px-4 py-3">Tài sản</th>
                    <th className="px-4 py-3">Tần suất</th>
                    <th className="px-4 py-3">Kỳ kế tiếp</th>
                    <th className="px-4 py-3">Trạng thái</th>
                    <th className="px-4 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {plans.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-3 font-semibold">{p.name}</td>
                      <td className="px-4 py-3 text-xs">{p.asset?.assetCode} · {p.asset?.name}</td>
                      <td className="px-4 py-3 text-xs">{p.frequency} (x{p.intervalValue})</td>
                      <td className="px-4 py-3 text-xs font-mono">{String(p.nextRunAt).slice(0, 10)}</td>
                      <td className="px-4 py-3"><Badge variant={p.status === 'ACTIVE' ? 'success' : p.status === 'PAUSED' ? 'warning' : 'neutral'}>{p.status}</Badge></td>
                      <td className="px-4 py-3 text-right space-x-2">
                        {canManage && p.status === 'ACTIVE' && <Button size="sm" variant="secondary" onClick={() => void act(API_ENDPOINTS.MAINTENANCE.PLAN_PAUSE(p.id), 'Đã tạm dừng.')}>Tạm dừng</Button>}
                        {canManage && p.status === 'PAUSED' && <Button size="sm" variant="primary" onClick={() => void act(API_ENDPOINTS.MAINTENANCE.PLAN_RESUME(p.id), 'Đã kích hoạt lại.')}>Tiếp tục</Button>}
                        {canManage && p.status !== 'ARCHIVED' && <Button size="sm" variant="danger" onClick={() => void act(API_ENDPOINTS.MAINTENANCE.PLAN_ARCHIVE(p.id), 'Đã lưu trữ.')}>Lưu trữ</Button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )
      ) : tab === 'RUNS' ? (
        runs.length === 0 ? (
          <EmptyState title="Chưa có đợt bảo trì nào" description="Nhấn 'Sinh đợt đến hạn' để tạo đợt bảo trì và WorkOrder." />
        ) : (
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="bg-slate-50 border-b text-xs font-bold uppercase text-slate-600">
                    <th className="px-4 py-3">Đợt / Kế hoạch</th>
                    <th className="px-4 py-3">Tài sản</th>
                    <th className="px-4 py-3">Ngày dự kiến</th>
                    <th className="px-4 py-3">WorkOrder</th>
                    <th className="px-4 py-3">Trạng thái</th>
                    <th className="px-4 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {runs.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-3 font-semibold">{r.plan?.name}</td>
                      <td className="px-4 py-3 text-xs">{r.asset?.assetCode}</td>
                      <td className="px-4 py-3 text-xs font-mono">{String(r.scheduledFor).slice(0, 10)}</td>
                      <td className="px-4 py-3 font-mono text-xs">{r.workOrder?.workOrderNumber || '-'}</td>
                      <td className="px-4 py-3"><Badge variant={r.status === 'COMPLETED' ? 'success' : r.status === 'FAILED' || r.status === 'CANCELLED' ? 'danger' : 'warning'}>{r.status}</Badge></td>
                      <td className="px-4 py-3 text-right space-x-2">
                        {canExecute && r.status === 'PENDING' && <Button size="sm" variant="secondary" onClick={() => void act(API_ENDPOINTS.MAINTENANCE.RUN_START(r.id), 'Đã bắt đầu.')}>Bắt đầu</Button>}
                        {canExecute && (r.status === 'PENDING' || r.status === 'IN_PROGRESS') && (
                          <Button size="sm" variant="primary" onClick={() => void act(API_ENDPOINTS.MAINTENANCE.RUN_COMPLETE(r.id), 'Đã hoàn tất.', { result: 'Hoàn thành đạt yêu cầu' })}>Hoàn tất</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="bg-slate-50 border-b text-xs font-bold uppercase text-slate-600">
                  <th className="px-4 py-3">Mã WO</th>
                  <th className="px-4 py-3">Nội dung</th>
                  <th className="px-4 py-3">Tài sản</th>
                  <th className="px-4 py-3">Phụ trách</th>
                  <th className="px-4 py-3">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {workOrders.map((w) => (
                  <tr key={w.id}>
                    <td className="px-4 py-3 font-mono text-xs font-bold">{w.workOrderNumber}</td>
                    <td className="px-4 py-3 text-xs font-semibold">{w.title}</td>
                    <td className="px-4 py-3 text-xs">{w.asset?.assetCode}</td>
                    <td className="px-4 py-3 text-xs">{w.assignedTechnician?.fullName || 'Chưa phân công'}</td>
                    <td className="px-4 py-3"><Badge variant={w.status === 'COMPLETED' ? 'success' : w.status === 'CANCELLED' ? 'danger' : 'warning'}>{w.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal isOpen={createOpen} onClose={() => !submitting && setCreateOpen(false)} title="Tạo Kế Hoạch Bảo Trì Định Kỳ">
        <form onSubmit={handleCreatePlan} className="space-y-3">
          <input required type="number" min="1" placeholder="ID Tài sản *" value={form.assetId} onChange={(e) => setForm({ ...form, assetId: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <input required placeholder="Tên kế hoạch *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <div className="grid grid-cols-2 gap-3">
            <select value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })} className="h-10 px-3 border rounded-lg text-sm bg-white">
              <option value="DAILY">Hàng ngày</option>
              <option value="WEEKLY">Hàng tuần</option>
              <option value="MONTHLY">Hàng tháng</option>
              <option value="QUARTERLY">Hàng quý</option>
              <option value="YEARLY">Hàng năm</option>
            </select>
            <input required type="number" min="1" max="365" value={form.intervalValue} onChange={(e) => setForm({ ...form, intervalValue: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
          </div>
          <input required type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Tạo kế hoạch</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
