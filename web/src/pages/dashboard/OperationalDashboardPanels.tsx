import React, { useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { ApiEnvelope } from '../../utils/auth';
import { AlertBanner, Card, StatCard } from '../../components/common';

interface OperationalDashboardPanelsProps {
  department: 'SECURITY' | 'OPERATIONS' | 'RECEPTION';
}

export const OperationalDashboardPanels: React.FC<OperationalDashboardPanelsProps> = ({ department }) => {
  const [visitorsInside, setVisitorsInside] = useState(0);
  const [visitorsExpected, setVisitorsExpected] = useState(0);
  const [shiftsCount, setShiftsCount] = useState(0);
  const [shiftsMissingStaff, setShiftsMissingStaff] = useState(0);
  const [checklistsPending, setChecklistsPending] = useState(0);
  const [securityIncidents, setSecurityIncidents] = useState(0);
  const [handoversCount, setHandoversCount] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const load = async () => {
      setError('');
      try {
        const tasks: Array<Promise<any>> = [
          axiosClient.get(API_ENDPOINTS.VISITORS.CURRENTLY_INSIDE),
          axiosClient.get(`${API_ENDPOINTS.VISITORS.LIST}?status=EXPECTED&limit=1`),
          axiosClient.get(`${API_ENDPOINTS.SHIFTS.LIST}?limit=50`),
          axiosClient.get(`${API_ENDPOINTS.CHECKLISTS.RUNS}?status=SCHEDULED&limit=1`),
          axiosClient.get(`${API_ENDPOINTS.SHIFTS.HANDOVERS}?limit=1`),
        ];
        if (department === 'SECURITY') {
          tasks.push(axiosClient.get(`${API_ENDPOINTS.SECURITY_LOGS.LIST}?eventType=INCIDENT_REPORTED&limit=1`));
        }
        const results = await Promise.allSettled(tasks);
        if (!active) return;

        const rInside = results[0];
        if (rInside.status === 'fulfilled') {
          const env = rInside.value as ApiEnvelope<any[]>;
          setVisitorsInside(Array.isArray(env?.data) ? env.data.length : 0);
        }
        const rExp = results[1];
        if (rExp.status === 'fulfilled') {
          setVisitorsExpected((rExp.value as ApiEnvelope<any>)?.pagination?.total ?? 0);
        }
        const rShifts = results[2];
        if (rShifts.status === 'fulfilled') {
          const list = ((rShifts.value as ApiEnvelope<any[]>)?.data || []) as any[];
          setShiftsCount(list.length);
          setShiftsMissingStaff(list.filter((s) => s.status !== 'CANCELLED' && (s.assignments || []).length === 0).length);
        }
        const rChk = results[3];
        if (rChk.status === 'fulfilled') {
          setChecklistsPending((rChk.value as ApiEnvelope<any>)?.pagination?.total ?? 0);
        }
        const rHo = results[4];
        if (rHo.status === 'fulfilled') {
          setHandoversCount((rHo.value as ApiEnvelope<any>)?.pagination?.total ?? 0);
        }
        if (department === 'SECURITY' && results[5]?.status === 'fulfilled') {
          setSecurityIncidents((results[5].value as ApiEnvelope<any>)?.pagination?.total ?? 0);
        }
      } catch {
        if (active) setError('Không thể tải số liệu ca trực/an ninh.');
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [department]);

  return (
    <Card>
      <div className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Tổng quan ca trực, checklist & an ninh
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">Phòng ban: {department}</p>
          </div>
        </div>
        {error && <AlertBanner type="warning" message={error} />}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          <StatCard title="Khách đang trong tòa" value={visitorsInside} colorScheme="amber" />
          <StatCard title="Khách dự kiến đến" value={visitorsExpected} colorScheme="sky" />
          <StatCard title="Ca trực đang theo dõi" value={shiftsCount} colorScheme="indigo" />
          <StatCard
            title={department === 'SECURITY' ? 'Sự cố an ninh đã ghi' : 'Ca thiếu nhân sự'}
            value={department === 'SECURITY' ? securityIncidents : shiftsMissingStaff}
            colorScheme="rose"
          />
          <StatCard title="Checklist chờ thực hiện" value={checklistsPending} colorScheme="cyan" />
          <StatCard title="Biên bản bàn giao ca" value={handoversCount} colorScheme="emerald" />
        </div>
      </div>
    </Card>
  );
};
