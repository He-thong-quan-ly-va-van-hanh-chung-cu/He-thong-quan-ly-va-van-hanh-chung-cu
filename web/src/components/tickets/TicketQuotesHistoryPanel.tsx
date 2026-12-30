import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope } from '../../utils/auth';
import { formatResidentDateTime } from '../../utils/residentPortal';
import { formatResidentMoney } from '../../utils/money';
import { AlertBanner, Badge, Button, ConfirmDialog, LoadingSpinner } from '../common';

export interface TicketHistoryEntry {
  id: number;
  eventType: string;
  fromStatus: string | null;
  toStatus: string | null;
  content: string;
  isInternal: boolean;
  createdAt: string;
  actor?: { id: number; fullName: string; role: string; department?: string | null } | null;
}

export interface TicketQuoteLineItem {
  id?: number;
  description: string;
  category?: string | null;
  quantity: string;
  unit: string;
  unitPrice: string;
  lineTotal?: string;
}

export interface TicketQuoteRecord {
  id: number;
  ticketId: number;
  version: number;
  status: 'DRAFT' | 'PENDING_APPROVAL' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'SUPERSEDED';
  totalAmount: string;
  note: string | null;
  validUntil: string | null;
  createdById: number;
  createdBy?: { id: number; fullName: string; role: string; department?: string | null } | null;
  approvedById: number | null;
  approvedBy?: { id: number; fullName: string; role: string; department?: string | null } | null;
  sentAt: string | null;
  respondedAt: string | null;
  responseNote: string | null;
  lines: TicketQuoteLineItem[];
}

const QUOTE_STATUS_LABELS: Record<TicketQuoteRecord['status'], string> = {
  DRAFT: 'Bản nháp',
  PENDING_APPROVAL: 'Chờ duyệt nội bộ',
  SENT: 'Đã gửi cư dân',
  ACCEPTED: 'Cư dân đã chấp nhận',
  REJECTED: 'Cư dân từ chối',
  EXPIRED: 'Đã hết hạn',
  SUPERSEDED: 'Đã thay thế',
};

const QUOTE_STATUS_VARIANTS: Record<TicketQuoteRecord['status'], 'warning' | 'info' | 'primary' | 'success' | 'neutral'> = {
  DRAFT: 'neutral',
  PENDING_APPROVAL: 'warning',
  SENT: 'info',
  ACCEPTED: 'success',
  REJECTED: 'warning',
  EXPIRED: 'neutral',
  SUPERSEDED: 'neutral',
};

interface TicketQuotesHistoryPanelProps {
  ticketId: number;
  ticketType?: 'BUILDING_MAINTENANCE' | 'PAID_REPAIR' | string;
  ticketStatus?: string;
  onChanged?: () => void;
  defaultTab?: 'history' | 'quotes';
}

