// =========================================================================
// BẢNG ĐIỀU KHIỂN VẬN HÀNH THEO PHÒNG BAN (RECEPTION / OPERATIONS / SECURITY)
// Chỉ gọi API đúng quyền (hasPermission) của phòng ban đang đăng nhập.
// =========================================================================

import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope } from '../../utils/auth';
import { AlertBanner, Card, StatCard } from '../../components/common';

interface OperationalDashboardPanelsProps {
  department: 'SECURITY' | 'OPERATIONS' | 'RECEPTION';
}

interface DeptMetrics {
  visitorsInside: number;
  visitorsExpected: number;
  shiftsCount: number;
  shiftsMissingStaff: number;
  checklistsPending: number;
  securityIncidents: number;
  handoversCount: number;
  pendingHouseholds: number;
  pendingVehicles: number;
  vendorsCount: number;
  expiringContracts: number;
}

const EMPTY_METRICS: DeptMetrics = {
  visitorsInside: 0,
  visitorsExpected: 0,
  shiftsCount: 0,
  shiftsMissingStaff: 0,
  checklistsPending: 0,
  securityIncidents: 0,
  handoversCount: 0,
  pendingHouseholds: 0,
  pendingVehicles: 0,
  vendorsCount: 0,
  expiringContracts: 0,
};

const DEPT_LABEL: Record<OperationalDashboardPanelsProps['department'], string> = {
  RECEPTION: 'Lễ tân & Chăm sóc cư dân',
  OPERATIONS: 'Vận hành & Ca trực tòa nhà',
  SECURITY: 'An ninh & Kiểm soát ra vào',
};

