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

interface FeeTariff {
  id: number;
  name: string;
  category: string;
  unit: string;
  rateBasis: string;
  unitPrice: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: string;
  isActive: boolean;
  createdById: number;
  createdBy?: { fullName: string };
  approvedBy?: { fullName: string } | null;
}

export const FeeTariffsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const currentUserId = getStoredUser()?.id ?? null;
  const canCreate = hasPermission('tariffs.create');
  const canApprove = hasPermission('tariffs.approve');
  const canUpdate = hasPermission('tariffs.update');

  const [tariffs, setTariffs] = useState<FeeTariff[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [name, setName] = useState('');
  const [category, setCategory] = useState('MANAGEMENT');
  const [rateBasis, setRateBasis] = useState('PER_SQM');
  const [unit, setUnit] = useState('m2');
  const [unitPrice, setUnitPrice] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().slice(0, 10));
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = (await axiosClient.get(API_ENDPOINTS.FINANCE.TARIFFS)) as unknown as ApiEnvelope<FeeTariff[]>;
      setTariffs(Array.isArray(res?.data) ? res.data : []);
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải danh sách biểu phí.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate || submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await axiosClient.post(API_ENDPOINTS.FINANCE.TARIFFS, {
        name: name.trim(),
        category,
        rateBasis,
        unit: unit.trim(),
        unitPrice: Number(unitPrice),
        effectiveFrom: new Date(effectiveFrom).toISOString(),
      });
      setNotice('Đã tạo bản nháp biểu phí thành công.');
      setName('');
      setUnitPrice('');
      await load();
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Lỗi tạo biểu phí.');
    } finally {
      setSubmitting(false);
    }
  };

  const act = async (url: string, msg: string) => {
    setError('');
    setNotice('');
    try {
      await axiosClient.post(url);
      setNotice(msg);
      await load();
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Thao tác thất bại.');
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <FeatureHeader
        accent="emerald"
        eyebrow="Tài chính & Kế toán"
        title="Biểu Phí Tòa Nhà"
        description="Quản lý đơn giá phí quản lý, gửi xe, điện, nước theo vòng đời DRAFT → PENDING_APPROVAL → ACTIVE → INACTIVE."
      />

      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}
      {notice && <AlertBanner type="success" message={notice} onClose={() => setNotice('')} />}

      {canCreate && (
        <Card>
          <CardHeader>
            <CardTitle>Tạo bản nháp biểu phí mới</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleCreate(e)} className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Tên biểu phí *</label>
                <input required value={name} onChange={(e) => setName(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Hạng mục</label>
                <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-2 text-sm">
                  <option value="MANAGEMENT">Quản lý</option>
                  <option value="PARKING">Gửi xe</option>
                  <option value="ELECTRIC">Điện</option>
                  <option value="WATER">Nước</option>
                  <option value="OTHER">Khác</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Cơ sở tính</label>
                <select value={rateBasis} onChange={(e) => setRateBasis(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-2 text-sm">
                  <option value="FIXED">Cố định</option>
                  <option value="PER_SQM">Theo m²</option>
                  <option value="PER_VEHICLE">Theo xe</option>
                  <option value="PER_KWH">Theo kWh</option>
                  <option value="PER_CUBIC_METER">Theo m³</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Đơn giá (VND)</label>
                <input required type="number" min="0" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Hiệu lực từ</label>
                <input required type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Đơn vị</label>
                <input required value={unit} onChange={(e) => setUnit(e.target.value)} className="w-full min-h-[40px] border rounded-lg px-3 text-sm" />
              </div>
              <div className="md:col-span-5 flex justify-end">
                <Button type="submit" variant="primary" isLoading={submitting}>
                  Lưu bản nháp biểu phí
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Danh sách biểu phí ({tariffs.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingSpinner text="Đang tải biểu phí..." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                    <th className="py-2.5 px-3">Tên biểu phí</th>
                    <th className="py-2.5 px-3">Hạng mục / Cơ sở</th>
                    <th className="py-2.5 px-3">Đơn giá</th>
                    <th className="py-2.5 px-3">Hiệu lực</th>
                    <th className="py-2.5 px-3">Trạng thái</th>
                    <th className="py-2.5 px-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {tariffs.map((t) => (
                    <tr key={t.id}>
                      <td className="py-2.5 px-3 font-semibold">{t.name}</td>
                      <td className="py-2.5 px-3 text-xs">{t.category} · {t.rateBasis}</td>
                      <td className="py-2.5 px-3 font-semibold">{formatResidentMoney(t.unitPrice)} / {t.unit}</td>
                      <td className="py-2.5 px-3 text-xs">
                        {new Date(t.effectiveFrom).toLocaleDateString('vi-VN')}
                        {t.effectiveTo ? ` → ${new Date(t.effectiveTo).toLocaleDateString('vi-VN')}` : ' → vô thời hạn'}
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge variant={t.status === 'ACTIVE' ? 'success' : t.status === 'PENDING_APPROVAL' ? 'warning' : 'neutral'}>
                          {t.status}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="flex gap-1.5 justify-end">
                          {t.status === 'DRAFT' && (canCreate || canUpdate) && (
                            <Button size="sm" variant="primary" onClick={() => void act(API_ENDPOINTS.FINANCE.TARIFF_SUBMIT(t.id), 'Đã trình duyệt biểu phí.')}>
                              Trình duyệt
                            </Button>
                          )}
                          {t.status === 'PENDING_APPROVAL' && canApprove && (
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={t.createdById === currentUserId}
                              onClick={() => void act(API_ENDPOINTS.FINANCE.TARIFF_APPROVE(t.id), 'Đã duyệt và kích hoạt biểu phí.')}
                            >
                              {t.createdById === currentUserId ? 'Chờ người khác duyệt' : 'Duyệt kích hoạt'}
                            </Button>
                          )}
                          {t.status === 'ACTIVE' && canUpdate && (
                            <Button size="sm" variant="secondary" onClick={() => void act(API_ENDPOINTS.FINANCE.TARIFF_DEACTIVATE(t.id), 'Đã ngừng hiệu lực biểu phí.')}>
                              Ngừng hiệu lực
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

export default FeeTariffsPage;
