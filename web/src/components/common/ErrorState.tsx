import React from 'react';
import { Button } from './Button';

export interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}

export const ErrorState: React.FC<ErrorStateProps> = ({
  title = 'Không thể tải dữ liệu',
  message,
  onRetry,
  retryLabel = 'Thử lại',
  className = '',
}) => (
  <div
    role="alert"
    className={`rounded-xl border border-rose-200 bg-rose-50/80 p-5 text-center space-y-2.5 ${className}`}
  >
    <div className="text-sm font-bold text-rose-900">{title}</div>
    <p className="text-xs sm:text-sm text-rose-700 max-w-xl mx-auto">{message}</p>
    {onRetry && (
      <div className="pt-1">
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {retryLabel}
        </Button>
      </div>
    )}
  </div>
);
