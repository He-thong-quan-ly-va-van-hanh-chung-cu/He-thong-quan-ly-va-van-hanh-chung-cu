import React, { useEffect, useState, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import {
  MediaResourceType,
  formatMediaWorkflowError,
  resolveDisplayMediaUrl,
} from '../../utils/mediaUpload';

export interface ImageLightboxProps {
  isOpen: boolean;
  src: string;
  alt: string;
  onClose: () => void;
}

/**
 * Hộp thoại phóng to ảnh toàn màn hình (Lightbox) dùng Portal.
 * Chặn phím Escape ở capture phase để không vô tình đóng Modal cha.
 */
export const ImageLightbox: React.FC<ImageLightboxProps> = ({ isOpen, src, alt, onClose }) => {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen || !src) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, src]);

  if (!isOpen || !src) return null;

  const lightboxNode = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={alt || 'Ảnh phóng to'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[9999] bg-slate-900/90 backdrop-blur-sm flex flex-col items-center justify-center p-4 gap-3"
    >
      <div className="w-full max-w-[92vw] flex items-center justify-between gap-4">
        <div className="text-slate-50 text-[15px] font-semibold truncate">
          {alt}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng ảnh phóng to"
          className="min-w-[44px] min-h-[44px] rounded-full border border-white/25 bg-slate-900/60 hover:bg-slate-800 text-white text-xl leading-none inline-flex items-center justify-center shrink-0 transition"
        >
          ×
        </button>
      </div>

      <div
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        className="flex items-center justify-center max-w-[92vw] max-h-[80vh] w-full"
      >
        <img
          src={src}
          alt={alt}
          className="max-w-[92vw] max-h-[80vh] object-contain rounded-lg shadow-2xl bg-slate-900"
        />
      </div>

      <div className="flex items-center justify-center gap-3 flex-wrap">
        <a
          href={src}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center min-h-[44px] sm:min-h-[36px] px-3.5 py-1.5 rounded-lg border border-white/30 bg-white/10 hover:bg-white/20 text-slate-50 text-[13px] font-semibold transition"
        >
          Mở trong thẻ mới
        </a>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center min-h-[44px] sm:min-h-[36px] px-4 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-900 text-[13px] font-semibold transition"
        >
          Đóng
        </button>
      </div>
    </div>
  );

  if (typeof document === 'undefined') {
    return lightboxNode;
  }

  return createPortal(lightboxNode, document.body);
};

export interface SecureMediaViewerProps {
  mediaUrl: string;
  alt: string;
  compact?: boolean;
  maxHeight?: string;
  onOpenPreview?: (resolvedUrl: string, resourceType: MediaResourceType) => void;
}

/**
 * Hiển thị an toàn ảnh/video từ Ticket/Material bằng Signed Access URL do Backend cấp
 * (`GET /api/media/access/:publicId`). Không hiển thị tài sản chưa xác nhận hay dùng raw URL authenticated.
 */
