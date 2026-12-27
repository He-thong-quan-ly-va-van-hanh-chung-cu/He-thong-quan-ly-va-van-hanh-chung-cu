import React from 'react';
import { useOnlineStatus } from '../../utils/pwa';

export const OfflineBanner: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="alert"
      aria-live="assertive"
      data-testid="offline-banner"
      className="bg-amber-600 text-white px-4 py-2 text-xs sm:text-sm font-semibold flex flex-wrap items-center justify-center gap-2 text-center shadow-sm"
    >
      <span>Đang ngoại tuyến: Không thể gửi thao tác nghiệp vụ hoặc giao dịch tài chính cho tới khi kết nối lại máy chủ.</span>
    </div>
  );
};
