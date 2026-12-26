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
  CardHeader,
  CardTitle,
  EmptyState,
  FeatureHeader,
  LoadingSpinner,
  Modal,
} from '../../components/common';
import { ROOM_TYPE_LABELS } from '../residents/types';

export const ResidentApartmentPage: React.FC = () => {
  const { user: currentUser } = useAuth();
  const [roomDetail, setRoomDetail] = useState<any>(null);
  const [members, setMembers] = useState<any[]>([]);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [hmModal, setHmModal] = useState(false);
  const [hmForm, setHmForm] = useState({ fullName: '', relationship: 'RELATIVE', memberType: 'PERMANENT', phone: '' });
  const [vehModal, setVehModal] = useState(false);
  const [vehForm, setVehForm] = useState({ licensePlate: '', vehicleType: 'MOTORBIKE', brand: '', color: '' });
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    if (!currentUser?.roomId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [roomRes, hmRes, vehRes] = await Promise.all([
        axiosClient.get(API_ENDPOINTS.ROOMS.DETAIL(currentUser.roomId)) as Promise<ApiEnvelope<any>>,
        axiosClient.get(API_ENDPOINTS.HOUSEHOLDS.LIST) as Promise<ApiEnvelope<any[]>>,
        axiosClient.get(API_ENDPOINTS.VEHICLES.LIST) as Promise<ApiEnvelope<any[]>>,
      ]);
      setRoomDetail(roomRes?.data || null);
      setMembers(Array.isArray(hmRes?.data) ? hmRes.data : []);
      setVehicles(Array.isArray(vehRes?.data) ? vehRes.data : []);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải thông tin căn hộ của bạn.');
    } finally {
      setLoading(false);
    }
  }, [currentUser?.roomId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const submitMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      await axiosClient.post(API_ENDPOINTS.HOUSEHOLDS.CREATE, {
        fullName: hmForm.fullName.trim(),
        relationship: hmForm.relationship,
        memberType: hmForm.memberType,
        phone: hmForm.phone.trim() || undefined,
      });
      setHmModal(false);
      setHmForm({ fullName: '', relationship: 'RELATIVE', memberType: 'PERMANENT', phone: '' });
      setNotice({ type: 'success', text: 'Đã gửi đăng ký thành viên hộ gia đình (chờ BQL duyệt).' });
      await loadAll();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể gửi đăng ký thành viên.' });
    } finally {
      setSubmitting(false);
    }
  };

  const submitVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      await axiosClient.post(API_ENDPOINTS.VEHICLES.CREATE, {
        licensePlate: vehForm.licensePlate.trim(),
        vehicleType: vehForm.vehicleType,
        brand: vehForm.brand.trim() || undefined,
        color: vehForm.color.trim() || undefined,
      });
      setVehModal(false);
      setVehForm({ licensePlate: '', vehicleType: 'MOTORBIKE', brand: '', color: '' });
      setNotice({ type: 'success', text: 'Đã gửi đăng ký phương tiện (chờ BQL duyệt).' });
      await loadAll();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể gửi đăng ký phương tiện.' });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <LoadingSpinner text="Đang tải thông tin căn hộ của bạn..." />;

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="blue"
        eyebrow="Cổng cư dân"
        title="Căn Hộ Của Tôi"
        description="Xem thông tin căn hộ, quản lý đăng ký thành viên hộ gia đình và phương tiện gửi xe."
      />

      {notice && <AlertBanner type={notice.type} message={notice.text} onClose={() => setNotice(null)} />}
      {error && <AlertBanner type="error" message={error} />}

      {!currentUser?.roomId ? (
        <EmptyState title="Chưa được gán căn hộ" description="Vui lòng liên hệ Ban quản lý để hoàn tất gán căn hộ." />
      ) : (
        <>
          <Card>
            <CardHeader><CardTitle>Thông tin căn hộ</CardTitle></CardHeader>
            <div className="p-5 grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <div><div className="text-xs text-slate-500">Số căn hộ</div><div className="font-black text-lg">{roomDetail?.roomNumber || '-'}</div></div>
              <div><div className="text-xs text-slate-500">Tầng</div><div className="font-bold text-base">Tầng {roomDetail?.floor ?? '-'}</div></div>
              <div><div className="text-xs text-slate-500">Diện tích</div><div className="font-bold text-base">{roomDetail?.area ?? '-'} m²</div></div>
              <div><div className="text-xs text-slate-500">Loại căn hộ</div><div className="font-bold text-base">{roomDetail?.type ? ROOM_TYPE_LABELS[roomDetail.type as keyof typeof ROOM_TYPE_LABELS] || roomDetail.type : '-'}</div></div>
            </div>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Thành viên hộ gia đình ({members.length})</CardTitle>
              <Button size="sm" variant="primary" onClick={() => setHmModal(true)}>+ Đăng ký thành viên</Button>
            </CardHeader>
            <div className="p-4">
              {members.length === 0 ? (
                <EmptyState title="Chưa có thành viên đăng ký" description="Bạn có thể gửi yêu cầu thêm thành viên hộ gia đình." />
              ) : (
                <div className="space-y-2">
                  {members.map((m) => (
                    <div key={m.id} className="flex items-center justify-between p-3 rounded-lg border border-slate-100 bg-slate-50/60 text-sm">
                      <div>
                        <div className="font-semibold">{m.fullName}</div>
                        <div className="text-xs text-slate-500">{m.relationship} · {m.memberType}</div>
                      </div>
                      <Badge variant={m.status === 'APPROVED' ? 'success' : m.status === 'PENDING_APPROVAL' ? 'warning' : 'neutral'}>{m.status}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Phương tiện của căn hộ ({vehicles.length})</CardTitle>
              <Button size="sm" variant="primary" onClick={() => setVehModal(true)}>+ Đăng ký phương tiện</Button>
            </CardHeader>
            <div className="p-4">
              {vehicles.length === 0 ? (
                <EmptyState title="Chưa có phương tiện" description="Gửi đăng ký xe máy, ô tô hoặc xe điện để được duyệt gửi xe." />
              ) : (
                <div className="space-y-2">
                  {vehicles.map((v) => (
                    <div key={v.id} className="flex items-center justify-between p-3 rounded-lg border border-slate-100 bg-slate-50/60 text-sm">
                      <div>
                        <div className="font-mono font-bold">{v.licensePlate}</div>
                        <div className="text-xs text-slate-500">{v.vehicleType} {v.brand ? `· ${v.brand}` : ''} {v.color ? `· ${v.color}` : ''}</div>
                      </div>
                      <Badge variant={v.status === 'APPROVED' ? 'success' : v.status === 'PENDING_APPROVAL' ? 'warning' : 'neutral'}>{v.status}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>
        </>
      )}

      <Modal isOpen={hmModal} onClose={() => setHmModal(false)} title="Đăng Ký Thành Viên Hộ Gia Đình">
        <form onSubmit={submitMember} className="space-y-3">
          <input required placeholder="Họ và tên *" value={hmForm.fullName} onChange={(e) => setHmForm({ ...hmForm, fullName: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <div className="grid grid-cols-2 gap-2">
            <select value={hmForm.relationship} onChange={(e) => setHmForm({ ...hmForm, relationship: e.target.value })} className="h-10 px-3 border rounded-lg text-sm bg-white">
              <option value="SPOUSE">Vợ/Chồng</option>
              <option value="CHILD">Con</option>
              <option value="RELATIVE">Người thân</option>
              <option value="TENANT">Người thuê</option>
              <option value="CO_RESIDENT">Ở ghép</option>
            </select>
            <select value={hmForm.memberType} onChange={(e) => setHmForm({ ...hmForm, memberType: e.target.value })} className="h-10 px-3 border rounded-lg text-sm bg-white">
              <option value="PERMANENT">Thường trú</option>
              <option value="TEMPORARY">Tạm trú</option>
              <option value="TENANT">Thuê</option>
            </select>
          </div>
          <input placeholder="Số điện thoại (tùy chọn)" value={hmForm.phone} onChange={(e) => setHmForm({ ...hmForm, phone: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setHmModal(false)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Gửi đăng ký</Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={vehModal} onClose={() => setVehModal(false)} title="Đăng Ký Phương Tiện">
        <form onSubmit={submitVehicle} className="space-y-3">
          <input required placeholder="Biển số xe (VD: 30A-123.45) *" value={vehForm.licensePlate} onChange={(e) => setVehForm({ ...vehForm, licensePlate: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <select value={vehForm.vehicleType} onChange={(e) => setVehForm({ ...vehForm, vehicleType: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm bg-white">
            <option value="MOTORBIKE">Xe máy</option>
            <option value="CAR">Ô tô</option>
            <option value="ELECTRIC_VEHICLE">Xe điện</option>
            <option value="OTHER">Khác</option>
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input placeholder="Hãng xe" value={vehForm.brand} onChange={(e) => setVehForm({ ...vehForm, brand: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            <input placeholder="Màu sắc" value={vehForm.color} onChange={(e) => setVehForm({ ...vehForm, color: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setVehModal(false)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Gửi đăng ký</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
