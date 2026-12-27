import React from 'react';
import {
  AlertBanner,
  Badge,
  Button,
  FormField,
  Modal,
  SecureMediaViewer,
} from '../../components/common';
import { TicketQuotesHistoryPanel } from '../../components/tickets/TicketQuotesHistoryPanel';
import { formatTicketCategoryLabel } from '../../constants/ticketCategories';
import {
  ConfirmedMediaAsset,
  MediaResourceType,
  PendingMediaConfirm,
  UploadStage,
  getTicketIncidentMediaUrls,
  validateMediaCandidateFile,
} from '../../utils/mediaUpload';
import { isSafeMediaUrl } from '../../utils/technicianTaskValidation';
import {
  PreviewMediaState,
  TechnicianTicketItem,
  formatTechnicianDateTime,
} from './types';
import { renderRatingStars, renderTicketStatusBadge } from './TechnicianTaskBadges';

interface AcceptTaskModalProps {
  ticket: TechnicianTicketItem | null;
  submitting: boolean;
  error: string;
  onClose: () => void;
  onConfirm: () => void;
}

export const AcceptTaskModal: React.FC<AcceptTaskModalProps> = ({
  ticket,
  submitting,
  error,
  onClose,
  onConfirm,
}) => (
  <Modal
    isOpen={Boolean(ticket)}
    onClose={() => { if (!submitting) onClose(); }}
    title="Xác Nhận Nhận Việc & Bắt Đầu Sửa Chữa"
    maxWidth="lg"
    footer={
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={submitting} onClick={onClose}>Hủy bỏ</Button>
        <Button variant="primary" isLoading={submitting} onClick={onConfirm}>
          {submitting ? 'Đang xử lý...' : 'Xác nhận bắt đầu sửa'}
        </Button>
      </div>
    }
  >
    {ticket && (
      <div className="space-y-3">
        <p className="text-sm text-slate-700 leading-relaxed">
          Bạn sắp nhận xử lý sự cố <strong>#{ticket.id}</strong> tại{' '}
          <strong>{ticket.room ? `Căn hộ P.${ticket.room.roomNumber}` : 'Khu vực chung'}</strong>.
        </p>
        <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-1">
          <div className="text-xs text-slate-500">Hạng mục: {formatTicketCategoryLabel(ticket.category)}</div>
          <div className="text-sm font-bold text-slate-900">{ticket.title || formatTicketCategoryLabel(ticket.category)}</div>
          <div className="text-xs sm:text-sm text-slate-600">Mô tả: {ticket.description}</div>
        </div>
        {error && <AlertBanner type="error" message={error} />}
      </div>
    )}
  </Modal>
);

interface MaterialsModalProps {
  ticket: TechnicianTicketItem | null;
  materialsInput: string;
  onChangeInput: (val: string) => void;
  submitting: boolean;
  error: string;
  onClose: () => void;
  onConfirm: () => void;
}

export const MaterialsModal: React.FC<MaterialsModalProps> = ({
  ticket,
  materialsInput,
  onChangeInput,
  submitting,
  error,
  onClose,
  onConfirm,
}) => (
  <Modal
    isOpen={Boolean(ticket)}
    onClose={() => { if (!submitting) onClose(); }}
    title={ticket ? `Kê Khai Vật Tư Thay Thế #${ticket.id}` : ''}
    maxWidth="lg"
    footer={
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={submitting} onClick={onClose}>Đóng</Button>
        <Button variant="primary" isLoading={submitting} onClick={onConfirm}>
          {submitting ? 'Đang lưu...' : 'Lưu kê khai vật tư'}
        </Button>
      </div>
    }
  >
    <div className="space-y-3">
      <p className="text-xs sm:text-sm text-slate-500">
        Kê khai chính xác danh mục linh kiện, vật tư đã sử dụng để làm căn cứ quyết toán và minh bạch với cư dân.
      </p>
      <FormField label="Danh mục vật tư thay thế" hint={`${materialsInput.length} / 2000 ký tự`}>
        <textarea
          className="w-full min-h-[120px] p-3 rounded-xl border border-slate-200 text-sm resize-y focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 outline-none"
          placeholder={'Ví dụ:\n- 01 bóng đèn LED Rạng Đông 18W\n- 02 cút nối ống nước phi 21\n- 01 cuộn băng tan'}
          value={materialsInput}
          onChange={(e) => onChangeInput(e.target.value)}
          maxLength={2000}
        />
      </FormField>
      {error && <AlertBanner type="error" message={error} />}
    </div>
  </Modal>
);