export const SecureMediaViewer: React.FC<SecureMediaViewerProps> = ({
  mediaUrl,
  alt,
  compact = false,
  maxHeight = '280px',
  onOpenPreview,
}) => {
  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [resourceType, setResourceType] = useState<MediaResourceType>('image');
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [reloadTick, setReloadTick] = useState<number>(0);
  const [lightboxOpen, setLightboxOpen] = useState<boolean>(false);
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadAccessUrl = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setErrorMsg('');
      setResolvedUrl('');
      setLightboxOpen(false);

      try {
        const result = await resolveDisplayMediaUrl(mediaUrl, {
          signal,
          apiClient: axiosClient,
          accessEndpointBuilder: API_ENDPOINTS.MEDIA.ACCESS,
        });
        if (!isMountedRef.current || signal?.aborted) return;
        setResolvedUrl(result.displayUrl);
        setResourceType(result.resourceType);
      } catch (err: unknown) {
        if (!isMountedRef.current || signal?.aborted) return;
        setErrorMsg(formatMediaWorkflowError(err, 'Không thể tải tệp đính kèm từ máy chủ.'));
      } finally {
        if (isMountedRef.current && !signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [mediaUrl]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadAccessUrl(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadAccessUrl, reloadTick]);

  const handleRetry = () => {
    setReloadTick((prev) => prev + 1);
  };

  if (loading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-500 text-[13px] ${
          compact ? 'px-3 py-2' : 'p-4'
        }`}
      >
        <span>Đang tải quyền xem tệp đính kèm...</span>
      </div>
    );
  }

  if (errorMsg || !resolvedUrl) {
    return (
      <div
        role="alert"
        className={`flex flex-col items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-[13px] ${
          compact ? 'px-3 py-2.5' : 'px-4 py-3.5'
        }`}
      >
        <span>{errorMsg || 'Không thể hiển thị tệp đính kèm.'}</span>
        <button
          type="button"
          onClick={handleRetry}
          className="min-h-[40px] sm:min-h-[36px] px-3 py-1 rounded-md border border-rose-300 bg-white hover:bg-rose-50 text-rose-800 font-semibold text-xs transition"
        >
          Thử tải lại
        </button>
      </div>
    );
  }

  if (resourceType === 'raw') {
    return (
      <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-lg border border-slate-300 bg-slate-50">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-slate-900 truncate">
            {alt || 'Tài liệu PDF đính kèm'}
          </div>
          <div className="text-xs text-slate-500">Tệp PDF được bảo vệ bằng liên kết ký hạn</div>
        </div>
        <a
          href={resolvedUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 inline-flex items-center min-h-[40px] sm:min-h-[34px] px-3.5 py-1.5 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-[13px] font-semibold transition"
        >
          Mở / Tải PDF
        </a>
      </div>
    );
  }

  if (resourceType === 'video') {
    if (compact) {
      return (
        <div className="flex items-center gap-2 flex-wrap">
          <video
            src={resolvedUrl}
            preload="metadata"
            controls
            aria-label={alt}
            onError={() => setErrorMsg('Không thể phát video đính kèm. Liên kết có thể đã hết hạn.')}
            className="w-[180px] max-h-[110px] rounded-lg border border-slate-300 bg-slate-900"
          />
          {onOpenPreview && (
            <button
              type="button"
              onClick={() => onOpenPreview(resolvedUrl, 'video')}
              className="min-h-[40px] sm:min-h-[36px] px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-900 text-xs font-semibold transition"
            >
              Phóng to video
            </button>
          )}
        </div>
      );
    }

    return (
      <div className="rounded-lg overflow-hidden border border-slate-200 bg-slate-900 flex justify-center">
        <video
          src={resolvedUrl}
          controls
          preload="metadata"
          aria-label={alt}
          onError={() => setErrorMsg('Không thể phát video đính kèm. Liên kết có thể đã hết hạn.')}
          className="max-w-full"
          style={{ maxHeight }}
        />
      </div>
    );
  }

  const handleImageClick = () => {
    if (onOpenPreview) {
      onOpenPreview(resolvedUrl, 'image');
    } else {
      setLightboxOpen(true);
    }
  };

  if (compact) {
    return (
      <>
        <button
          type="button"
          onClick={handleImageClick}
          title="Bấm để phóng to ảnh"
          aria-label={`Phóng to ${alt}`}
          className="w-[88px] h-[88px] rounded-lg overflow-hidden border border-slate-300 p-0 bg-slate-50 cursor-zoom-in inline-flex shrink-0"
        >
          <img
            src={resolvedUrl}
            alt={alt}
            onError={() => setErrorMsg('Không thể tải ảnh đính kèm. Vui lòng thử lại.')}
            className="w-full h-full object-cover"
          />
        </button>
        {!onOpenPreview && (
          <ImageLightbox
            isOpen={lightboxOpen}
            src={resolvedUrl}
            alt={alt}
            onClose={() => setLightboxOpen(false)}
          />
        )}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={handleImageClick}
        title="Bấm để phóng to ảnh"
        aria-label={`Phóng to ${alt}`}
        className="w-full relative p-0 cursor-zoom-in rounded-lg overflow-hidden border border-slate-200 bg-slate-900 flex items-center justify-center"
        style={{ maxHeight }}
      >
        <img
          src={resolvedUrl}
          alt={alt}
          onError={() => setErrorMsg('Không thể tải ảnh đính kèm. Vui lòng thử lại.')}
          className="max-w-full object-contain"
          style={{ maxHeight }}
        />
        <span
          aria-hidden="true"
          className="absolute right-2 bottom-2 px-2 py-0.5 rounded-full bg-slate-900/75 text-slate-50 text-[11px] font-semibold pointer-events-none"
        >
          Phóng to
        </span>
      </button>
      {!onOpenPreview && (
        <ImageLightbox
          isOpen={lightboxOpen}
          src={resolvedUrl}
          alt={alt}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </>
  );
};
