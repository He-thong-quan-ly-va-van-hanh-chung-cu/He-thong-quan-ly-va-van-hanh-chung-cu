import React, { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import axiosClient from '../api/axiosClient';
import { API_ENDPOINTS } from '../api/endpoints';
import { MENU_ITEMS } from '../constants/menu';
import { useAuth } from '../contexts/AuthContext';
import { isDemoModeAvailable, setDemoSessionActive } from '../utils/portalMode';
import {
  setAuthSession,
  clearAuthSession,
  getRootRedirectPath,
  hasAnyPermission,
  consumeAuthRedirectNotice,
  validateWebPassword,
  ApiEnvelope,
  LoginResponseData,
  AppRole,
  StoredUser,
} from '../utils/auth';
import { ResidentRegisterForm } from './login/ResidentRegisterForm';

function resolvePostLoginDestination(user: StoredUser | undefined, fromState: unknown): string {
  if (user?.mustChangePassword) {
    return '/account?forcePasswordChange=1';
  }
  const role = user?.role;
  const defaultTarget = getRootRedirectPath(role, user?.department ?? null, user?.permissions);
  if (!role || defaultTarget === '/login') return '/login';
  if (!fromState || typeof fromState !== 'object') return defaultTarget;

  const fromLoc = fromState as { pathname?: unknown; search?: unknown };
  const pathname = typeof fromLoc.pathname === 'string' ? fromLoc.pathname : '';
  if (!pathname.startsWith('/') || pathname.startsWith('//') || pathname === '/login' || pathname === '/unauthorized' || pathname === '/') {
    return defaultTarget;
  }

  const matchedItem = MENU_ITEMS.find((item) => item.path === pathname);
  if (
    matchedItem &&
    matchedItem.roles.includes(role) &&
    (!matchedItem.requiredAnyPermissions?.length ||
      hasAnyPermission(user, matchedItem.requiredAnyPermissions))
  ) {
    const search = typeof fromLoc.search === 'string' && fromLoc.search.startsWith('?') ? fromLoc.search : '';
    return `${pathname}${search}`;
  }
  return defaultTarget;
}

interface DemoSessionsResponseData {
  defaultActor?: string;
  sessions?: Record<string, { token: string; user: StoredUser }>;
}

export const LoginPage: React.FC = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [sessionNotice, setSessionNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);

  const [isRegisterMode, setIsRegisterMode] = useState(false);
  const [regUsername, setRegUsername] = useState('');
  const [regFullName, setRegFullName] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regRoomNumber, setRegRoomNumber] = useState('');
  const [regSuccess, setRegSuccess] = useState('');

  const navigate = useNavigate();
  const location = useLocation();
  const isMountedRef = useRef(true);
  const submitLockRef = useRef(false);

  const {
    activeUser,
    isAuthenticated,
    enterDemoMode,
  } = useAuth();

  useEffect(() => {
    isMountedRef.current = true;
    const notice = consumeAuthRedirectNotice();
    if (notice) {
      setSessionNotice(notice);
    }
    if (isAuthenticated && activeUser?.role) {
      const target = getRootRedirectPath(activeUser.role, activeUser.department ?? null, activeUser.permissions);
      if (target !== '/login') {
        navigate(target, { replace: true });
      }
    }
    return () => {
      isMountedRef.current = false;
    };
  }, [activeUser?.department, activeUser?.permissions, activeUser?.role, isAuthenticated, navigate]);

  const demoAllowed = isDemoModeAvailable();

  const handleEnterDemo = async () => {
    if (!demoAllowed || submitLockRef.current || loading || demoLoading) return;
    setErrorMsg('');
    setSessionNotice('');
    setRegSuccess('');
    submitLockRef.current = true;
    setDemoLoading(true);

    try {
      const res = (await axiosClient.post(
        API_ENDPOINTS.AUTH.DEMO_SESSIONS,
        {},
        {
          _bypassSessionAbort: true,
          _skipSessionInvalidation: true,
        } as Record<string, unknown>
      )) as unknown as ApiEnvelope<DemoSessionsResponseData>;

      const rawSessions = res?.data?.sessions;
      if (!rawSessions) {
        setErrorMsg('Máy chủ không trả về đầy đủ phiên cho chế độ DEMO.');
        return;
      }

      const normalizedSessions: Partial<Record<AppRole, { token: string; user: StoredUser }>> = {};
      if (rawSessions.ADMIN) normalizedSessions.ADMIN = rawSessions.ADMIN;
      if (rawSessions.STAFF) normalizedSessions.STAFF = rawSessions.STAFF;
      else if (rawSessions.RECEPTION) normalizedSessions.STAFF = rawSessions.RECEPTION;
      if (rawSessions.RESIDENT) normalizedSessions.RESIDENT = rawSessions.RESIDENT;
      if (rawSessions.BQT) normalizedSessions.BQT = rawSessions.BQT;

      const defaultActor: AppRole = normalizedSessions.STAFF
        ? 'STAFF'
        : normalizedSessions.ADMIN
        ? 'ADMIN'
        : ((Object.keys(normalizedSessions)[0] as AppRole | undefined) ?? 'STAFF');

      const result = enterDemoMode(normalizedSessions, defaultActor);
      if (!result.ok) {
        setErrorMsg(result.error || 'Không thể kích hoạt chế độ DEMO.');
        return;
      }

      const activeDemoUser = normalizedSessions[defaultActor]?.user;
      navigate(getRootRedirectPath(defaultActor, activeDemoUser?.department ?? null, activeDemoUser?.permissions), { replace: true });
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      const errObj = err as { message?: string; data?: { message?: string }; raw?: { message?: string } };
      setErrorMsg(
        errObj?.message ||
          errObj?.data?.message ||
          errObj?.raw?.message ||
          'Không thể khởi tạo chế độ DEMO lúc này.'
      );
    } finally {
      submitLockRef.current = false;
      if (isMountedRef.current) {
        setDemoLoading(false);
      }
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || loading || demoLoading) return;
    setErrorMsg('');
    setSessionNotice('');

    const cleanUsername = username.trim();
    if (!cleanUsername) {
      setErrorMsg('Vui lòng nhập tên đăng nhập, email hoặc số điện thoại.');
      return;
    }

    if (!password) {
      setErrorMsg('Vui lòng nhập mật khẩu.');
      return;
    }

    if (cleanUsername.length > 100) {
      setErrorMsg('Tên đăng nhập không được vượt quá 100 ký tự.');
      return;
    }

    if (new TextEncoder().encode(password).length > 72) {
      setErrorMsg('Mật khẩu vượt quá giới hạn 72 byte UTF-8.');
      return;
    }

    submitLockRef.current = true;
    setLoading(true);

    try {
      const res = (await axiosClient.post(
        API_ENDPOINTS.AUTH.LOGIN,
        {
          username: cleanUsername,
          password,
        },
        {
          _bypassSessionAbort: true,
          _skipSessionInvalidation: true,
        } as Record<string, unknown>
      )) as unknown as ApiEnvelope<LoginResponseData> | { token?: string; user?: LoginResponseData['user'] };

      const envelopeData = (res as ApiEnvelope<LoginResponseData>)?.data;
      const token = envelopeData?.token || (res as { token?: string })?.token;
      const user = envelopeData?.user || (res as { user?: LoginResponseData['user'] })?.user;

      if (!token || typeof token !== 'string' || !user || typeof user !== 'object' || !user.role) {
        clearAuthSession('real');
        setErrorMsg('Phản hồi từ máy chủ không hợp lệ: Thiếu token xác thực hoặc dữ liệu người dùng.');
        return;
      }

      if (user.isActive === false) {
        clearAuthSession('real');
        setErrorMsg('Tài khoản của bạn đã bị vô hiệu hóa. Vui lòng liên hệ Quản trị viên.');
        return;
      }
      if (user.role === 'RESIDENT' && user.isApproved === false) {
        clearAuthSession('real');
        setErrorMsg('Tài khoản cư dân đang chờ Ban quản lý phê duyệt.');
        return;
      }

      // Đăng nhập thường luôn thoát chế độ DEMO và vào REAL MODE (1 phiên duy nhất trong localStorage)
      setDemoSessionActive(false);
      const saved = setAuthSession(token, user);
      if (!saved) {
        clearAuthSession('real');
        setErrorMsg('Không thể khởi tạo phiên đăng nhập an toàn. Vui lòng thử lại.');
        return;
      }

      const targetPath = getRootRedirectPath(user.role, user.department ?? null, user.permissions);
      if (targetPath === '/login') {
        clearAuthSession('real');
        setErrorMsg(`Vai trò người dùng [${user.role}] không được hỗ trợ trên cổng quản trị.`);
        return;
      }
      setPassword('');
      const fromState = (location.state as { from?: unknown } | null)?.from;
      navigate(resolvePostLoginDestination(user, fromState), { replace: true });
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      const errObj = err as { status?: number; message?: string; data?: { message?: string }; raw?: { message?: string } };
      const message =
        errObj?.status === 503
          ? 'Dịch vụ xác thực đang tạm gián đoạn (503). Vui lòng thử lại sau.'
          : errObj?.message ||
            errObj?.data?.message ||
            errObj?.raw?.message ||
            (typeof err === 'string' ? err : 'Tài khoản hoặc mật khẩu không chính xác.');
      setErrorMsg(message);
    } finally {
      submitLockRef.current = false;
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  };

  const handleResidentRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || loading || demoLoading) return;
    setErrorMsg('');
    setSessionNotice('');
    setRegSuccess('');

    const cleanUsername = regUsername.trim();
    const cleanFullName = regFullName.trim();
    if (cleanUsername.length < 3 || cleanUsername.length > 50 || !/^[a-zA-Z0-9_]+$/.test(cleanUsername)) {
      setErrorMsg('Tên đăng nhập phải dài 3–50 ký tự, chỉ gồm chữ không dấu, số và dấu gạch dưới (_).');
      return;
    }
    if (cleanFullName.length < 2 || cleanFullName.length > 100) {
      setErrorMsg('Họ và tên phải có độ dài từ 2 đến 100 ký tự.');
      return;
    }
    const pwdErr = validateWebPassword(regPassword, 'Mật khẩu');
    if (pwdErr) {
      setErrorMsg(pwdErr);
      return;
    }
    if (regPassword !== regConfirmPassword) {
      setErrorMsg('Xác nhận mật khẩu không khớp.');
      return;
    }

    submitLockRef.current = true;
    setLoading(true);
    try {
      const res = (await axiosClient.post(API_ENDPOINTS.AUTH.REGISTER, {
        username: cleanUsername,
        fullName: cleanFullName,
        password: regPassword,
        confirmPassword: regConfirmPassword,
        phone: regPhone.trim() || undefined,
        email: regEmail.trim() || undefined,
        roomNumber: regRoomNumber.trim() || undefined,
      })) as unknown as ApiEnvelope<unknown>;

      if (!isMountedRef.current) return;
      setRegSuccess(
        res?.message ||
          'Đăng ký tài khoản cư dân thành công. Vui lòng chờ Ban Quản Lý phê duyệt trước khi đăng nhập.'
      );
      setUsername(cleanUsername);
      setRegPassword('');
      setRegConfirmPassword('');
      setIsRegisterMode(false);
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      const errObj = err as { message?: string; data?: { message?: string } };
      setErrorMsg(errObj?.message || errObj?.data?.message || 'Không thể đăng ký tài khoản cư dân.');
    } finally {
      submitLockRef.current = false;
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-slate-50">
      {/* Cột trái (Desktop): Brand & Architectural SaaS Overview */}
      <aside className="hidden lg:flex lg:col-span-6 xl:col-span-5 relative flex-col justify-between bg-slate-950 text-white p-10 xl:p-12 overflow-hidden">
        <div
          className="absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(59,130,246,0.22),transparent_48%),radial-gradient(circle_at_85%_85%,rgba(16,185,129,0.14),transparent_45%)]"
          aria-hidden="true"
        />

        <div className="relative z-10 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center shadow-lg shadow-blue-900/40">
            <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"
              />
            </svg>
          </div>
          <div>
            <p className="text-sm font-bold tracking-tight text-white">Cổng Thông Tin Chung Cư</p>
            <p className="text-xs text-slate-400">Nền tảng Quản lý & Vận hành Tòa nhà</p>
          </div>
        </div>

        <div className="relative z-10 my-10 space-y-6">
          <div className="space-y-3">
            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white/10 text-blue-200 border border-white/10">
              Vận hành chuẩn hóa theo vai trò
            </span>
            <h2 className="text-3xl xl:text-[34px] font-bold tracking-tight leading-tight text-white">
              Điều hành tòa nhà minh bạch, tập trung và hiệu quả.
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed max-w-md">
              Kết nối liền mạch giữa Ban Quản Lý, Đội Kỹ Thuật, Ban Quản Trị và Cư dân trên một nền tảng duy nhất.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 pt-2">
            {[
              { title: 'Vận hành & Xử lý sự cố', desc: 'Tiếp nhận, điều phối, báo giá và nghiệm thu theo thời gian thực.' },
              { title: 'Tài chính & Thu phí rõ ràng', desc: 'Hóa đơn theo hạng mục, VietQR, ngân sách và Maker-Checker.' },
              { title: 'Giám sát & Phân quyền RBAC', desc: 'Nhật ký kiểm toán bất biến, tách bạch vai trò và phòng ban.' },
            ].map((item) => (
              <div
                key={item.title}
                className="flex items-start gap-3 p-3.5 rounded-xl bg-white/[0.04] border border-white/[0.08]"
              >
                <span className="w-2 h-2 rounded-full bg-blue-400 mt-1.5 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-white">{item.title}</p>
                  <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">{item.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <p className="relative z-10 text-xs text-slate-500">
          Hệ thống Quản lý & Vận hành Chung cư · Bảo mật phiên JWT & RBAC
        </p>
      </aside>

      {/* Cột phải: Form Đăng nhập / Đăng ký + Nút DEMO (chỉ ở dev được phép) */}
      <main className="lg:col-span-6 xl:col-span-7 flex flex-col min-h-screen relative">
        {/* Top bar trên mobile + nút DEMO góc trên bên phải */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-8 pt-5 pb-2">
          <div className="flex items-center gap-2.5 lg:invisible">
            <div className="w-9 h-9 rounded-xl bg-slate-900 flex items-center justify-center shrink-0">
              <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"
                />
              </svg>
            </div>
            <span className="text-sm font-bold text-slate-900 tracking-tight">Chung Cư Portal</span>
          </div>

          {demoAllowed && (
            <button
              type="button"
              onClick={() => void handleEnterDemo()}
              disabled={loading || demoLoading}
              data-testid="demo-mode-button"
              title="Vào thẳng chế độ DEMO 4 vai trò (chỉ dành cho môi trường phát triển cục bộ)"
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-xl bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-white text-xs sm:text-sm font-bold tracking-wide shadow-sm border border-amber-400/60 transition disabled:opacity-60"
            >
              <span className="w-2 h-2 rounded-full bg-white/90" aria-hidden="true" />
              <span>{demoLoading ? 'Đang vào DEMO...' : 'DEMO'}</span>
            </button>
          )}
        </div>

        <div className="flex-1 flex items-center justify-center p-4 sm:p-8">
          <div className="max-w-md w-full bg-white rounded-2xl shadow-[0_4px_24px_rgba(15,23,42,0.06)] p-6 sm:p-8 border border-slate-200/85">
            <div className="mb-6">
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                {isRegisterMode ? 'Đăng ký Tài khoản Cư dân' : 'Đăng nhập hệ thống'}
              </h1>
              <p className="text-[13px] text-slate-500 mt-1.5 leading-relaxed">
                {isRegisterMode
                  ? 'Tài khoản mới cần Ban Quản Lý phê duyệt trước khi sử dụng.'
                  : 'Sử dụng tài khoản được cấp để truy cập cổng quản lý, vận hành hoặc cư dân.'}
              </p>
            </div>

            {sessionNotice && !errorMsg && (
              <div role="status" className="mb-4 text-xs sm:text-sm text-amber-900 bg-amber-50 px-3.5 py-3 rounded-xl border border-amber-200">
                {sessionNotice}
              </div>
            )}
            {regSuccess && !errorMsg && (
              <div role="status" className="mb-4 text-xs sm:text-sm text-emerald-800 bg-emerald-50 px-3.5 py-3 rounded-xl border border-emerald-200">
                {regSuccess}
              </div>
            )}
            {errorMsg && (
              <div role="alert" className="mb-4 text-xs sm:text-sm text-rose-700 bg-rose-50 px-3.5 py-3 rounded-xl border border-rose-200">
                {errorMsg}
              </div>
            )}

            {isRegisterMode ? (
              <ResidentRegisterForm
                regUsername={regUsername}
                setRegUsername={setRegUsername}
                regFullName={regFullName}
                setRegFullName={setRegFullName}
                regPhone={regPhone}
                setRegPhone={setRegPhone}
                regRoomNumber={regRoomNumber}
                setRegRoomNumber={setRegRoomNumber}
                regEmail={regEmail}
                setRegEmail={setRegEmail}
                regPassword={regPassword}
                setRegPassword={setRegPassword}
                regConfirmPassword={regConfirmPassword}
                setRegConfirmPassword={setRegConfirmPassword}
                loading={loading}
                onSubmit={handleResidentRegister}
                onBackToLogin={() => {
                  setIsRegisterMode(false);
                  setErrorMsg('');
                }}
              />
            ) : (
              <>
                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label htmlFor="login-username" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Tài khoản / Email / Số điện thoại
                    </label>
                    <input
                      id="login-username"
                      type="text"
                      required
                      autoComplete="username"
                      className="w-full min-h-[44px] text-sm bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 outline-none focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition placeholder:text-slate-400"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Nhập tên đăng nhập, email hoặc SĐT"
                    />
                  </div>
                  <div>
                    <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Mật khẩu
                    </label>
                    <div className="relative">
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        className="w-full min-h-[44px] text-sm bg-slate-50 border border-slate-200 rounded-xl pl-3.5 pr-16 py-2 outline-none focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition placeholder:text-slate-400"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Nhập mật khẩu"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                        className="absolute inset-y-0 right-0 px-3.5 text-xs font-semibold text-slate-500 hover:text-slate-900"
                      >
                        {showPassword ? 'Ẩn' : 'Hiện'}
                      </button>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={loading || demoLoading}
                    className="w-full min-h-[46px] bg-slate-900 hover:bg-slate-800 active:bg-slate-950 text-white text-sm font-semibold py-2.5 rounded-xl shadow-sm transition disabled:opacity-60"
                  >
                    {loading ? 'Đang xác thực...' : 'Đăng nhập'}
                  </button>
                </form>

                {demoAllowed && (
                  <div className="mt-4 pt-4 border-t border-slate-100">
                    <div className="rounded-xl bg-amber-50/80 border border-amber-200/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-amber-900 leading-snug">
                        Môi trường dev: có thể dùng nút <strong>DEMO</strong> góc phải trên để chuyển nhanh 4 vai trò.
                      </span>
                    </div>
                  </div>
                )}

                <div className="mt-5 pt-4 border-t border-slate-100 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setIsRegisterMode(true);
                      setErrorMsg('');
                      setRegSuccess('');
                    }}
                    className="text-xs font-semibold text-blue-600 hover:text-blue-800 transition"
                  >
                    Cư dân mới? Đăng ký tài khoản chờ BQL duyệt
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