export const OperationalDashboardPanels: React.FC<OperationalDashboardPanelsProps> = ({ department }) => {
  const { hasPermission } = useAuth();

  const canViewVisitors = hasPermission('visitors.view');
  const canViewShifts = hasPermission('shifts.view');
  const canViewChecklists = hasPermission('checklists.view');
  const canViewSecurityLogs = hasPermission('security_logs.view');
  const canViewHouseholds = hasPermission('households.view');
  const canViewVehicles = hasPermission('vehicles.view');
  const canViewVendors = hasPermission('vendors.view');
  const canViewContracts = hasPermission('contracts.view');

  const [metrics, setMetrics] = useState<DeptMetrics>(EMPTY_METRICS);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const load = async () => {
      setError('');
      const tasks: Array<{ key: string; promise: Promise<unknown> }> = [];

      if (canViewVisitors) {
        tasks.push({ key: 'vInside', promise: axiosClient.get(API_ENDPOINTS.VISITORS.CURRENTLY_INSIDE) });
        tasks.push({ key: 'vExpected', promise: axiosClient.get(`${API_ENDPOINTS.VISITORS.LIST}?status=EXPECTED&limit=1`) });
      }
      if (canViewShifts) {
        tasks.push({ key: 'shifts', promise: axiosClient.get(`${API_ENDPOINTS.SHIFTS.LIST}?limit=50`) });
        tasks.push({ key: 'handovers', promise: axiosClient.get(`${API_ENDPOINTS.SHIFTS.HANDOVERS}?limit=1`) });
      }
      if (canViewChecklists) {
        tasks.push({ key: 'checklists', promise: axiosClient.get(`${API_ENDPOINTS.CHECKLISTS.RUNS}?status=SCHEDULED&limit=1`) });
      }
      if (department === 'SECURITY' && canViewSecurityLogs) {
        tasks.push({ key: 'secInc', promise: axiosClient.get(`${API_ENDPOINTS.SECURITY_LOGS.LIST}?eventType=INCIDENT_REPORTED&limit=1`) });
      }
      if (department === 'RECEPTION' && canViewHouseholds) {
        tasks.push({ key: 'pHh', promise: axiosClient.get(`${API_ENDPOINTS.HOUSEHOLDS.LIST}?approvalStatus=PENDING&limit=1`) });
      }
      if (department === 'RECEPTION' && canViewVehicles) {
        tasks.push({ key: 'pVeh', promise: axiosClient.get(`${API_ENDPOINTS.VEHICLES.LIST}?approvalStatus=PENDING&limit=1`) });
      }
      if (department === 'OPERATIONS' && canViewVendors) {
        tasks.push({ key: 'vendors', promise: axiosClient.get(`${API_ENDPOINTS.VENDORS.LIST}?limit=1`) });
      }
      if (department === 'OPERATIONS' && canViewContracts) {
        tasks.push({ key: 'expContracts', promise: axiosClient.get(API_ENDPOINTS.CONTRACTS.EXPIRY_ALERTS) });
      }

      if (tasks.length === 0) return;

      try {
        const results = await Promise.allSettled(tasks.map((t) => t.promise));
        if (!active) return;

        const next: DeptMetrics = { ...EMPTY_METRICS };
        tasks.forEach((t, idx) => {
          const r = results[idx];
          if (r.status !== 'fulfilled') return;
          const env = r.value as ApiEnvelope<any>;
          switch (t.key) {
            case 'vInside':
              next.visitorsInside = Array.isArray(env?.data) ? env.data.length : 0;
              break;
            case 'vExpected':
              next.visitorsExpected = env?.pagination?.total ?? 0;
              break;
            case 'shifts': {
              const list = Array.isArray(env?.data) ? env.data : [];
              next.shiftsCount = list.length;
              next.shiftsMissingStaff = list.filter(
                (s: any) => s.status !== 'CANCELLED' && (s.assignments || []).length === 0
              ).length;
              break;
            }
            case 'handovers':
              next.handoversCount = env?.pagination?.total ?? 0;
              break;
            case 'checklists':
              next.checklistsPending = env?.pagination?.total ?? 0;
              break;
            case 'secInc':
              next.securityIncidents = env?.pagination?.total ?? 0;
              break;
            case 'pHh':
              next.pendingHouseholds = env?.pagination?.total ?? (Array.isArray(env?.data) ? env.data.length : 0);
              break;
            case 'pVeh':
              next.pendingVehicles = env?.pagination?.total ?? (Array.isArray(env?.data) ? env.data.length : 0);
              break;
            case 'vendors':
              next.vendorsCount = env?.pagination?.total ?? (Array.isArray(env?.data) ? env.data.length : 0);
              break;
            case 'expContracts': {
              const items = Array.isArray(env?.data) ? env.data : Array.isArray(env?.data?.items) ? env.data.items : [];
              next.expiringContracts = items.length;
              break;
            }
            default:
              break;
          }
        });
        setMetrics(next);
      } catch {
        if (active) setError('Không thể tải số liệu ca trực / nghiệp vụ phòng ban.');
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [
    canViewChecklists,
    canViewContracts,
    canViewHouseholds,
    canViewSecurityLogs,
    canViewShifts,
    canViewVehicles,
    canViewVendors,
    canViewVisitors,
    department,
  ]);

  const quickLinks =
    department === 'RECEPTION'
      ? [
          canViewVisitors && { to: '/security/visitors', label: 'Khách ra/vào' },
          canViewHouseholds && { to: '/households', label: 'Duyệt hộ khẩu' },
          canViewVehicles && { to: '/vehicles', label: 'Duyệt phương tiện' },
          canViewShifts && { to: '/operations/shifts', label: 'Bàn giao ca' },
        ]
      : department === 'OPERATIONS'
        ? [
            canViewShifts && { to: '/operations/shifts', label: 'Quản lý ca trực' },
            canViewChecklists && { to: '/operations/checklists', label: 'Checklist vận hành' },
            canViewVendors && { to: '/vendors', label: 'Nhà cung cấp' },
            canViewContracts && { to: '/contracts', label: 'Hợp đồng' },
          ]
        : [
            { to: '/emergency', label: 'Trung tâm khẩn cấp' },
            canViewVisitors && { to: '/security/visitors', label: 'Khách ra/vào' },
            canViewSecurityLogs && { to: '/security/patrols', label: 'Nhật ký tuần tra' },
            canViewShifts && { to: '/operations/shifts', label: 'Bàn giao ca' },
          ];

  const visibleLinks = quickLinks.filter(Boolean) as Array<{ to: string; label: string }>;

  return (
    <Card>
      <div className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              {DEPT_LABEL[department]}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Số liệu trực tiếp theo đúng quyền nghiệp vụ phòng ban {department}
            </p>
          </div>
          {visibleLinks.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {visibleLinks.map((lnk) => (
                <Link
                  key={lnk.to}
                  to={lnk.to}
                  className="inline-flex items-center min-h-[36px] px-3 rounded-xl bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-800 text-xs font-semibold transition"
                >
                  {lnk.label} →
                </Link>
              ))}
            </div>
          )}
        </div>
        {error && <AlertBanner type="warning" message={error} />}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {canViewVisitors && (
            <StatCard title="Khách đang trong tòa" value={metrics.visitorsInside} colorScheme="amber" />
          )}
          {canViewVisitors && (
            <StatCard title="Khách dự kiến đến" value={metrics.visitorsExpected} colorScheme="sky" />
          )}
          {canViewShifts && (
            <StatCard title="Ca trực đang theo dõi" value={metrics.shiftsCount} colorScheme="teal" />
          )}
          {department === 'SECURITY' && canViewSecurityLogs && (
            <StatCard title="Sự cố an ninh đã ghi" value={metrics.securityIncidents} colorScheme="rose" />
          )}
          {department !== 'SECURITY' && canViewShifts && (
            <StatCard title="Ca thiếu nhân sự" value={metrics.shiftsMissingStaff} colorScheme="rose" />
          )}
          {department === 'RECEPTION' && canViewHouseholds && (
            <StatCard title="Hộ khẩu chờ duyệt" value={metrics.pendingHouseholds} colorScheme="indigo" />
          )}
          {department === 'RECEPTION' && canViewVehicles && (
            <StatCard title="Phương tiện chờ duyệt" value={metrics.pendingVehicles} colorScheme="cyan" />
          )}
          {department === 'OPERATIONS' && canViewVendors && (
            <StatCard title="Nhà cung cấp đang hợp tác" value={metrics.vendorsCount} colorScheme="indigo" />
          )}
          {department === 'OPERATIONS' && canViewContracts && (
            <StatCard title="Hợp đồng sắp hết hạn" value={metrics.expiringContracts} colorScheme="amber" />
          )}
          {canViewChecklists && (
            <StatCard title="Checklist chờ thực hiện" value={metrics.checklistsPending} colorScheme="cyan" />
          )}
          {canViewShifts && (
            <StatCard title="Biên bản bàn giao ca" value={metrics.handoversCount} colorScheme="emerald" />
          )}
        </div>
      </div>
    </Card>
  );
};
