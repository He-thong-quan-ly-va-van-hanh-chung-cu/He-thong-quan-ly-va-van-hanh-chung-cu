import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import {
  ASSIGNABLE_STAFF_DEPARTMENTS,
  STAFF_DEPARTMENTS,
  getDepartmentDisplayName,
  type ApiEnvelope,
  type StaffDepartment,
} from '../../utils/auth';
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

interface StaffRow {
  id: number;
  username: string;
  fullName: string;
  email?: string | null;
  phone?: string | null;
  role: 'ADMIN' | 'STAFF' | 'BQT' | 'RESIDENT';
  department?: StaffDepartment | null;
  isActive: boolean;
  mustChangePassword?: boolean;
  lastLoginAt?: string | null;
  staffProfile?: {
    employeeCode?: string | null;
    jobTitle?: string | null;
    internalPhone?: string | null;
  } | null;
}

export const AdminStaffPage: React.FC = () => {
  const { activeUser, hasPermission } = useAuth();
  const canCreate = hasPermission('users.create');
  const canArchive = hasPermission('users.archive');
  const canManageDept = hasPermission('staff.manage_departments');
  const canResetPw = hasPermission('users.reset_password');
  const canManagePerms = hasPermission('users.manage_permissions');

  const [rows, setRows] = useState<StaffRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [createRole, setCreateRole] = useState<'STAFF' | 'BQT'>('STAFF');
  const [createDept, setCreateDept] = useState<StaffDepartment>('RECEPTION');
  const [createUsername, setCreateUsername] = useState('');
  const [createFullName, setCreateFullName] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [createPhone, setCreatePhone] = useState('');
  const [createEmpCode, setCreateEmpCode] = useState('');
  const [createJobTitle, setCreateJobTitle] = useState('');
  const [createBusy, setCreateBusy] = useState(false);

  const [editingDeptUser, setEditingDeptUser] = useState<StaffRow | null>(null);
  const [nextDept, setNextDept] = useState<StaffDepartment>('RECEPTION');
  const [deptReason, setDeptReason] = useState('');

  const [resetTarget, setResetTarget] = useState<StaffRow | null>(null);
  const [resetTempPw, setResetTempPw] = useState('');

  const fetchSeqRef = useRef(0);

  const loadStaff = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setError('');
    try {
      const params: Record<string, string | number> = { page: 1, limit: 100 };
      if (deptFilter) params.department = deptFilter;
      if (statusFilter === 'active') params.isActive = 'true';
      if (statusFilter === 'inactive') params.isActive = 'false';
      if (search.trim()) params.search = search.trim();

      const res = (await axiosClient.get(API_ENDPOINTS.AUTH.ADMIN_USERS, {
        params,
      })) as unknown as ApiEnvelope<StaffRow[]>;
      if (seq !== fetchSeqRef.current) return;
      setRows(Array.isArray(res?.data) ? res.data : []);
    } catch (err: unknown) {
      if (seq !== fetchSeqRef.current) return;
      setError((err as { message?: string })?.message || 'Không thể tải danh sách nhân sự.');
    } finally {
      if (seq === fetchSeqRef.current) setLoading(false);
    }
  }, [deptFilter, statusFilter, search]);

  useEffect(() => {
    void loadStaff();
  }, [loadStaff]);

  const unassignedCount = rows.filter(
    (r) => r.role === 'STAFF' && r.department === 'UNASSIGNED'
  ).length;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createBusy) return;
    setCreateBusy(true);
    setError('');
    setNotice('');
    try {
      await axiosClient.post(API_ENDPOINTS.AUTH.ADMIN_USERS, {
        username: createUsername.trim(),
        fullName: createFullName.trim(),
        password: createPassword,
        role: createRole,
        ...(createRole === 'STAFF' ? { department: createDept } : {}),
        ...(createEmail.trim() ? { email: createEmail.trim() } : {}),
        ...(createPhone.trim() ? { phone: createPhone.trim() } : {}),
        ...(createEmpCode.trim() ? { employeeCode: createEmpCode.trim() } : {}),
        ...(createJobTitle.trim() ? { jobTitle: createJobTitle.trim() } : {}),
      });
      setNotice('Đã tạo tài khoản nhân sự mới. Nhân viên sẽ phải đổi mật khẩu khi đăng nhập lần đầu.');
      setShowCreate(false);
      setCreateUsername('');
      setCreateFullName('');
      setCreatePassword('');
      setCreateEmail('');
      setCreatePhone('');
      setCreateEmpCode('');
      setCreateJobTitle('');
      await loadStaff();
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể tạo tài khoản nhân sự.');
    } finally {
      setCreateBusy(false);
    }
  };

  const handleUpdateDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDeptUser || busyId) return;
    setBusyId(editingDeptUser.id);
    setError('');
    setNotice('');
    try {
      await axiosClient.patch(API_ENDPOINTS.AUTH.ADMIN_USER_DEPARTMENT(editingDeptUser.id), {
        department: nextDept,
        reason: deptReason.trim() || undefined,
      });
      setNotice(`Đã chuyển phòng ban của ${editingDeptUser.fullName} sang ${getDepartmentDisplayName(nextDept)}.`);
      setEditingDeptUser(null);
      setDeptReason('');
      await loadStaff();
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể cập nhật phòng ban.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (row: StaffRow) => {
    if (busyId || row.id === activeUser?.id) return;
    setBusyId(row.id);
    setError('');
    setNotice('');
    try {
      await axiosClient.patch(API_ENDPOINTS.AUTH.ADMIN_USER_STATUS(row.id), {
        isActive: !row.isActive,
      });
      setNotice(
        row.isActive
          ? `Đã vô hiệu hóa tài khoản ${row.username} và thu hồi toàn bộ phiên.`
          : `Đã kích hoạt lại tài khoản ${row.username}.`
      );
      await loadStaff();
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể thay đổi trạng thái tài khoản.');
    } finally {
      setBusyId(null);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || busyId) return;
    setBusyId(resetTarget.id);
    setError('');
    setNotice('');
    try {
      await axiosClient.post(API_ENDPOINTS.AUTH.ADMIN_USER_RESET_PASSWORD(resetTarget.id), {
        newPassword: resetTempPw,
      });
      setNotice(`Đã đặt lại mật khẩu tạm cho ${resetTarget.username}. Toàn bộ phiên cũ đã bị thu hồi.`);
      setResetTarget(null);
      setResetTempPw('');
      await loadStaff();
    } catch (err: unknown) {
      setError((err as { message?: string })?.message || 'Không thể đặt lại mật khẩu.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="blue"
        eyebrow="Quản trị tổ chức"
        title="Nhân sự & Phòng ban Ban quản lý"
        description="Mỗi nhân sự sở hữu một tài khoản cá nhân độc lập, phân theo phòng ban và quyền hạn cụ thể."
        actions={
          <div className="flex items-center gap-2">
            {canCreate && (
              <Button variant="primary" onClick={() => setShowCreate((v) => !v)}>
                {showCreate ? 'Đóng biểu mẫu' : '+ Thêm nhân sự'}
              </Button>
            )}
            <Button variant="secondary" onClick={() => void loadStaff()}>
              Làm mới
            </Button>
          </div>
        }
      />

      {unassignedCount > 0 && (
        <AlertBanner
          type="warning"
          message={`Cảnh báo: Có ${unassignedCount} nhân viên đang ở trạng thái UNASSIGNED (chưa phân phòng ban). Tài khoản này chỉ có quyền cá nhân tối thiểu cho tới khi được gán phòng ban.`}
        />
      )}
      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}
      {notice && <AlertBanner type="success" message={notice} onClose={() => setNotice('')} />}

      {showCreate && canCreate && (
        <Card className="border-t-4 border-t-rose-500">
          <CardHeader>
            <CardTitle>Tạo tài khoản nhân sự mới</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleCreate(e)} className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Vai trò *</label>
                <select
                  value={createRole}
                  onChange={(e) => setCreateRole(e.target.value as 'STAFF' | 'BQT')}
                  className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm"
                >
                  <option value="STAFF">Nhân viên Ban quản lý (STAFF)</option>
                  <option value="BQT">Ban quản trị giám sát (BQT)</option>
                </select>
              </div>
              {createRole === 'STAFF' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Phòng ban *</label>
                  <select
                    value={createDept}
                    onChange={(e) => setCreateDept(e.target.value as StaffDepartment)}
                    className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm"
                  >
                    {ASSIGNABLE_STAFF_DEPARTMENTS.map((d) => (
                      <option key={d} value={d}>
                        {getDepartmentDisplayName(d)} ({d})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Tên đăng nhập *</label>
                <input
                  required
                  value={createUsername}
                  onChange={(e) => setCreateUsername(e.target.value)}
                  className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm"
                  placeholder="vd: letan_02"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Họ và tên *</label>
                <input
                  required
                  value={createFullName}
                  onChange={(e) => setCreateFullName(e.target.value)}
                  className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Mật khẩu tạm *</label>
                <input
                  required
                  type="password"
                  value={createPassword}
                  onChange={(e) => setCreatePassword(e.target.value)}
                  className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm"
                  placeholder="Ít nhất 6 ký tự"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Email</label>
                <input
                  type="email"
                  value={createEmail}
                  onChange={(e) => setCreateEmail(e.target.value)}
                  className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Số điện thoại</label>
                <input
                  value={createPhone}
                  onChange={(e) => setCreatePhone(e.target.value)}
                  className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Mã nhân viên</label>
                <input
                  value={createEmpCode}
                  onChange={(e) => setCreateEmpCode(e.target.value)}
                  className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm"
                  placeholder="vd: NV-0102"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Chức danh</label>
                <input
                  value={createJobTitle}
                  onChange={(e) => setCreateJobTitle(e.target.value)}
                  className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm"
                />
              </div>
              <div className="md:col-span-3 flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setShowCreate(false)}>
                  Hủy
                </Button>
                <Button type="submit" variant="primary" disabled={createBusy}>
                  {createBusy ? 'Đang tạo...' : 'Tạo tài khoản nhân sự'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle>Danh sách nhân sự ({rows.length})</CardTitle>
            <div className="flex flex-wrap gap-2">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm tên, username, email..."
                className="min-h-[38px] border border-slate-300 rounded-lg px-3 text-sm"
              />
              <select
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
                className="min-h-[38px] border border-slate-300 rounded-lg px-3 text-sm"
              >
                <option value="">Tất cả phòng ban</option>
                {STAFF_DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {getDepartmentDisplayName(d)}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                className="min-h-[38px] border border-slate-300 rounded-lg px-3 text-sm"
              >
                <option value="all">Mọi trạng thái</option>
                <option value="active">Đang hoạt động</option>
                <option value="inactive">Đã khóa</option>
              </select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingSpinner text="Đang tải danh sách nhân sự..." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th className="py-2.5 px-3">Nhân sự</th>
                    <th className="py-2.5 px-3">Vai trò</th>
                    <th className="py-2.5 px-3">Phòng ban</th>
                    <th className="py-2.5 px-3">Trạng thái</th>
                    <th className="py-2.5 px-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-800">{r.fullName}</div>
                        <div className="text-xs text-slate-500">
                          @{r.username}
                          {r.staffProfile?.employeeCode ? ` · ${r.staffProfile.employeeCode}` : ''}
                          {r.email ? ` · ${r.email}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <Badge variant={r.role === 'ADMIN' ? 'danger' : r.role === 'BQT' ? 'warning' : 'primary'}>
                          {r.role}
                        </Badge>
                      </td>
                      <td className="py-3 px-3">
                        {r.role === 'STAFF' ? (
                          <Badge variant={r.department === 'UNASSIGNED' ? 'warning' : 'info'}>
                            {getDepartmentDisplayName(r.department)}
                          </Badge>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap gap-1">
                          <Badge variant={r.isActive ? 'success' : 'danger'}>
                            {r.isActive ? 'Hoạt động' : 'Đã khóa'}
                          </Badge>
                          {r.mustChangePassword && <Badge variant="warning">Chờ đổi MK</Badge>}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          {canManageDept && r.role === 'STAFF' && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                setEditingDeptUser(r);
                                setNextDept(
                                  r.department && r.department !== 'UNASSIGNED' ? r.department : 'RECEPTION'
                                );
                              }}
                            >
                              Đổi phòng ban
                            </Button>
                          )}
                          {canManagePerms && r.id !== activeUser?.id && (
                            <Link
                              to={`/admin/staff/permissions?userId=${r.id}`}
                              className="inline-flex items-center px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-indigo-200 text-indigo-700 bg-indigo-50 hover:bg-indigo-100"
                            >
                              Phân quyền
                            </Link>
                          )}
                          {canResetPw && r.id !== activeUser?.id && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                setResetTarget(r);
                                setResetTempPw('');
                              }}
                            >
                              Đặt lại MK
                            </Button>
                          )}
                          {canArchive && r.id !== activeUser?.id && (
                            <Button
                              variant={r.isActive ? 'danger' : 'secondary'}
                              size="sm"
                              disabled={busyId === r.id}
                              onClick={() => void handleToggleActive(r)}
                            >
                              {r.isActive ? 'Khóa' : 'Mở khóa'}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        Không có tài khoản nhân sự phù hợp bộ lọc.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {editingDeptUser && (
        <div className="fixed inset-0 bg-slate-950/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl border border-slate-200">
            <h3 className="text-lg font-bold text-slate-800 mb-3">
              Chuyển phòng ban: {editingDeptUser.fullName}
            </h3>
            <form onSubmit={(e) => void handleUpdateDept(e)} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Phòng ban mới</label>
                <select
                  value={nextDept}
                  onChange={(e) => setNextDept(e.target.value as StaffDepartment)}
                  className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm"
                >
                  {ASSIGNABLE_STAFF_DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>
                      {getDepartmentDisplayName(d)} ({d})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Lý do điều chuyển</label>
                <input
                  value={deptReason}
                  onChange={(e) => setDeptReason(e.target.value)}
                  className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm"
                  placeholder="vd: Phân công chính thức sau chuyển đổi RBAC"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="secondary" onClick={() => setEditingDeptUser(null)}>
                  Hủy
                </Button>
                <Button type="submit" variant="primary" disabled={busyId === editingDeptUser.id}>
                  Lưu phòng ban
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {resetTarget && (
        <div className="fixed inset-0 bg-slate-950/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl border border-slate-200">
            <h3 className="text-lg font-bold text-slate-800 mb-2">
              Đặt lại mật khẩu tạm: {resetTarget.username}
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Toàn bộ phiên đăng nhập cũ sẽ bị thu hồi và nhân viên buộc phải đổi mật khẩu ở lần đăng nhập kế tiếp.
            </p>
            <form onSubmit={(e) => void handleResetPassword(e)} className="space-y-3">
              <input
                required
                type="password"
                value={resetTempPw}
                onChange={(e) => setResetTempPw(e.target.value)}
                placeholder="Nhập mật khẩu tạm (ít nhất 6 ký tự)"
                className="w-full min-h-[42px] border border-slate-300 rounded-lg px-3 text-sm"
              />
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="secondary" onClick={() => setResetTarget(null)}>
                  Hủy
                </Button>
                <Button type="submit" variant="danger" disabled={busyId === resetTarget.id}>
                  Xác nhận đặt lại
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
