import React from 'react';
import { AlertBanner, Badge, Button, FormField, Modal } from '../../components/common';
import { NotificationItem, RoomOption, TECHNICIAN_NOTIFICATION_TARGET } from './types';

interface CreateAnnouncementModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  title: string;
  onChangeTitle: (value: string) => void;
  scope: 'ALL' | 'ROOM' | 'TECHNICIAN';
  onChangeScope: (value: 'ALL' | 'ROOM' | 'TECHNICIAN') => void;
  targetRoom: string;
  onChangeTargetRoom: (value: string) => void;
  content: string;
  onChangeContent: (value: string) => void;
  availableRooms: RoomOption[];
  roomsTruncationWarning: string;
  submitting: boolean;
  error: string;
}

export const CreateAnnouncementModal: React.FC<CreateAnnouncementModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  title,
  onChangeTitle,
  scope,
  onChangeScope,
  targetRoom,
  onChangeTargetRoom,
  content,
  onChangeContent,
  availableRooms,
  roomsTruncationWarning,
  submitting,
  error,
}) => (
  <Modal
    isOpen={isOpen}
    onClose={() => { if (!submitting) onClose(); }}
    title="Soạn & Phát Hành Thông Báo Mới"
    maxWidth="lg"
    footer={
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={submitting} onClick={onClose}>
          Hủy bỏ
        </Button>
        <Button type="submit" form="create-announcement-form" variant="primary" isLoading={submitting}>
          {submitting ? 'Đang phát hành...' : 'Xác nhận phát thông báo'}
        </Button>
      </div>
    }
  >
    <form id="create-announcement-form" onSubmit={onSubmit} className="space-y-4">
      <FormField
        label="Tiêu đề thông báo"
        required
        hint={`${title.length} / 200 ký tự (Tối thiểu 3 ký tự)`}
      >
        <input
          type="text"
          className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/20 outline-none"
          placeholder="Ví dụ: Lịch bảo dưỡng định kỳ hệ thống thang máy Tháp A..."
          value={title}
          onChange={(e) => onChangeTitle(e.target.value)}
          maxLength={200}
          required
        />
      </FormField>

      <FormField label="Phạm vi người nhận" required>
        <div className="flex flex-wrap gap-3 text-sm text-slate-800">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input type="radio" name="scope" checked={scope === 'ALL'} onChange={() => onChangeScope('ALL')} />
            Toàn bộ cư dân tòa nhà
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input type="radio" name="scope" checked={scope === 'ROOM'} onChange={() => onChangeScope('ROOM')} />
            Gửi riêng 1 căn hộ cụ thể
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input type="radio" name="scope" checked={scope === 'TECHNICIAN'} onChange={() => onChangeScope('TECHNICIAN')} />
            Gửi riêng Ban Kỹ Thuật (BKT)
          </label>
        </div>
      </FormField>

      {scope === 'ROOM' && (
        <FormField label="Chọn hoặc nhập số căn hộ" required>
          {roomsTruncationWarning && (
            <AlertBanner type="warning" message={roomsTruncationWarning} className="mb-2" />
          )}
          {availableRooms.length > 0 ? (
            <select
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/20 outline-none"
              value={targetRoom}
              onChange={(e) => onChangeTargetRoom(e.target.value)}
              required
            >
              <option value="">-- Chọn căn hộ đích --</option>
              {availableRooms.map((r) => (
                <option key={r.id} value={r.roomNumber}>
                  Phòng {r.roomNumber} {r.floor ? `(Tầng ${r.floor})` : ''}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/20 outline-none"
              placeholder="Nhập chính xác số phòng, ví dụ: 101, A-302..."
              value={targetRoom}
              onChange={(e) => onChangeTargetRoom(e.target.value)}
              required
            />
          )}
        </FormField>
      )}

      <FormField
        label="Nội dung thông báo chi tiết"
        required
        hint={`${content.length} / 5000 ký tự (Tối thiểu 5 ký tự)`}
      >
        <textarea
          className="w-full min-h-[140px] p-3.5 rounded-xl border border-slate-200 text-sm resize-y focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/20 outline-none"
          placeholder={
            scope === 'TECHNICIAN'
              ? 'Nhập nội dung thông báo chỉ đạo, lịch trực hoặc lưu ý dành riêng cho Ban Kỹ Thuật...'
              : 'Nhập nội dung thông báo đầy đủ, rõ ràng cho cư dân...'
          }
          value={content}
          onChange={(e) => onChangeContent(e.target.value)}
          maxLength={5000}
          required
        />
      </FormField>

      {error && <AlertBanner type="error" message={error} />}
    </form>
  </Modal>
);

interface AnnouncementDetailModalProps {
  item: NotificationItem | null;
  formatDateTime: (iso?: string | null) => string;
  onClose: () => void;
}

export const AnnouncementDetailModal: React.FC<AnnouncementDetailModalProps> = ({
  item,
  formatDateTime,
  onClose,
}) => (
  <Modal
    isOpen={Boolean(item)}
    onClose={onClose}
    title="Chi Tiết Thông Báo Tòa Nhà"
    maxWidth="lg"
    footer={<Button variant="primary" onClick={onClose}>Đóng</Button>}
  >
    {item && (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {(item.targetScope === 'DEPARTMENT' && item.targetDepartment === 'TECHNICAL') ||
            item.targetRoom === TECHNICIAN_NOTIFICATION_TARGET ? (
              <Badge variant="success">Gửi riêng: Bộ phận Kỹ Thuật</Badge>
            ) : item.targetScope === 'MULTI' ? (
              <Badge variant="violet">Nhóm nội bộ ({item.entityType || 'MULTI'})</Badge>
            ) : item.targetRoom ? (
              <Badge variant="info">Gửi riêng: Căn hộ P.{item.targetRoom}</Badge>
            ) : (
              <Badge variant="cyan">Thông báo chung toàn tòa nhà</Badge>
            )}
          </div>
          <span className="text-xs text-slate-500">{formatDateTime(item.createdAt)}</span>
        </div>

        <div className="space-y-2">
          <h3 className="text-lg font-bold text-slate-900">{item.title}</h3>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl whitespace-pre-wrap text-sm text-slate-700 leading-relaxed">
            {item.content}
          </div>
        </div>

        <p className="text-xs text-slate-500">
          Người phát hành:{' '}
          <strong className="text-slate-800">{item.author?.fullName || item.author?.username || 'Ban Quản Lý'}</strong>
        </p>
      </div>
    )}
  </Modal>
);