interface CompleteTaskModalProps {
  ticket: TechnicianTicketItem | null;
  materials: string;
  onChangeMaterials: (val: string) => void;
  fileInputRef: React.RefObject<HTMLInputElement>;
  selectedMediaFile: File | null;
  localPreviewUrl: string | null;
  localPreviewType: MediaResourceType;
  uploadStage: UploadStage;
  uploadProgress: number;
  uploadError: string;
  confirmedUploadAsset: ConfirmedMediaAsset | null;
  pendingUploadConfirm: PendingMediaConfirm | null;
  isUploadInProgress: boolean;
  submitting: boolean;
  completeError: string;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onCancelUpload: () => void;
  onRetryUpload: () => void;
  onClose: () => void;
  onConfirm: () => void;
}

export const CompleteTaskModal: React.FC<CompleteTaskModalProps> = ({
  ticket,
  materials,
  onChangeMaterials,
  fileInputRef,
  selectedMediaFile,
  localPreviewUrl,
  localPreviewType,
  uploadStage,
  uploadProgress,
  uploadError,
  confirmedUploadAsset,
  pendingUploadConfirm,
  isUploadInProgress,
  submitting,
  completeError,
  onFileChange,
  onCancelUpload,
  onRetryUpload,
  onClose,
  onConfirm,
}) => (
  <Modal
    isOpen={Boolean(ticket)}
    onClose={() => { if (!submitting) onClose(); }}
    title={ticket ? `Báo Hoàn Thành Công Việc #${ticket.id}` : ''}
    maxWidth="lg"
    footer={
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={submitting} onClick={onClose}>Hủy bỏ</Button>
        <Button
          variant="success"
          disabled={submitting || isUploadInProgress || uploadStage === 'error'}
          isLoading={submitting}
          onClick={onConfirm}
        >
          {submitting ? 'Đang cập nhật...' : 'Xác nhận hoàn thành'}
        </Button>
      </div>
    }
  >
    {ticket && (
      <div className="space-y-4">
        <p className="text-sm text-slate-700 leading-relaxed">
          Bạn xác nhận đã xử lý xong sự cố tại{' '}
          <strong>{ticket.room ? `Căn hộ P.${ticket.room.roomNumber}` : 'Khu vực chung'}</strong>. Phiếu sẽ được chuyển sang trạng thái <strong>Chờ nghiệm thu</strong>.
        </p>

        <FormField label="Rà soát danh mục vật tư thay thế (nếu có)" htmlFor="complete-materials-input">
          <textarea
            id="complete-materials-input"
            className="w-full min-h-[90px] p-3 rounded-xl border border-slate-200 text-sm resize-y focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 outline-none"
            placeholder="Ghi rõ danh mục linh kiện đã dùng (nếu chưa kê khai trước đó)..."
            value={materials}
            onChange={(e) => onChangeMaterials(e.target.value)}
            disabled={submitting}
            maxLength={2000}
          />
        </FormField>

        <FormField
          label="Tải ảnh / video nghiệm thu trực tiếp (tùy chọn)"
          htmlFor="complete-media-file-input"
          hint="Hỗ trợ ảnh JPG, PNG, WebP (tối đa 5 MB) hoặc video MP4, MOV (tối đa 20 MB). Tệp sẽ được tải trực tiếp lên Cloudinary qua chữ ký bảo mật và xác nhận với máy chủ trước khi hoàn thành."
        >
          {isSafeMediaUrl(ticket.completedMediaUrl) && !selectedMediaFile && (
            <div className="mb-2.5 p-2.5 bg-slate-50 rounded-xl border border-slate-200 space-y-1.5">
              <div className="text-xs font-semibold text-slate-600">
                Tệp nghiệm thu hiện đang lưu trên phiếu (có thể chọn tệp mới để thay thế):
              </div>
              <SecureMediaViewer mediaUrl={ticket.completedMediaUrl!} alt={`Ảnh nghiệm thu hiện có #${ticket.id}`} compact />
            </div>
          )}

          <input
            ref={fileInputRef}
            id="complete-media-file-input"
            type="file"
            accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime"
            disabled={submitting || isUploadInProgress}
            onChange={onFileChange}
            className="w-full min-h-[44px] p-2 border border-dashed border-slate-400 rounded-xl bg-slate-50 text-sm"
          />

          {selectedMediaFile && (
            <div
              className={`mt-2.5 p-3 rounded-xl border space-y-2 ${
                uploadStage === 'error'
                  ? 'border-rose-200 bg-rose-50'
                  : uploadStage === 'confirmed'
                    ? 'border-emerald-200 bg-emerald-50'
                    : 'border-slate-200 bg-slate-50'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900">
                  {selectedMediaFile.name} ({(selectedMediaFile.size / (1024 * 1024)).toFixed(2)} MB)
                </span>
                <Button size="sm" variant="secondary" disabled={submitting} onClick={onCancelUpload}>
                  {isUploadInProgress ? 'Hủy tải' : 'Xóa tệp'}
                </Button>
              </div>

              {localPreviewUrl && (
                <div className="max-h-40 overflow-hidden rounded-lg bg-slate-900 flex justify-center">
                  {localPreviewType === 'video' ? (
                    <video src={localPreviewUrl} controls className="max-w-full max-h-40" />
                  ) : (
                    <img src={localPreviewUrl} alt="Xem trước tệp nghiệm thu" className="max-w-full max-h-40 object-contain" />
                  )}
                </div>
              )}

              {isUploadInProgress && (
                <div role="status" aria-live="polite" className="space-y-1">
                  <div className="text-xs font-semibold text-sky-700">
                    {uploadStage === 'signing' && 'Đang xin chữ ký tải lên từ máy chủ...'}
                    {uploadStage === 'uploading' && `Đang tải trực tiếp lên Cloudinary... ${uploadProgress}%`}
                    {uploadStage === 'confirming' && 'Đang kiểm duyệt & xác nhận tài sản với máy chủ...'}
                  </div>
                  <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-sky-600 transition-all"
                      style={{ width: `${uploadStage === 'confirming' ? 100 : uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {uploadStage === 'confirmed' && confirmedUploadAsset && (
                <div className="text-xs font-semibold text-emerald-700">
                  Đã tải lên và xác nhận thành công ({confirmedUploadAsset.format.toUpperCase()},{' '}
                  {(confirmedUploadAsset.bytes / 1024).toFixed(0)} KB). Sẵn sàng gửi nghiệm thu.
                </div>
              )}

              {uploadStage === 'error' && uploadError && (
                <div role="alert" className="space-y-2">
                  <div className="text-xs font-semibold text-rose-800">{uploadError}</div>
                  {validateMediaCandidateFile(selectedMediaFile).isValid && (
                    <Button size="sm" variant="secondary" disabled={submitting} onClick={onRetryUpload}>
                      {pendingUploadConfirm ? 'Thử xác nhận lại' : 'Thử tải lên lại'}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
        </FormField>

        {completeError && <AlertBanner type="error" message={completeError} />}
      </div>
    )}
  </Modal>
);

interface TicketDetailModalProps {
  ticket: TechnicianTicketItem | null;
  onClose: () => void;
  onAccept: (ticket: TechnicianTicketItem) => void;
  onOpenMaterials: (ticket: TechnicianTicketItem) => void;
  onOpenComplete: (ticket: TechnicianTicketItem) => void;
  onPreviewMedia: (media: PreviewMediaState) => void;
}

export const TicketDetailModal: React.FC<TicketDetailModalProps> = ({
  ticket,
  onClose,
  onAccept,
  onOpenMaterials,
  onOpenComplete,
  onPreviewMedia,
}) => {
  const incidentMediaUrls = ticket ? getTicketIncidentMediaUrls(ticket) : [];

  return (
    <Modal
      isOpen={Boolean(ticket)}
      onClose={onClose}
      title={
        ticket
          ? `Hồ Sơ Sự Cố Kỹ Thuật #${ticket.id}${ticket.isDuplicate ? ' (Trùng 24h)' : ''}`
          : ''
      }
      maxWidth="2xl"
      footer={
        ticket ? (
          <div className="flex flex-wrap justify-end gap-2">
            {ticket.status === 'ASSIGNED' && (
              <Button variant="primary" onClick={() => onAccept(ticket)}>
                Bắt đầu sửa chữa (Nhận việc)
              </Button>
            )}
            {ticket.status === 'IN_PROGRESS' && (
              <>
                <Button variant="secondary" onClick={() => onOpenMaterials(ticket)}>
                  Kê khai vật tư
                </Button>
                <Button variant="success" onClick={() => onOpenComplete(ticket)}>
                  Báo hoàn thành việc
                </Button>
              </>
            )}
            {ticket.status === 'COMPLETED' && (
              <Button variant="secondary" onClick={() => onOpenMaterials(ticket)}>
                Cập nhật bổ sung vật tư
              </Button>
            )}
            <Button variant="secondary" onClick={onClose}>Đóng</Button>
          </div>
        ) : undefined
      }
    >
      {ticket && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="info">Phân loại: {formatTicketCategoryLabel(ticket.category)}</Badge>
              {ticket.isDuplicate && <Badge variant="danger">Trùng 24h</Badge>}
            </div>
            {renderTicketStatusBadge(ticket.status)}
          </div>

          <div className="space-y-1">
            <h3 className="text-lg font-bold text-slate-900">
              {ticket.title || formatTicketCategoryLabel(ticket.category)}
            </h3>
            <p className="text-sm text-slate-700 leading-relaxed">{ticket.description}</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
            <div>
              <div className="text-xs text-slate-500">Vị trí / Căn hộ</div>
              <div className="text-sm font-semibold text-slate-900">
                {ticket.room ? `P.${ticket.room.roomNumber} (Tầng ${ticket.room.floor || '?'})` : 'Khu vực chung'}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Người gửi báo hỏng</div>
              <div className="text-sm font-semibold text-slate-900">{ticket.resident?.fullName || 'Cư dân'}</div>
              {ticket.resident?.phone && (
                <a href={`tel:${ticket.resident.phone}`} className="text-xs text-sky-700 hover:underline">
                  {ticket.resident.phone}
                </a>
              )}
            </div>
            <div>
              <div className="text-xs text-slate-500">Thời gian tạo</div>
              <div className="text-xs sm:text-sm text-slate-700">{formatTechnicianDateTime(ticket.createdAt)}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Cập nhật lần cuối</div>
              <div className="text-xs sm:text-sm text-slate-700">{formatTechnicianDateTime(ticket.updatedAt)}</div>
            </div>
          </div>

          {ticket.materials && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-1">
              <div className="text-xs font-bold text-amber-900">Danh mục vật tư thay thế:</div>
              <p className="text-sm text-amber-950 whitespace-pre-wrap">{ticket.materials}</p>
            </div>
          )}

          {incidentMediaUrls.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-600">
                {incidentMediaUrls.length > 1
                  ? `Ảnh hiện trạng sự cố do cư dân gửi (${incidentMediaUrls.length} ảnh):`
                  : 'Ảnh hiện trạng sự cố do cư dân gửi:'}
              </div>
              <div className={`grid gap-2 ${incidentMediaUrls.length > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                {incidentMediaUrls.map((url, idx) => (
                  <SecureMediaViewer
                    key={`${ticket.id}-detail-media-${idx}-${url}`}
                    mediaUrl={url}
                    alt={`Hiện trạng sự cố #${ticket.id} (${idx + 1}/${incidentMediaUrls.length})`}
                    onOpenPreview={(resolvedUrl, resourceType) =>
                      onPreviewMedia({
                        url: resolvedUrl,
                        resourceType,
                        title: `Ảnh hiện trạng sự cố #${ticket.id} (${idx + 1}/${incidentMediaUrls.length})`,
                      })
                    }
                  />
                ))}
              </div>
            </div>
          )}

          {isSafeMediaUrl(ticket.completedMediaUrl) && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-emerald-700">Tệp nghiệm thu sau sửa chữa:</div>
              <SecureMediaViewer
                mediaUrl={ticket.completedMediaUrl!}
                alt={`Nghiệm thu sửa chữa #${ticket.id}`}
                onOpenPreview={(resolvedUrl, resourceType) =>
                  onPreviewMedia({
                    url: resolvedUrl,
                    resourceType,
                    title: `Tệp nghiệm thu sửa chữa #${ticket.id}`,
                  })
                }
              />
            </div>
          )}

          {ticket.rating && (
            <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">Đánh giá nghiệm thu:</span>
                {renderRatingStars(ticket.rating)}
              </div>
              {ticket.ratingComment && <p className="text-sm text-slate-700">&ldquo;{ticket.ratingComment}&rdquo;</p>}
            </div>
          )}

          {ticket.status === 'COMPLETED' && (
            <AlertBanner type="success" message="Đã báo xong việc. Đang chờ cư dân nghiệm thu chất lượng." />
          )}
          {ticket.status === 'CLOSED' && (
            <AlertBanner type="info" message="Phiếu đã đóng hoàn tất và lưu trữ hồ sơ." />
          )}
          {ticket.status === 'CANCELLED' && (
            <AlertBanner type="warning" message="Phiếu đã bị hủy (CANCELLED), không cần thi công." />
          )}

          <TicketQuotesHistoryPanel
            ticketId={ticket.id}
            ticketType={ticket.ticketType ?? 'BUILDING_MAINTENANCE'}
            ticketStatus={ticket.status}
          />
        </div>
      )}
    </Modal>
  );
};

interface MediaPreviewModalProps {
  previewMedia: PreviewMediaState | null;
  onClose: () => void;
}

export const MediaPreviewModal: React.FC<MediaPreviewModalProps> = ({ previewMedia, onClose }) => (
  <Modal
    isOpen={Boolean(previewMedia)}
    onClose={onClose}
    title={previewMedia?.title || 'Xem tệp đa phương tiện'}
    maxWidth="5xl"
    footer={
      previewMedia ? (
        <div className="flex flex-wrap justify-end gap-2">
          <a
            href={previewMedia.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center min-h-[40px] px-4 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Mở trong thẻ mới
          </a>
          <Button variant="primary" onClick={onClose}>Đóng</Button>
        </div>
      ) : undefined
    }
  >
    {previewMedia && (
      <div className="flex justify-center">
        {previewMedia.resourceType === 'video' ? (
          <video
            src={previewMedia.url}
            controls
            autoPlay={false}
            className="max-w-full max-h-[75vh] rounded-xl border border-slate-200 bg-slate-900"
          />
        ) : (
          <img
            src={previewMedia.url}
            alt={previewMedia.title}
            className="max-w-full max-h-[75vh] object-contain rounded-xl border border-slate-200"
          />
        )}
      </div>
    )}
  </Modal>
);
