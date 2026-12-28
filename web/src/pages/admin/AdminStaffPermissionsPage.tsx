import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { getDepartmentDisplayName, type ApiEnvelope } from '../../utils/auth';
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

interface PermissionItem {
  id: number;
  key: string;
  module: string;
  description: string;
  isSensitive: boolean;
}

interface OverrideItem {
  id: number;
  permissionKey: string;
  effect: 'GRANT' | 'REVOKE';
  reason: string;
  expiresAt: string | null;
  isExpired: boolean;
}

interface StaffOption {
  id: number;
  username: string;
  fullName: string;
  role: string;
  department?: string | null;
}

interface UserPermissionsPayload {
  user: StaffOption;
  basePermissions: string[];
  overrides: OverrideItem[];
  effectivePermissions: string[];
}

export const AdminStaffPermissionsPage: React.FC = () => {
  const { activeUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const [users, setUsers] = useState<StaffOption[]>([]);
  const [catalog, setCatalog] = useState<PermissionItem[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string>(searchParams.get('userId') || '');
  const [detail, setDetail] = useState<UserPermissionsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [ovKey, setOvKey] = useState('');
  const [ovEffect, setOvEffect] = useState<'GRANT' | 'REVOKE'>('GRANT');
  const [ovReason, setOvReason] = useState('');
  const [ovExpires, setOvExpires] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [usersRes, catRes] = await Promise.all([
        axiosClient.get(API_ENDPOINTS.AUTH.ADMIN_USERS, {
          params: { page: 1, limit: 100 },
        }) as unknown as Promise<ApiEnvelope<StaffOption[]>>,
        axiosClient.get(API_ENDPOINTS.RBAC.CATALOG) as unknown as Promise<
          ApiEnvelope<{ permissions: PermissionItem[] }>
        >,
      ]);
      const userList = Array.isArray(usersRes?.data) ? usersRes.data : [];
      setUsers(userList);
      setCatalog(Array.isArray(catRes?.data?.permissions) ? catRes.data.permissions : []);
      if (userList.length > 0) {
        const firstOther = userList.find((u) => u.id !== activeUser?.id) || userList[0];
        setSelectedUserId((prev) => prev || String(firstOther.id));
      }
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải danh mục phân quyền.');
    } finally {
      setLoading(false);
    }
  }, [activeUser?.id]);

  const loadDetail = useCallback(async (uid: string) => {
    if (!uid) {
      setDetail(null);
      return;
    }
    setDetailLoading(true);
    setError('');
    try {
      const res = (await axiosClient.get(
        API_ENDPOINTS.RBAC.USER_PERMISSIONS(uid)
      )) as unknown as ApiEnvelope<UserPermissionsPayload>;
      setDetail(res?.data || null);
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tải quyền hiệu lực.');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    if (selectedUserId) {
      setSearchParams({ userId: selectedUserId }, { replace: true });
      void loadDetail(selectedUserId);
    }
  }, [loadDetail, selectedUserId, setSearchParams]);

  const isSelf = Number(selectedUserId) === activeUser?.id;

  const handleAddOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUserId || isSelf || submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await axiosClient.post(API_ENDPOINTS.RBAC.USER_OVERRIDES(selectedUserId), {
        permissionKey: ovKey,
        effect: ovEffect,
        reason: ovReason.trim(),
        ...(ovExpires ? { expiresAt: new Date(ovExpires).toISOString() } : {}),
      });
      setNotice('Đã cập nhật ghi đè quyền cá nhân và ghi nhận vào Audit Log.');
      setOvReason('');
      setOvExpires('');
      await loadDetail(selectedUserId);
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể lưu ghi đè quyền.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteOverride = async (overrideId: number) => {
    if (!selectedUserId || isSelf) return;
    setError('');
    setNotice('');
    try {
      await axiosClient.delete(API_ENDPOINTS.RBAC.DELETE_OVERRIDE(selectedUserId, overrideId));
      setNotice('Đã gỡ bỏ ghi đè quyền cá nhân.');
      await loadDetail(selectedUserId);
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể gỡ bỏ ghi đè quyền.');
    }
  };

  if (loading) return <LoadingSpinner text="Đang tải danh mục phân quyền..." />;

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="rose"
        eyebrow="RBAC Chi tiết"
        title="Phân quyền & Ghi đè quyền cá nhân"
        description="Quy tắc: Quyền mặc định (Role/Phòng ban) + GRANT − REVOKE. REVOKE luôn thắng GRANT và mọi thay đổi đều ghi vào Audit Log."
      />

      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}
      {notice && <AlertBanner type="success" message={notice} onClose={() => setNotice('')} />}

      <Card>
        <CardContent>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Chọn tài khoản nhân sự</label>
          <select
            value={selectedUserId}
            onChange={(e) => setSelectedUserId(e.target.value)}
            className="w-full max-w-lg min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm"
          >
            {users.map((u) => (
              <option key={u.id} value={String(u.id)}>
                {u.fullName} (@{u.username}) — {u.role}
                {u.department ? ` / ${getDepartmentDisplayName(u.department)}` : ''}
              </option>
            ))}
          </select>
          {isSelf && (
            <p className="mt-2 text-xs text-amber-700 font-medium">
              Bạn không thể tự cấp hoặc tự gỡ ghi đè quyền cho chính tài khoản của mình.
            </p>
          )}
        </CardContent>
      </Card>

      {detailLoading ? (
        <LoadingSpinner text="Đang tải quyền hiệu lực..." />
      ) : (
        detail && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="border-t-4 border-t-rose-500">
              <CardHeader>
                <CardTitle>Thêm ghi đè quyền (GRANT / REVOKE)</CardTitle>
              </CardHeader>
              <CardContent>
                <form onSubmit={(e) => void handleAddOverride(e)} className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Mã quyền *</label>
                    <select
                      required
                      disabled={isSelf}
                      value={ovKey}
                      onChange={(e) => setOvKey(e.target.value)}
                      className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
                    >
                      <option value="">— Chọn mã quyền —</option>
                      {catalog
                        .filter((p) => p.key !== 'users.manage_permissions')
                        .map((p) => (
                        <option key={p.key} value={p.key}>
                          {p.key} — {p.description} {p.isSensitive ? '(Nhạy cảm)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">Hiệu ứng *</label>
                      <select
                        disabled={isSelf}
                        value={ovEffect}
                        onChange={(e) => setOvEffect(e.target.value as 'GRANT' | 'REVOKE')}
                        className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
                      >
                        <option value="GRANT">GRANT (Cấp thêm)</option>
                        <option value="REVOKE">REVOKE (Thu hồi)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">Hết hạn (tùy chọn)</label>
                      <input
                        type="datetime-local"
                        disabled={isSelf}
                        value={ovExpires}
                        onChange={(e) => setOvExpires(e.target.value)}
                        className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Lý do (bắt buộc 5–500 ký tự) *</label>
                    <input
                      required
                      disabled={isSelf}
                      minLength={5}
                      maxLength={500}
                      value={ovReason}
                      onChange={(e) => setOvReason(e.target.value)}
                      placeholder="vd: Hỗ trợ phòng Kế toán trong kỳ chốt sổ tháng 12"
                      className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm disabled:bg-slate-100"
                    />
                  </div>
                  <Button type="submit" variant="primary" disabled={isSelf || submitting}>
                    {submitting ? 'Đang lưu...' : 'Áp dụng ghi đè quyền'}
                  </Button>
                </form>

                <div className="mt-6">
                  <h4 className="text-xs font-bold uppercase text-slate-500 mb-2">
                    Ghi đè đang áp dụng ({detail.overrides.length})
                  </h4>
                  {detail.overrides.length === 0 ? (
                    <p className="text-xs text-slate-500">Chưa có ghi đè cá nhân nào.</p>
                  ) : (
                    <ul className="space-y-2">
                      {detail.overrides.map((ov) => (
                        <li
                          key={ov.id}
                          className="p-3 rounded-lg border border-slate-200 bg-slate-50 flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant={ov.effect === 'GRANT' ? 'success' : 'danger'}>
                                {ov.effect}
                              </Badge>
                              <code className="text-xs font-semibold text-slate-800">{ov.permissionKey}</code>
                              {ov.isExpired && <Badge variant="neutral">Hết hạn</Badge>}
                            </div>
                            <p className="text-xs text-slate-600 mt-1">{ov.reason}</p>
                            {ov.expiresAt && (
                              <p className="text-[11px] text-slate-400">
                                Hết hạn: {new Date(ov.expiresAt).toLocaleString('vi-VN')}
                              </p>
                            )}
                          </div>
                          {!isSelf && (
                            <Button variant="danger" size="sm" onClick={() => void handleDeleteOverride(ov.id)}>
                              Gỡ
                            </Button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Quyền hiệu lực thực tế ({detail.effectivePermissions.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <h4 className="text-xs font-bold uppercase text-slate-500 mb-2">
                    Effective Permissions (Đang có hiệu lực)
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {detail.effectivePermissions.map((k) => (
                      <code
                        key={k}
                        className="px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold"
                      >
                        {k}
                      </code>
                    ))}
                  </div>
                </div>
                <div>
                  <h4 className="text-xs font-bold uppercase text-slate-500 mb-2">
                    Base Permissions ({detail.basePermissions.length})
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {detail.basePermissions.map((k) => (
                      <code
                        key={k}
                        className="px-2 py-1 rounded bg-slate-100 border border-slate-200 text-slate-700 text-[11px]"
                      >
                        {k}
                      </code>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        )
      )}
    </div>
  );
};
