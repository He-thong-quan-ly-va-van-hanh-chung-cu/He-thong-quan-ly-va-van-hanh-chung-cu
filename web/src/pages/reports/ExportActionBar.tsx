import React, { useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { Button, AlertBanner } from '../../components/common';

export type ReportExportType =
  | 'financial'
  | 'debt-aging'
  | 'tickets'
  | 'operations'
  | 'assets'
  | 'inventory'
  | 'security';

export interface ExportActionBarProps {
  reportType: ReportExportType;
  filters: Record<string, string | number | undefined>;
  canExport: boolean;
  onJobCreated?: () => void;
}

export const ExportActionBar: React.FC<ExportActionBarProps> = ({
  reportType,
  filters,
  canExport,
  onJobCreated,
}) => {
  const [exporting, setExporting] = useState<'csv' | 'xlsx' | 'async' | null>(null);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  if (!canExport) return null;

  const triggerDownload = async (format: 'csv' | 'xlsx') => {
    setExporting(format);
    setMsg(null);
    try {
      const cleanFilters: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined && v !== '') cleanFilters[k] = v;
      }

      const res = await axiosClient.post(
        API_ENDPOINTS.REPORTS.EXPORT,
        { reportType, format, filters: cleanFilters },
        { responseType: 'blob' }
      );

      // axiosClient interceptor may unwrap response.data directly or return AxiosResponse
      const blobData = res instanceof Blob ? res : (res as unknown as { data?: Blob })?.data;
      if (blobData instanceof Blob) {
        if (blobData.type.includes('application/json')) {
          const parsed = JSON.parse(await blobData.text());
          if (parsed?.data?.jobCode) {
            setMsg({
              type: 'success',
              text: `Tác vụ xuất lớn đã tạo (${parsed.data.jobCode}). Sẵn sàng tải trong mục lịch sử xuất.`,
            });
            onJobCreated?.();
            return;
          }
          setMsg({ type: 'error', text: parsed?.message || 'Không thể xuất báo cáo.' });
          return;
        }
        const url = window.URL.createObjectURL(blobData);
        const a = document.createElement('a');
        a.href = url;
        a.download = `report-${reportType}-${new Date().toISOString().slice(0, 10)}.${format}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
        setMsg({ type: 'success', text: `Đã xuất ${format.toUpperCase()} thành công và ghi AuditLog.` });
      }
    } catch (err: unknown) {
      const errObj = err as { message?: string };
      setMsg({ type: 'error', text: errObj?.message || 'Xuất báo cáo thất bại (kiểm tra quyền truy cập).' });
    } finally {
      setExporting(null);
    }
  };

  const triggerAsyncExport = async () => {
    setExporting('async');
    setMsg(null);
    try {
      const cleanFilters: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined && v !== '') cleanFilters[k] = v;
      }
      const res = (await axiosClient.post(API_ENDPOINTS.REPORTS.EXPORT, {
        reportType,
        format: 'xlsx',
        mode: 'async',
        filters: cleanFilters,
      })) as unknown as { data?: { jobCode?: string }; message?: string };
      const code = res?.data?.jobCode;
      setMsg({
        type: 'success',
        text: code
          ? `Đã tạo tác vụ xuất nền (${code}). Theo dõi trạng thái ở bảng Tác vụ xuất dữ liệu bên dưới.`
          : res?.message || 'Đã tạo tác vụ xuất nền thành công.',
      });
      onJobCreated?.();
    } catch (err: unknown) {
      const errObj = err as { message?: string };
      setMsg({ type: 'error', text: errObj?.message || 'Tạo tác vụ xuất nền thất bại.' });
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          isLoading={exporting === 'csv'}
          disabled={exporting !== null}
          onClick={() => void triggerDownload('csv')}
        >
          Xuất CSV an toàn
        </Button>
        <Button
          size="sm"
          variant="primary"
          isLoading={exporting === 'xlsx'}
          disabled={exporting !== null}
          onClick={() => void triggerDownload('xlsx')}
        >
          Xuất XLSX an toàn
        </Button>
        <Button
          size="sm"
          variant="secondary"
          isLoading={exporting === 'async'}
          disabled={exporting !== null}
          onClick={() => void triggerAsyncExport()}
        >
          Xuất nền (Async)
        </Button>
      </div>
      {msg && (
        <AlertBanner type={msg.type} message={msg.text} onClose={() => setMsg(null)} />
      )}
    </div>
  );
};
