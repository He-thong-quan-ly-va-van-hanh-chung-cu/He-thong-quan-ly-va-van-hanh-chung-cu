import React, { useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import {
  AlertBanner,
  Badge,
  Button,
  LoadingSpinner,
  Modal,
  SecureMediaViewer,
} from '../../components/common';
import { TicketQuotesHistoryPanel } from '../../components/tickets/TicketQuotesHistoryPanel';
import { formatTicketCategoryLabel } from '../../constants/ticketCategories';
import { getTicketIncidentMediaUrls } from '../../utils/mediaUpload';
import {
  TechnicianUser,
  TicketItem,
  TicketPriorityValue,
  TicketStatusType,
  TicketTypeValue,
  isSafeMediaUrl,
} from './types';

// =========================================================================
// 1. MODAL PHÂN CÔNG THỢ KỸ THUẬT (TECHNICIAN ASSIGNMENT)
// =========================================================================

interface AssignTechnicianModalProps {
  isOpen: boolean;
  ticket: TicketItem | null;
  technicians: TechnicianUser[];
  loadingTechnicians: boolean;
  selectedTechnicianId: string;
  onChangeTechnicianId: (id: string) => void;
  submitting: boolean;
  success: string;
  error: string;
  onClose: () => void;
  onConfirm: () => void;
}

export const AssignTechnicianModal: React.FC<AssignTechnicianModalProps> = ({
  isOpen,
  ticket,
  technicians,
  loadingTechnicians,
  selectedTechnicianId,
  onChangeTechnicianId,
  submitting,
  success,
  error,
  onClose,
  onConfirm,
}) => {
  if (!isOpen || !ticket) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title={`Phân Công Thợ - Phiếu #${ticket.id}`}
    >
      <div className="flex flex-col gap-4">
        {success && <AlertBanner type="success" message={success} />}
        {error && <AlertBanner type="error" message={error} />}

        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-sm space-y-1">
          <div className="font-semibold text-slate-900">
            Hạng mục: {formatTicketCategoryLabel(ticket.category)}
          </div>
          <div className="text-slate-600">
            Căn hộ:{' '}
            {ticket.room?.roomNumber ? `Phòng ${ticket.room.roomNumber}` : 'Khu vực chung'}
          </div>
          <div className="text-slate-600">
            Nội dung: {ticket.description}
          </div>
          {ticket.isDuplicate && (
            <div className="pt-1.5">
              <Badge variant="warning">
                Phiếu được hệ thống ghi nhận trùng lặp trong 24h
              </Badge>
            </div>
          )}
        </div>

        <div>
          <label className="block text-sm font-semibold text-slate-900 mb-1.5">
            Chọn Thợ kỹ thuật tiếp nhận xử lý <span className="text-rose-500" aria-hidden="true">*</span>
          </label>

          {loadingTechnicians ? (
            <div className="py-3 flex items-center gap-2">
              <LoadingSpinner size="sm" />
              <span className="text-sm text-slate-500">
                Đang nạp danh sách thợ...
              </span>
            </div>
          ) : (
            <select
              value={selectedTechnicianId}
              onChange={(e) => onChangeTechnicianId(e.target.value)}
              disabled={submitting}
              className="w-full px-3 py-2.5 min-h-[44px] sm:min-h-[40px] text-sm rounded-xl border border-slate-200 bg-white text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 outline-none"
            >
              <option value="">-- Vui lòng chọn thợ kỹ thuật --</option>
              {technicians
                .filter((tech) => tech.isActive !== false)
                .map((tech) => (
                  <option key={tech.id} value={String(tech.id)}>
                    {tech.fullName} ({tech.username}) {tech.phone ? `- ${tech.phone}` : ''}
                  </option>
                ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-2.5 pt-3 border-t border-slate-200">
          <Button variant="secondary" disabled={submitting} onClick={onClose}>
            Hủy bỏ
          </Button>
          <Button variant="primary" isLoading={submitting} onClick={onConfirm}>
            Xác nhận phân công
          </Button>
        </div>
      </div>
    </Modal>
  );
};

// =========================================================================
// 2. MODAL CHI TIẾT PHIẾU SỰ CỐ KỸ THUẬT (TICKET DETAILS VIEW)
// =========================================================================

interface DispatchDetailModalProps {
  isOpen: boolean;
  ticket: TicketItem | null;
  renderStatusBadge: (status: TicketStatusType) => React.ReactNode;
  onClose: () => void;
  onAssign: (ticket: TicketItem) => void;
  onUpdated?: () => void;
}

export const DispatchDetailModal: React.FC<DispatchDetailModalProps> = ({
  isOpen,
  ticket,
  renderStatusBadge,
  onClose,
  onAssign,
  onUpdated,
}) => {
  const { hasPermission } = useAuth();
  const canAssign = hasPermission('tickets.assign');

  const [editType, setEditType] = useState<TicketTypeValue>('BUILDING_MAINTENANCE');
  const [editPriority, setEditPriority] = useState<TicketPriorityValue>('MEDIUM');
  const [classifying, setClassifying] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [modalNotice, setModalNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!ticket) return;
    setEditType(ticket.ticketType ?? 'BUILDING_MAINTENANCE');
    setEditPriority(ticket.priority ?? 'MEDIUM');
    setCancelReason('');
    setModalNotice(null);
  }, [ticket]);

  if (!isOpen || !ticket) return null;
  const incidentMediaUrls = getTicketIncidentMediaUrls(ticket);
  const isClosedOrCancelled = ticket.status === 'CLOSED' || ticket.status === 'CANCELLED';

  const handleSaveClassification = async () => {
    if (classifying) return;
    setClassifying(true);
    setModalNotice(null);
    try {
      await axiosClient.patch(API_ENDPOINTS.TICKETS.CLASSIFICATION(ticket.id), {
        ticketType: editType,
        priority: editPriority,
      });
      setModalNotice({ type: 'success', text: 'Đã cập nhật phân loại & hạn SLA.' });
      onUpdated?.();
    } catch (err: unknown) {
      setModalNotice({
        type: 'error',
        text: (err as { message?: string })?.message || 'Không thể cập nhật phân loại.',
      });
    } finally {
      setClassifying(false);
    }
  };

  const handleCancelTicket = async () => {
    if (cancelling) return;
    if (ticket.status === 'IN_PROGRESS' && cancelReason.trim().length < 5) {
      setModalNotice({ type: 'error', text: 'Hủy phiếu đang xử lý cần nhập lý do tối thiểu 5 ký tự.' });
      return;
    }
    setCancelling(true);
    setModalNotice(null);
    try {
      await axiosClient.post(API_ENDPOINTS.TICKETS.CANCEL(ticket.id), {
        reason: cancelReason.trim() || 'Ban quản lý hủy phiếu từ bảng điều phối.',
      });
      setModalNotice({ type: 'success', text: 'Đã hủy phiếu (CANCELLED).' });
      onUpdated?.();
      onClose();
    } catch (err: unknown) {
      setModalNotice({
        type: 'error',
        text: (err as { message?: string })?.message || 'Không thể hủy phiếu.',
      });
    } finally {
      setCancelling(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Chi Tiết Sự Cố #${ticket.id} - ${formatTicketCategoryLabel(ticket.category)}`}
    >
      <div className="flex flex-col gap-4 max-h-[75vh] overflow-y-auto pr-0.5">
        {modalNotice && (
          <AlertBanner
            type={modalNotice.type}
            message={modalNotice.text}
            onClose={() => setModalNotice(null)}
          />
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div>
            <span className="text-slate-500 block text-xs">
              Trạng thái hiện tại:
            </span>
            <div className="mt-1">{renderStatusBadge(ticket.status)}</div>
          </div>
          <div>
            <span className="text-slate-500 block text-xs">
              Thời gian gửi:
            </span>
            <span className="font-semibold text-slate-900">
              {new Date(ticket.createdAt).toLocaleString('vi-VN')}
            </span>
          </div>
          <div>
            <span className="text-slate-500 block text-xs">
              Căn hộ:
            </span>
            <span className="font-semibold text-slate-900">
              {ticket.room?.roomNumber
                ? `Phòng ${ticket.room.roomNumber} (Tầng ${ticket.room.floor || 'Chưa rõ'})`
                : 'Khu vực chung'}
            </span>
          </div>
          <div>
            <span className="text-slate-500 block text-xs">
              Người báo hỏng:
            </span>
            <span className="font-semibold text-slate-900">
              {ticket.resident?.fullName || `Cư dân #${ticket.residentId}`}
            </span>
            {ticket.resident?.phone && (
              <span className="block text-xs text-slate-500 tabular-nums">
                SĐT: {ticket.resident.phone}
              </span>
            )}
          </div>
        </div>

        {ticket.isDuplicate && (
          <AlertBanner
            type="warning"
            message="Hệ thống đã nhận diện được sự cố tương tự cùng căn hộ và hạng mục đã được báo trong vòng 24h qua."
          />
        )}

        <div>
          <span className="text-slate-500 block text-xs mb-1">
            Tiêu đề & Nội dung mô tả sự cố:
          </span>
          {ticket.title && (
            <div className="font-bold text-slate-900 mb-1">
              {ticket.title}
            </div>
          )}
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-sm whitespace-pre-wrap">
            {ticket.description}
          </div>
        </div>

        <div>
          <span className="text-slate-500 block text-xs mb-1">
            Thợ kỹ thuật tiếp nhận:
          </span>
          {ticket.technician ? (
            <div className="px-3 py-2.5 rounded-xl bg-blue-50/70 border border-blue-200 flex flex-wrap justify-between items-center gap-2">
              <div>
                <div className="font-semibold text-slate-900">
                  {ticket.technician.fullName}
                </div>
                {ticket.technician.phone && (
                  <div className="text-xs text-slate-600 tabular-nums">
                    SĐT: {ticket.technician.phone}
                  </div>
                )}
              </div>
              {ticket.status !== 'COMPLETED' && ticket.status !== 'CLOSED' && ticket.status !== 'CANCELLED' && canAssign && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    onClose();
                    onAssign(ticket);
                  }}
                >
                  Đổi thợ
                </Button>
              )}
            </div>
          ) : (
            <div className="px-3 py-2.5 rounded-xl bg-slate-50 border border-dashed border-slate-300 flex flex-wrap justify-between items-center gap-2">
              <span className="text-sm text-slate-500">
                Chưa phân công thợ kỹ thuật.
              </span>
              {ticket.status !== 'COMPLETED' && ticket.status !== 'CLOSED' && ticket.status !== 'CANCELLED' && canAssign && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    onClose();
                    onAssign(ticket);
                  }}
                >
                  Phân công ngay
                </Button>
              )}
            </div>
          )}
        </div>

        {incidentMediaUrls.length > 0 && (
          <div>
            <span className="text-slate-500 block text-xs mb-1.5">
              {incidentMediaUrls.length > 1
                ? `Ảnh hiện trường sự cố do cư dân gửi (${incidentMediaUrls.length} ảnh):`
                : 'Ảnh hiện trường sự cố do cư dân gửi:'}
            </span>
            <div className="flex flex-wrap gap-2">
              {incidentMediaUrls.map((url, idx) => (
                <SecureMediaViewer
                  key={`${ticket.id}-incident-${idx}-${url}`}
                  mediaUrl={url}
                  alt={`Hiện trường sự cố #${ticket.id} (${idx + 1}/${incidentMediaUrls.length})`}
                  compact={incidentMediaUrls.length > 1}
                />
              ))}
            </div>
          </div>
        )}

        {isSafeMediaUrl(ticket.completedMediaUrl) && (
          <div>
            <span className="text-slate-500 block text-xs mb-1.5">
              Tệp nghiệm thu sau sửa chữa:
            </span>
            <SecureMediaViewer
              mediaUrl={ticket.completedMediaUrl!}
              alt={`Nghiệm thu sự cố #${ticket.id}`}
            />
          </div>
        )}

        {canAssign && !isClosedOrCancelled && (
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex flex-col gap-2.5">
            <div className="text-xs font-bold text-slate-900">
              Phân loại & SLA / Hủy phiếu
            </div>
            <div className="flex flex-wrap gap-2 items-center">
              <select
                aria-label="Loại yêu cầu"
                value={editType}
                onChange={(e) => setEditType(e.target.value as TicketTypeValue)}
                className="px-2.5 py-1.5 min-h-[40px] sm:min-h-[34px] text-xs rounded-lg border border-slate-200 bg-white text-slate-900"
              >
                <option value="BUILDING_MAINTENANCE">Sự cố chung cư (Loại A)</option>
                <option value="PAID_REPAIR">Sửa chữa có phí (Loại B)</option>
              </select>
              <select
                aria-label="Mức độ ưu tiên"
                value={editPriority}
                onChange={(e) => setEditPriority(e.target.value as TicketPriorityValue)}
                className="px-2.5 py-1.5 min-h-[40px] sm:min-h-[34px] text-xs rounded-lg border border-slate-200 bg-white text-slate-900"
              >
                <option value="LOW">Ưu tiên Thấp</option>
                <option value="MEDIUM">Ưu tiên Trung bình</option>
                <option value="HIGH">Ưu tiên Cao</option>
                <option value="URGENT">Khẩn cấp</option>
              </select>
              <Button variant="secondary" size="sm" isLoading={classifying} onClick={() => void handleSaveClassification()}>
                Lưu phân loại
              </Button>
            </div>
            {ticket.status !== 'COMPLETED' && (
              <div className="flex flex-wrap gap-2 items-center">
                <input
                  type="text"
                  aria-label="Lý do hủy phiếu"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Lý do hủy phiếu (bắt buộc >= 5 ký tự nếu đang sửa)..."
                  className="flex-1 min-w-[180px] px-2.5 py-1.5 min-h-[40px] sm:min-h-[34px] text-xs rounded-lg border border-slate-200 bg-white text-slate-900"
                />
                <Button variant="danger" size="sm" isLoading={cancelling} onClick={() => void handleCancelTicket()}>
                  Hủy phiếu
                </Button>
              </div>
            )}
          </div>
        )}

        <TicketQuotesHistoryPanel
          ticketId={ticket.id}
          ticketType={ticket.ticketType ?? 'BUILDING_MAINTENANCE'}
          ticketStatus={ticket.status}
          onChanged={onUpdated}
        />

        <div className="flex justify-end pt-2">
          <Button variant="secondary" onClick={onClose}>
            Đóng
          </Button>
        </div>
      </div>
    </Modal>
  );
};