export const TicketQuotesHistoryPanel: React.FC<TicketQuotesHistoryPanelProps> = ({
  ticketId,
  ticketType = 'BUILDING_MAINTENANCE',
  ticketStatus = 'PENDING',
  onChanged,
  defaultTab,
}) => {
  const { activeUser, activeRole, hasPermission } = useAuth();
  const isResident = activeRole === 'RESIDENT';
  const isPaidRepair = ticketType === 'PAID_REPAIR';
  const canViewQuotes = isPaidRepair && hasPermission('quotes.view');
  const canCreateQuote = isPaidRepair && (hasPermission('quotes.create') || hasPermission('quotes.estimate'));
  const canApproveQuote = isPaidRepair && hasPermission('quotes.approve');
  const canSendQuote = isPaidRepair && hasPermission('quotes.send');
  const canRespondQuote = isResident && isPaidRepair && hasPermission('quotes.respond');
  const canAddNote = activeRole !== 'BQT' && ticketStatus !== 'CANCELLED';

  const [tab, setTab] = useState<'history' | 'quotes'>(
    defaultTab ?? (isPaidRepair && canViewQuotes ? 'quotes' : 'history')
  );

  // History state
  const [histories, setHistories] = useState<TicketHistoryEntry[]>([]);
  const [histLoading, setHistLoading] = useState(false);
  const [histError, setHistError] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [noteInternal, setNoteInternal] = useState(false);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteMsg, setNoteMsg] = useState('');

  // Quotes state
  const [quotes, setQuotes] = useState<TicketQuoteRecord[]>([]);
  const [quotesLoading, setQuotesLoading] = useState(false);
  const [quotesError, setQuotesError] = useState('');
  const [quoteNotice, setQuoteNotice] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  // Quote builder form
  const [showBuilder, setShowBuilder] = useState(false);
  const [builderNote, setBuilderNote] = useState('');
  const [builderLines, setBuilderLines] = useState<TicketQuoteLineItem[]>([
    { description: '', category: 'Vật tư', quantity: '1', unit: 'cái', unitPrice: '' },
  ]);

  // Resident accept/reject confirm
  const [respondConfirm, setRespondConfirm] = useState<{
    quote: TicketQuoteRecord;
    decision: 'ACCEPT' | 'REJECT';
  } | null>(null);

  const loadHistory = useCallback(async () => {
    setHistLoading(true);
    setHistError('');
    try {
      const res = (await axiosClient.get(
        API_ENDPOINTS.TICKETS.HISTORY(ticketId)
      )) as unknown as ApiEnvelope<TicketHistoryEntry[]>;
      setHistories(Array.isArray(res?.data) ? res.data : []);
    } catch (err: unknown) {
      setHistError((err as { message?: string })?.message || 'Không thể tải lịch sử phiếu.');
    } finally {
      setHistLoading(false);
    }
  }, [ticketId]);

  const loadQuotes = useCallback(async () => {
    if (!canViewQuotes) return;
    setQuotesLoading(true);
    setQuotesError('');
    try {
      const res = (await axiosClient.get(
        API_ENDPOINTS.TICKETS.QUOTES(ticketId)
      )) as unknown as ApiEnvelope<TicketQuoteRecord[]>;
      setQuotes(Array.isArray(res?.data) ? res.data : []);
    } catch (err: unknown) {
      setQuotesError((err as { message?: string })?.message || 'Không thể tải báo giá.');
    } finally {
      setQuotesLoading(false);
    }
  }, [canViewQuotes, ticketId]);

  useEffect(() => {
    void loadHistory();
    if (canViewQuotes) {
      void loadQuotes();
    }
  }, [canViewQuotes, loadHistory, loadQuotes]);

  const handleSaveNote = async () => {
    const trimmed = noteContent.trim();
    if (trimmed.length < 2) {
      setHistError('Nội dung ghi chú cần tối thiểu 2 ký tự.');
      return;
    }
    setNoteSaving(true);
    setHistError('');
    setNoteMsg('');
    try {
      await axiosClient.post(API_ENDPOINTS.TICKETS.NOTES(ticketId), {
        content: trimmed,
        isInternal: isResident ? false : noteInternal,
      });
      setNoteContent('');
      setNoteInternal(false);
      setNoteMsg('Đã lưu ghi chú.');
      await loadHistory();
      onChanged?.();
    } catch (err: unknown) {
      setHistError((err as { message?: string })?.message || 'Không thể lưu ghi chú.');
    } finally {
      setNoteSaving(false);
    }
  };

  const handleCreateQuote = async () => {
    const validLines = builderLines.filter(
      (l) => l.description.trim().length >= 2 && l.unit.trim().length >= 1 && Number(l.quantity) > 0 && l.unitPrice !== ''
    );
    if (validLines.length === 0) {
      setQuotesError('Vui lòng nhập ít nhất 1 hạng mục hợp lệ (mô tả, đơn vị, số lượng > 0, đơn giá >= 0).');
      return;
    }
    setActionBusy(true);
    setQuotesError('');
    setQuoteNotice('');
    try {
      await axiosClient.post(API_ENDPOINTS.TICKETS.QUOTES(ticketId), {
        note: builderNote.trim() || null,
        lines: validLines.map((l) => ({
          description: l.description.trim(),
          category: l.category?.trim() || null,
          quantity: String(l.quantity).trim(),
          unit: l.unit.trim(),
          unitPrice: String(l.unitPrice).trim(),
        })),
      });
      setShowBuilder(false);
      setBuilderNote('');
      setBuilderLines([{ description: '', category: 'Vật tư', quantity: '1', unit: 'cái', unitPrice: '' }]);
      setQuoteNotice('Đã tạo bản nháp báo giá mới.');
      await Promise.all([loadQuotes(), loadHistory()]);
      onChanged?.();
    } catch (err: unknown) {
      setQuotesError((err as { message?: string })?.message || 'Không thể lập báo giá.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleQuoteStep = async (quoteId: number, step: 'submit' | 'approve' | 'send') => {
    setActionBusy(true);
    setQuotesError('');
    setQuoteNotice('');
    try {
      const endpoint =
        step === 'submit'
          ? API_ENDPOINTS.TICKETS.QUOTE_SUBMIT(ticketId, quoteId)
          : step === 'approve'
          ? API_ENDPOINTS.TICKETS.QUOTE_APPROVE(ticketId, quoteId)
          : API_ENDPOINTS.TICKETS.QUOTE_SEND(ticketId, quoteId);
      await axiosClient.post(endpoint, {});
      setQuoteNotice(
        step === 'submit'
          ? 'Đã trình duyệt nội bộ báo giá.'
          : step === 'approve'
          ? 'Đã phê duyệt nội bộ (Maker-Checker).'
          : 'Đã gửi báo giá tới cư dân.'
      );
      await Promise.all([loadQuotes(), loadHistory()]);
      onChanged?.();
    } catch (err: unknown) {
      setQuotesError((err as { message?: string })?.message || 'Không thể thực hiện thao tác báo giá.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmRespond = async () => {
    if (!respondConfirm || actionBusy) return;
    setActionBusy(true);
    setQuotesError('');
    setQuoteNotice('');
    try {
      await axiosClient.post(
        API_ENDPOINTS.TICKETS.QUOTE_RESPOND(ticketId, respondConfirm.quote.id),
        {
          decision: respondConfirm.decision,
        }
      );
      setQuoteNotice(
        respondConfirm.decision === 'ACCEPT'
          ? `Đã chấp nhận báo giá v${respondConfirm.quote.version}. BQL có thể phân công thi công.`
          : `Đã từ chối báo giá v${respondConfirm.quote.version}.`
      );
      setRespondConfirm(null);
      await Promise.all([loadQuotes(), loadHistory()]);
      onChanged?.();
    } catch (err: unknown) {
      setQuotesError((err as { message?: string })?.message || 'Không thể phản hồi báo giá.');
    } finally {
      setActionBusy(false);
    }
  };

  const latestQuote = quotes[0] ?? null;
  const hasAccepted = quotes.some((q) => q.status === 'ACCEPTED');
  const isClosedOrCancelled = ticketStatus === 'CLOSED' || ticketStatus === 'CANCELLED';

  return (
    <div className="border-t border-slate-200 pt-4 space-y-3">
      <div className="flex flex-wrap gap-2">
        {canViewQuotes && (
          <button
            type="button"
            onClick={() => setTab('quotes')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
              tab === 'quotes'
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'bg-white text-slate-700 border-slate-300'
            }`}
          >
            Báo giá ({quotes.length})
          </button>
        )}
        <button
          type="button"
          onClick={() => setTab('history')}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
            tab === 'history'
              ? 'bg-slate-800 text-white border-slate-800'
              : 'bg-white text-slate-700 border-slate-300'
          }`}
        >
          Nhật ký xử lý ({histories.length})
        </button>
      </div>

      {tab === 'quotes' && canViewQuotes && (
        <div className="space-y-3">
          {!hasAccepted && !isClosedOrCancelled && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Phiếu sửa chữa có phí (<strong>PAID_REPAIR</strong>): tuyệt đối không phân công hoặc thi công trước khi cư dân chấp nhận báo giá.
            </div>
          )}

          {quotesError && <AlertBanner type="error" message={quotesError} onClose={() => setQuotesError('')} />}
          {quoteNotice && <AlertBanner type="success" message={quoteNotice} onClose={() => setQuoteNotice('')} />}

          {canCreateQuote && !hasAccepted && !isClosedOrCancelled && (
            <div className="flex justify-end">
              <Button variant="secondary" size="sm" onClick={() => setShowBuilder((v) => !v)}>
                {showBuilder ? 'Ẩn form lập báo giá' : '+ Lập phiên bản báo giá mới'}
              </Button>
            </div>
          )}

          {showBuilder && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-2.5">
              <div className="text-xs font-bold text-indigo-950">Chi tiết hạng mục báo giá (tổng tự tính phía máy chủ)</div>
              {builderLines.map((line, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <input
                    className="col-span-12 sm:col-span-5 rounded border border-slate-300 px-2 py-1.5 text-xs bg-white"
                    placeholder="Tên hạng mục / vật tư"
                    value={line.description}
                    onChange={(e) =>
                      setBuilderLines((prev) =>
                        prev.map((it, i) => (i === idx ? { ...it, description: e.target.value } : it))
                      )
                    }
                  />
                  <input
                    className="col-span-4 sm:col-span-2 rounded border border-slate-300 px-2 py-1.5 text-xs bg-white"
                    placeholder="SL"
                    value={line.quantity}
                    onChange={(e) =>
                      setBuilderLines((prev) =>
                        prev.map((it, i) => (i === idx ? { ...it, quantity: e.target.value } : it))
                      )
                    }
                  />
                  <input
                    className="col-span-4 sm:col-span-2 rounded border border-slate-300 px-2 py-1.5 text-xs bg-white"
                    placeholder="Đơn vị"
                    value={line.unit}
                    onChange={(e) =>
                      setBuilderLines((prev) =>
                        prev.map((it, i) => (i === idx ? { ...it, unit: e.target.value } : it))
                      )
                    }
                  />
                  <input
                    className="col-span-4 sm:col-span-2 rounded border border-slate-300 px-2 py-1.5 text-xs bg-white"
                    placeholder="Đơn giá"
                    value={line.unitPrice}
                    onChange={(e) =>
                      setBuilderLines((prev) =>
                        prev.map((it, i) => (i === idx ? { ...it, unitPrice: e.target.value } : it))
                      )
                    }
                  />
                  {builderLines.length > 1 && (
                    <button
                      type="button"
                      className="col-span-12 sm:col-span-1 text-xs text-red-600 cursor-pointer border-0 bg-transparent"
                      onClick={() => setBuilderLines((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      Xóa
                    </button>
                  )}
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setBuilderLines((prev) => [
                      ...prev,
                      { description: '', category: 'Vật tư', quantity: '1', unit: 'cái', unitPrice: '' },
                    ])
                  }
                >
                  + Thêm dòng
                </Button>
              </div>
              <input
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                placeholder="Ghi chú báo giá (tùy chọn)"
                value={builderNote}
                onChange={(e) => setBuilderNote(e.target.value)}
              />
              <div className="flex justify-end gap-2">
                <Button variant="secondary" size="sm" onClick={() => setShowBuilder(false)}>
                  Hủy
                </Button>
                <Button variant="primary" size="sm" isLoading={actionBusy} onClick={() => void handleCreateQuote()}>
                  Lưu bản nháp
                </Button>
              </div>
            </div>
          )}

          {quotesLoading ? (
            <div className="py-4 flex justify-center">
              <LoadingSpinner size="sm" text="Đang tải báo giá..." />
            </div>
          ) : quotes.length === 0 ? (
            <div className="text-xs text-slate-500 py-3">Chưa có báo giá nào cho phiếu này.</div>
          ) : (
            <div className="space-y-3">
              {quotes.map((quote) => {
                const isLatest = latestQuote?.id === quote.id;
                const isCreator = activeUser?.id === quote.createdById;
                const isApproved = Boolean(quote.approvedById) && quote.approvedById !== quote.createdById;
                return (
                  <div key={quote.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <strong className="text-slate-900">Phiên bản v{quote.version}</strong>
                        <Badge variant={QUOTE_STATUS_VARIANTS[quote.status]}>
                          {QUOTE_STATUS_LABELS[quote.status] || quote.status}
                        </Badge>
                        {isApproved && (
                          <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Đã duyệt nội bộ
                          </span>
                        )}
                      </div>
                      <strong className="text-sm text-indigo-800">{formatResidentMoney(quote.totalAmount)}</strong>
                    </div>

                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-1 pr-2">Hạng mục</th>
                          <th className="py-1 pr-2">SL</th>
                          <th className="py-1 pr-2">Đơn giá</th>
                          <th className="py-1 text-right">Thành tiền</th>
                        </tr>
                      </thead>
                      <tbody>
                        {quote.lines.map((line, i) => (
                          <tr key={line.id ?? i} className="border-b border-slate-100">
                            <td className="py-1 pr-2 text-slate-800">{line.description}</td>
                            <td className="py-1 pr-2 text-slate-600">{line.quantity} {line.unit}</td>
                            <td className="py-1 pr-2 text-slate-600">{formatResidentMoney(line.unitPrice)}</td>
                            <td className="py-1 text-right font-semibold text-slate-800">
                              {formatResidentMoney(line.lineTotal)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    {quote.note && <div className="text-slate-600">Ghi chú: {quote.note}</div>}
                    {quote.validUntil && (
                      <div className="text-slate-500">Hiệu lực đến: {formatResidentDateTime(quote.validUntil)}</div>
                    )}
                    {quote.responseNote && (
                      <div className="text-slate-700 bg-slate-50 rounded px-2 py-1">
                        Phản hồi cư dân: {quote.responseNote}
                      </div>
                    )}

                    <div className="flex flex-wrap justify-end gap-2 pt-1">
                      {quote.status === 'DRAFT' && canCreateQuote && (
                        <Button
                          variant="primary"
                          size="sm"
                          isLoading={actionBusy}
                          onClick={() => void handleQuoteStep(quote.id, 'submit')}
                        >
                          Trình duyệt nội bộ
                        </Button>
                      )}
                      {quote.status === 'PENDING_APPROVAL' && canApproveQuote && (
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={actionBusy || isCreator}
                          title={isCreator ? 'Maker-Checker: người lập không được tự phê duyệt' : undefined}
                          onClick={() => void handleQuoteStep(quote.id, 'approve')}
                        >
                          {isCreator ? 'Không thể tự duyệt' : 'Phê duyệt nội bộ'}
                        </Button>
                      )}
                      {quote.status === 'PENDING_APPROVAL' && canSendQuote && (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={actionBusy || !isApproved || !isLatest}
                          title={!isApproved ? 'Cần phê duyệt nội bộ (Maker-Checker) trước khi gửi' : undefined}
                          onClick={() => void handleQuoteStep(quote.id, 'send')}
                        >
                          Gửi cư dân
                        </Button>
                      )}
                      {quote.status === 'SENT' && isLatest && canRespondQuote && (
                        <>
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={actionBusy}
                            onClick={() => {
                              setRespondConfirm({ quote, decision: 'REJECT' });
                            }}
                          >
                            Từ chối báo giá
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={actionBusy}
                            onClick={() => {
                              setRespondConfirm({ quote, decision: 'ACCEPT' });
                            }}
                          >
                            Chấp nhận báo giá
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="space-y-3">
          {histError && <AlertBanner type="error" message={histError} onClose={() => setHistError('')} />}
          {noteMsg && <AlertBanner type="success" message={noteMsg} onClose={() => setNoteMsg('')} />}

          {canAddNote && (
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <textarea
                rows={2}
                maxLength={1000}
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                disabled={noteSaving}
                placeholder="Thêm ghi chú tiến độ..."
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                {!isResident ? (
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={noteInternal}
                      onChange={(e) => setNoteInternal(e.target.checked)}
                    />
                    <span>Ghi chú nội bộ (ẩn với cư dân)</span>
                  </label>
                ) : (
                  <span />
                )}
                <Button variant="secondary" size="sm" isLoading={noteSaving} onClick={() => void handleSaveNote()}>
                  Lưu ghi chú
                </Button>
              </div>
            </div>
          )}

          {histLoading ? (
            <div className="py-4 flex justify-center">
              <LoadingSpinner size="sm" text="Đang tải nhật ký..." />
            </div>
          ) : histories.length === 0 ? (
            <div className="text-xs text-slate-500 py-2">Chưa có lịch sử xử lý.</div>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {histories.map((item) => (
                <div
                  key={item.id}
                  className={`rounded-lg border px-3 py-2 text-xs space-y-0.5 ${
                    item.isInternal ? 'border-amber-200 bg-amber-50/50' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {item.actor?.fullName || 'Hệ thống'}
                      {item.isInternal && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-200 text-amber-900 text-[10px] font-bold">
                          Nội bộ
                        </span>
                      )}
                    </span>
                    <span className="text-slate-500">{formatResidentDateTime(item.createdAt)}</span>
                  </div>
                  <div className="text-slate-700 whitespace-pre-wrap">{item.content}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        isOpen={respondConfirm !== null}
        onClose={() => !actionBusy && setRespondConfirm(null)}
        onConfirm={() => void handleConfirmRespond()}
        title={
          respondConfirm?.decision === 'ACCEPT'
            ? `Chấp nhận báo giá v${respondConfirm.quote.version}`
            : `Từ chối báo giá v${respondConfirm?.quote.version}`
        }
        message={
          respondConfirm?.decision === 'ACCEPT'
            ? `Bạn đồng ý chi phí ${formatResidentMoney(respondConfirm.quote.totalAmount)} cho phiếu #${ticketId}? Sau khi xác nhận, Ban quản lý mới được phép phân công thợ thi công.`
            : `Bạn muốn từ chối báo giá v${respondConfirm?.quote.version} (${formatResidentMoney(respondConfirm?.quote.totalAmount)})?`
        }
        confirmLabel={respondConfirm?.decision === 'ACCEPT' ? 'Xác nhận chấp nhận' : 'Xác nhận từ chối'}
        confirmVariant={respondConfirm?.decision === 'ACCEPT' ? 'primary' : 'danger'}
        isLoading={actionBusy}
      />
    </div>
  );
};
