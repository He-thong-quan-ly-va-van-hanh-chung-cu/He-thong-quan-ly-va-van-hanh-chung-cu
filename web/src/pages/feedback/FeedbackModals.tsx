import React from 'react';
import { AlertBanner, Badge, Button, FormField, Modal } from '../../components/common';
import { FeedbackItem } from './types';

interface FeedbackReplyModalProps {
  feedback: FeedbackItem | null;
  replyContent: string;
  onChangeReplyContent: (value: string) => void;
  replyIsResolved: boolean;
  onChangeReplyIsResolved: (value: boolean) => void;
  submitting: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const FeedbackReplyModal: React.FC<FeedbackReplyModalProps> = ({
  feedback,
  replyContent,
  onChangeReplyContent,
  replyIsResolved,
  onChangeReplyIsResolved,
  submitting,
  error,
  onClose,
  onSubmit,
}) => (
  <Modal
    isOpen={Boolean(feedback)}
    onClose={() => { if (!submitting) onClose(); }}
    title={feedback ? `Phản Hồi Phản Ánh #${feedback.id}` : ''}
    maxWidth="lg"
    footer={
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={submitting} onClick={onClose}>
          Hủy bỏ
        </Button>
        <Button type="submit" form="feedback-reply-form" variant="primary" isLoading={submitting}>
          {submitting ? 'Đang gửi...' : 'Gửi phản hồi cho cư dân'}
        </Button>
      </div>
    }
  >
    {feedback && (
      <form id="feedback-reply-form" onSubmit={onSubmit} className="space-y-4">
        <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-1">
          <div className="text-xs text-slate-500">
            Người gửi: <strong className="text-slate-800">{feedback.resident?.fullName || 'Cư dân'}</strong> •{' '}
            {feedback.room ? `Phòng ${feedback.room.roomNumber}` : 'Khu vực chung'}
          </div>
          <div className="text-sm font-bold text-slate-900">{feedback.title}</div>
          <div className="text-sm text-slate-700 whitespace-pre-wrap">{feedback.content}</div>
        </div>

        <FormField
          label="Nội dung câu trả lời từ Ban Quản Lý"
          required
          hint={`${replyContent.length} / 2000 ký tự (Tối thiểu 2 ký tự)`}
        >
          <textarea
            className="w-full min-h-[120px] p-3.5 rounded-xl border border-slate-200 text-sm resize-y focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 outline-none"
            placeholder="Nhập nội dung giải đáp, giải quyết hoặc tiếp thu ý kiến của cư dân..."
            value={replyContent}
            onChange={(e) => onChangeReplyContent(e.target.value)}
            maxLength={2000}
            required
          />
        </FormField>

        <label className="inline-flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
          <input
            type="checkbox"
            checked={replyIsResolved}
            onChange={(e) => onChangeReplyIsResolved(e.target.checked)}
          />
          <span>Đánh dấu phản ánh này đã được giải quyết xong</span>
        </label>

        {error && <AlertBanner type="error" message={error} />}
      </form>
    )}
  </Modal>
);

interface FeedbackDetailModalProps {
  feedback: FeedbackItem | null;
  formatDateTime: (iso?: string | null) => string;
  onClose: () => void;
}

export const FeedbackDetailModal: React.FC<FeedbackDetailModalProps> = ({
  feedback,
  formatDateTime,
  onClose,
}) => (
  <Modal
    isOpen={Boolean(feedback)}
    onClose={onClose}
    title={feedback ? `Chi Tiết Phản Ánh #${feedback.id}` : ''}
    maxWidth="lg"
    footer={<Button variant="primary" onClick={onClose}>Đóng</Button>}
  >
    {feedback && (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-slate-500">Thời gian: {formatDateTime(feedback.createdAt)}</span>
          {feedback.isResolved ? (
            <Badge variant="success" dot>Đã giải quyết</Badge>
          ) : (
            <Badge variant="warning" dot>Chưa giải quyết</Badge>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
          <div>
            <div className="text-xs text-slate-500">Vị trí / Căn hộ</div>
            <div className="text-sm font-semibold text-slate-900">
              {feedback.room ? `Phòng ${feedback.room.roomNumber}` : 'Khu vực chung'}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Cư dân phản ánh</div>
            <div className="text-sm font-semibold text-slate-900">{feedback.resident?.fullName || 'Cư dân'}</div>
          </div>
        </div>

        <div className="space-y-2">
          <h3 className="text-lg font-bold text-slate-900">{feedback.title}</h3>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl whitespace-pre-wrap text-sm text-slate-700 leading-relaxed">
            {feedback.content}
          </div>
        </div>

        {feedback.reply && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-emerald-900">
              <span>Phản hồi của Ban Quản Lý:</span>
              {feedback.repliedAt && (
                <span className="font-normal text-emerald-700">{formatDateTime(feedback.repliedAt)}</span>
              )}
            </div>
            <p className="text-sm text-emerald-950 whitespace-pre-wrap">{feedback.reply}</p>
          </div>
        )}
      </div>
    )}
  </Modal>
);
