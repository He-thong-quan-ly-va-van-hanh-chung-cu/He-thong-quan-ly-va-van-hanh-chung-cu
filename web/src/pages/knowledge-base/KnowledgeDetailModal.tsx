import React, { useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope } from '../../utils/auth';
import {
  AI_INDEXING_HONEST_STATUS,
  KM_CATEGORY_LABELS,
  KM_DEPARTMENT_LABELS,
  KM_INDEXING_META,
  KM_INGESTION_META,
  KM_MIN_TRANSCRIPTION_LENGTH,
  KM_STATUS_META,
  canUserApproveDocument,
  getEffectiveStateMeta,
  getKnowledgeDocumentUiActions,
  validateReviewReason,
} from '../../utils/knowledgeBase';
import { AlertBanner, Badge, Button, LoadingSpinner, Modal } from '../../components/common';
import { KmDocumentRecord } from './types';

interface KnowledgeDetailModalProps {
  documentId: number | null;
  onClose: () => void;
  onChanged: (message: string) => void;
  onEditDraft: (doc: KmDocumentRecord) => void;
  onCreateNewVersion: (doc: KmDocumentRecord) => void;
  onOpenDocumentId: (id: number) => void;
}

type ReasonActionType = 'reject' | 'request_changes' | 'withdraw' | null;

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN');
}

function formatDateOnly(iso?: string | null): string {
  if (!iso) return 'Không giới hạn';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toISOString().slice(0, 10);
}

export const KnowledgeDetailModal: React.FC<KnowledgeDetailModalProps> = ({
  documentId,
  onClose,
  onChanged,
  onEditDraft,
  onCreateNewVersion,
  onOpenDocumentId,
}) => {
  const { activeUser } = useAuth();

  const [doc, setDoc] = useState<KmDocumentRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [transcriptionText, setTranscriptionText] = useState('');
  const [transcriptionOpen, setTranscriptionOpen] = useState(false);

  const [reasonAction, setReasonAction] = useState<ReasonActionType>(null);
  const [reasonText, setReasonText] = useState('');
  const [reasonError, setReasonError] = useState('');

  const loadDetail = async (id: number) => {
    setLoading(true);
    setError('');
    try {
      const res = (await axiosClient.get(API_ENDPOINTS.DOCUMENTS.DETAIL(id))) as unknown as ApiEnvelope<KmDocumentRecord>;
      setDoc(res?.data ?? null);
      setTranscriptionText(res?.data?.manualTranscriptionText || '');
    } catch (err: any) {
      setError(err?.message || 'Không thể tải chi tiết tài liệu.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setActionMsg(null);
    setReasonAction(null);
    setReasonText('');
    setReasonError('');
    setTranscriptionOpen(false);
    if (documentId === null) {
      setDoc(null);
      return;
    }
    void loadDetail(documentId);
  }, [documentId]);

  const handleDownload = async () => {
    if (!doc) return;
    setActionMsg(null);
    try {
      const res = (await axiosClient.get(API_ENDPOINTS.DOCUMENTS.DOWNLOAD(doc.id))) as unknown as ApiEnvelope<{ accessUrl: string }>;
      if (res?.data?.accessUrl) {
        window.open(res.data.accessUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err?.message || 'Không thể tải tệp gốc.' });
    }
  };

  const handleRunExtract = async () => {
    if (!doc || busy) return;
    setBusy(true);
    setActionMsg(null);
    try {
      await axiosClient.post(API_ENDPOINTS.DOCUMENTS.EXTRACT_PREVIEW(doc.id));
      await loadDetail(doc.id);
      setActionMsg({ type: 'success', text: 'Đã cập nhật kết quả trích xuất xem trước.' });
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err?.message || 'Trích xuất xem trước thất bại.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTranscription = async () => {
    if (!doc || busy) return;
    if (transcriptionText.trim().length < KM_MIN_TRANSCRIPTION_LENGTH) {
      setActionMsg({ type: 'error', text: `Bản chép tay phải có ít nhất ${KM_MIN_TRANSCRIPTION_LENGTH} ký tự.` });
      return;
    }
    setBusy(true);
    setActionMsg(null);
    try {
      await axiosClient.put(API_ENDPOINTS.DOCUMENTS.TRANSCRIPTION(doc.id), {
        manualTranscriptionText: transcriptionText.trim(),
      });
      setTranscriptionOpen(false);
      await loadDetail(doc.id);
      setActionMsg({ type: 'success', text: 'Đã lưu bản chép tay tách biệt với tệp gốc.' });
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err?.message || 'Không thể lưu bản chép tay.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitReview = async () => {
    if (!doc || busy) return;
    setBusy(true);
    setActionMsg(null);
    try {
      await axiosClient.post(API_ENDPOINTS.DOCUMENTS.SUBMIT_REVIEW(doc.id));
      await loadDetail(doc.id);
      onChanged(`Đã gửi tài liệu #${doc.id} vào hàng đợi phê duyệt.`);
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err?.message || 'Không thể gửi duyệt tài liệu.' });
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async () => {
    if (!doc || busy) return;
    setBusy(true);
    setActionMsg(null);
    try {
      await axiosClient.post(API_ENDPOINTS.DOCUMENTS.APPROVE(doc.id), {});
      await loadDetail(doc.id);
      onChanged(`Đã phê duyệt và phát hành tài liệu #${doc.id} (v${doc.version}).`);
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err?.message || 'Không thể phê duyệt tài liệu.' });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReasonAction = async () => {
    if (!doc || !reasonAction || busy) return;
    const label =
      reasonAction === 'reject'
        ? 'Lý do từ chối'
        : reasonAction === 'request_changes'
          ? 'Nội dung yêu cầu chỉnh sửa'
          : 'Lý do thu hồi';
    const err = validateReviewReason(reasonText, label);
    if (err) {
      setReasonError(err);
      return;
    }

    setBusy(true);
    setReasonError('');
    try {
      const endpoint =
        reasonAction === 'reject'
          ? API_ENDPOINTS.DOCUMENTS.REJECT(doc.id)
          : reasonAction === 'request_changes'
            ? API_ENDPOINTS.DOCUMENTS.REQUEST_CHANGES(doc.id)
            : API_ENDPOINTS.DOCUMENTS.WITHDRAW(doc.id);
      await axiosClient.post(endpoint, { reason: reasonText.trim() });
      const msg =
        reasonAction === 'reject'
          ? `Đã từ chối tài liệu #${doc.id}.`
          : reasonAction === 'request_changes'
            ? `Đã chuyển tài liệu #${doc.id} về bản nháp kèm yêu cầu chỉnh sửa.`
            : `Đã thu hồi tài liệu #${doc.id}.`;
      setReasonAction(null);
      setReasonText('');
      await loadDetail(doc.id);
      onChanged(msg);
    } catch (e: any) {
      setReasonError(e?.message || 'Thao tác thất bại.');
    } finally {
      setBusy(false);
    }
  };

  const uiActions = getKnowledgeDocumentUiActions(doc, activeUser);
  const approveCheck = doc ? canUserApproveDocument(doc, activeUser) : { allowed: false };
  const isMaker = doc
    ? doc.createdById === activeUser?.id || (doc.submittedById !== null && doc.submittedById !== undefined && doc.submittedById === activeUser?.id)
    : false;
  const stMeta = doc ? KM_STATUS_META[doc.status] || { label: doc.status, variant: 'neutral' as const } : null;
  const effMeta = doc ? getEffectiveStateMeta(doc) : null;
  const ingMeta = doc
    ? KM_INGESTION_META[doc.ingestionStatus || 'NOT_PROCESSED'] || KM_INGESTION_META.NOT_PROCESSED
    : null;

  return (
    <>
      <Modal
        isOpen={documentId !== null}
        onClose={() => !busy && onClose()}
        title={doc ? `${doc.documentCode || `#${doc.id}`} — ${doc.title} (v${doc.version})` : 'Chi tiết tài liệu'}
        maxWidth="3xl"
        footer={
          doc ? (
            <div className="flex flex-wrap justify-between items-center gap-2 w-full">
              <div className="flex flex-wrap gap-2">
                {doc.hasAttachment && (
                  <Button size="sm" variant="secondary" onClick={() => void handleDownload()}>
                    Tải tệp gốc (Signed URL)
                  </Button>
                )}
                {uiActions.canExtractPreview && (doc.status === 'DRAFT' || doc.status === 'REJECTED') && (
                  <Button size="sm" variant="secondary" isLoading={busy} onClick={() => void handleRunExtract()}>
                    Trích xuất xem trước
                  </Button>
                )}
                {uiActions.canEditDraft && (doc.status === 'DRAFT' || doc.status === 'REJECTED') && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => onEditDraft(doc)}>
                      Chỉnh sửa
                    </Button>
                    <Button size="sm" variant="primary" isLoading={busy} onClick={() => void handleSubmitReview()}>
                      Gửi duyệt
                    </Button>
                  </>
                )}
                {uiActions.canReviewActions && (
                  <>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={!approveCheck.allowed || busy}
                      title={!approveCheck.allowed ? approveCheck.reason : undefined}
                      onClick={() => void handleApprove()}
                    >
                      Phê duyệt & Phát hành
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={isMaker || busy}
                      title={isMaker ? 'Maker-Checker: không tự xử lý duyệt tài liệu của mình.' : undefined}
                      onClick={() => {
                        setReasonAction('request_changes');
                        setReasonText('');
                        setReasonError('');
                      }}
                    >
                      Yêu cầu chỉnh sửa
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={isMaker || busy}
                      title={isMaker ? 'Maker-Checker: không tự từ chối tài liệu của mình.' : undefined}
                      onClick={() => {
                        setReasonAction('reject');
                        setReasonText('');
                        setReasonError('');
                      }}
                    >
                      Từ chối
                    </Button>
                  </>
                )}
                {uiActions.canCreateNewVersion && (
                  <Button size="sm" variant="secondary" onClick={() => onCreateNewVersion(doc)}>
                    Tạo phiên bản mới
                  </Button>
                )}
                {uiActions.canWithdraw && (
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busy}
                    onClick={() => {
                      setReasonAction('withdraw');
                      setReasonText('');
                      setReasonError('');
                    }}
                  >
                    Thu hồi tài liệu
                  </Button>
                )}
              </div>
              <Button size="sm" variant="secondary" onClick={onClose}>
                Đóng
              </Button>
            </div>
          ) : undefined
        }
      >
        {loading && !doc ? (
          <div className="py-10 flex justify-center">
            <LoadingSpinner text="Đang tải chi tiết tài liệu..." />
          </div>
        ) : error ? (
          <AlertBanner type="error" message={error} />
        ) : doc ? (
          <div className="space-y-4 text-sm">
            {actionMsg && (
              <AlertBanner
                type={actionMsg.type}
                message={actionMsg.text}
                onClose={() => setActionMsg(null)}
              />
            )}

            {/* Trạng thái AI Indexing trung thực */}
            {(() => {
              const idxState = doc.aiIndexing?.state || 'NOT_INDEXED';
              const idxMeta = KM_INDEXING_META[idxState] || KM_INDEXING_META.NOT_INDEXED;
              return (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 space-y-1 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>Trạng thái chỉ mục AI:</strong> {doc.aiIndexing?.label || AI_INDEXING_HONEST_STATUS}
                    </span>
                    <Badge variant={idxMeta.variant}>{idxMeta.label}</Badge>
                  </div>
                  {(typeof doc.aiIndexing?.chunkCount === 'number' && doc.aiIndexing.chunkCount > 0) && (
                    <div className="text-[11px] text-amber-800">
                      Số đoạn: <strong>{doc.aiIndexing.chunkCount}</strong>
                      {doc.aiIndexing.modelName ? ` · Mô hình: ${doc.aiIndexing.modelName}` : ''}
                      {doc.aiIndexing.indexedAt ? ` · Cập nhật: ${formatDateTime(doc.aiIndexing.indexedAt)}` : ''}
                    </div>
                  )}
                  {doc.aiIndexing?.indexingError && (
                    <div className="text-[11px] text-rose-700">
                      Lỗi gần nhất: {doc.aiIndexing.indexingError}
                    </div>
                  )}
                </div>
              );
            })()}

            {doc.status === 'PENDING_REVIEW' && isMaker && uiActions.canReviewInScope && (
              <AlertBanner
                type="warning"
                message="Maker-Checker: Bạn là người tạo hoặc gửi duyệt tài liệu này nên không thể tự phê duyệt, yêu cầu chỉnh sửa hoặc từ chối (không có ngoại lệ cho ADMIN)."
              />
            )}

            {/* Tổng quan metadata */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs">
              <div className="space-y-1.5">
                <div className="flex flex-wrap gap-1.5 items-center">
                  {stMeta && <Badge variant={stMeta.variant} dot>{stMeta.label}</Badge>}
                  {effMeta && effMeta.state !== 'NOT_PUBLISHED' && <Badge variant={effMeta.variant}>{effMeta.label}</Badge>}
                  <Badge variant={doc.visibility === 'STAFF_ONLY' ? 'danger' : 'info'}>
                    {doc.visibility === 'STAFF_ONLY' ? 'Nội bộ BQL' : 'Cư dân'}
                  </Badge>
                  {ingMeta && <Badge variant={ingMeta.variant}>{ingMeta.label}</Badge>}
                </div>
                <div><strong>Danh mục:</strong> {KM_CATEGORY_LABELS[doc.category] || doc.category}</div>
                <div><strong>Phòng ban phụ trách:</strong> {doc.ownerDepartment ? (KM_DEPARTMENT_LABELS[doc.ownerDepartment] || doc.ownerDepartment) : '—'}</div>
                <div><strong>Cơ quan ban hành:</strong> {doc.sourceAuthority || '—'}</div>
                <div><strong>Nguồn tham chiếu:</strong> {doc.sourceReference || '—'}</div>
              </div>
              <div className="space-y-1.5">
                <div><strong>Hiệu lực từ (UTC):</strong> {formatDateOnly(doc.effectiveFrom)}</div>
                <div><strong>Hiệu lực đến (UTC):</strong> {formatDateOnly(doc.effectiveTo)}</div>
                <div><strong>Người tạo / Gửi duyệt:</strong> {doc.createdBy?.fullName || '—'} {doc.submittedBy ? `· Gửi: ${doc.submittedBy.fullName}` : ''}</div>
                <div><strong>Người duyệt / Phát hành:</strong> {doc.reviewedBy?.fullName || '—'} {doc.publishedBy ? `· Phát hành: ${doc.publishedBy.fullName}` : ''}</div>
                {doc.reviewNote && (
                  <div className="text-rose-700"><strong>Ghi chú rà soát:</strong> {doc.reviewNote}</div>
                )}
                {doc.withdrawalReason && (
                  <div className="text-rose-700"><strong>Lý do thu hồi:</strong> {doc.withdrawalReason} ({formatDateTime(doc.withdrawnAt)})</div>
                )}
              </div>
            </div>

            {/* Cảnh báo & metadata thiếu */}
            {doc.validationChecklist &&
              (doc.validationChecklist.warnings.length > 0 || doc.validationChecklist.missingMetadata.length > 0) && (
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1 text-xs">
                  <div className="font-bold text-slate-800">Kiểm tra trước khi gửi duyệt / phát hành</div>
                  {doc.validationChecklist.missingMetadata.length > 0 && (
                    <div className="text-amber-800">
                      <strong>Thiếu metadata:</strong> {doc.validationChecklist.missingMetadata.join(', ')}
                    </div>
                  )}
                  {doc.validationChecklist.warnings.map((w, idx) => (
                    <div key={idx} className="text-amber-700">• {w}</div>
                  ))}
                </div>
              )}

            {/* Tệp gốc & trích xuất xem trước */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-bold text-slate-900">Nội dung trích xuất xem trước</h4>
                <div className="text-xs text-slate-500">
                  {doc.mediaAsset ? `Tệp gốc: .${(doc.mediaAsset.format || '').toUpperCase()} · ${(doc.mediaAsset.bytes / 1024).toFixed(1)} KB` : 'Văn bản trực tiếp'}
                  {doc.extractedPageCount ? ` · ${doc.extractedPageCount} trang` : ''}
                  {doc.extractedAt ? ` · Trích xuất: ${formatDateTime(doc.extractedAt)}` : ''}
                </div>
              </div>
              {doc.ingestionError && (
                <AlertBanner type="warning" message={doc.ingestionError} />
              )}
              <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 text-xs overflow-x-auto max-h-60 whitespace-pre-wrap">
                {doc.extractedText || doc.content || 'Chưa có văn bản trích xuất. Hãy bấm "Trích xuất xem trước" hoặc bổ sung bản chép tay.'}
              </pre>
            </div>

            {/* Bản chép tay tách biệt */}
            {(uiActions.inScope || Boolean(doc.manualTranscriptionText)) && (
            <div className="p-3 rounded-lg border border-indigo-200 bg-indigo-50/40 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-indigo-900">
                  Bản chép tay (manualTranscriptionText) — tách biệt hoàn toàn với tệp gốc bất biến
                </div>
                {uiActions.canEditTranscription && (doc.status === 'DRAFT' || doc.status === 'REJECTED') && (
                  <Button size="sm" variant="secondary" onClick={() => setTranscriptionOpen((v) => !v)}>
                    {transcriptionOpen ? 'Ẩn biểu mẫu' : doc.manualTranscriptionText ? 'Cập nhật bản chép tay' : 'Thêm bản chép tay'}
                  </Button>
                )}
              </div>
              {doc.manualTranscriptionText && !transcriptionOpen && (
                <div className="text-xs text-slate-700 space-y-1">
                  <div className="text-slate-500">
                    Người nhập: {doc.manualTranscriptionBy?.fullName || '—'} · Lúc: {formatDateTime(doc.manualTranscriptionAt)}
                  </div>
                  <div className="p-2 rounded bg-white border whitespace-pre-wrap max-h-36 overflow-y-auto">
                    {doc.manualTranscriptionText}
                  </div>
                </div>
              )}
              {transcriptionOpen && (
                <div className="space-y-2">
                  <textarea
                    rows={4}
                    value={transcriptionText}
                    onChange={(e) => setTranscriptionText(e.target.value)}
                    placeholder="Nhập bản chép tay đã rà soát đối chiếu với tài liệu gốc..."
                    className="w-full p-2.5 border border-indigo-300 rounded-lg text-xs bg-white"
                  />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setTranscriptionOpen(false)}>
                      Hủy
                    </Button>
                    <Button size="sm" variant="primary" isLoading={busy} onClick={() => void handleSaveTranscription()}>
                      Lưu bản chép tay
                    </Button>
                  </div>
                </div>
              )}
            </div>
            )}

            {/* Lịch sử phiên bản */}
            {Array.isArray(doc.versions) && doc.versions.length > 0 && (
              <div className="space-y-2">
                <h4 className="font-bold text-slate-900">Lịch sử phiên bản ({doc.versions.length})</h4>
                <div className="divide-y rounded-lg border border-slate-200 text-xs">
                  {doc.versions.map((v) => {
                    const vs = KM_STATUS_META[v.status] || { label: v.status, variant: 'neutral' as const };
                    return (
                      <div key={v.id} className="p-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold">v{v.version}</span>
                          <span>{v.title}</span>
                          <Badge variant={vs.variant}>{vs.label}</Badge>
                          <span className="text-slate-500">
                            ({formatDateOnly(v.effectiveFrom)} → {formatDateOnly(v.effectiveTo)})
                          </span>
                        </div>
                        {v.id !== doc.id && (
                          <Button size="sm" variant="secondary" onClick={() => onOpenDocumentId(v.id)}>
                            Mở v{v.version}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Lịch sử kiểm toán AuditLog */}
            {Array.isArray(doc.auditHistory) && doc.auditHistory.length > 0 && (
              <div className="space-y-2">
                <h4 className="font-bold text-slate-900">Nhật ký kiểm toán (AuditLog)</h4>
                <div className="divide-y rounded-lg border border-slate-200 max-h-52 overflow-y-auto text-xs">
                  {doc.auditHistory.map((a) => (
                    <div key={a.id} className="p-2.5 space-y-0.5">
                      <div className="flex flex-wrap justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-900">{a.action}</span>
                        <span className="text-slate-500">{formatDateTime(a.createdAt)}</span>
                      </div>
                      <div className="text-slate-600">
                        Người thực hiện: {a.actorUser?.fullName || 'Hệ thống'} ({a.actorRole || '—'})
                      </div>
                      {a.reason && <div className="text-rose-700">Lý do: {a.reason}</div>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      <Modal
        isOpen={reasonAction !== null}
        onClose={() => !busy && setReasonAction(null)}
        title={
          reasonAction === 'reject'
            ? 'Từ Chối Tài Liệu Chờ Duyệt'
            : reasonAction === 'request_changes'
              ? 'Yêu Cầu Chỉnh Sửa Tài Liệu'
              : 'Thu Hồi Tài Liệu Đang Phát Hành'
        }
        maxWidth="md"
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => setReasonAction(null)}>
              Hủy bỏ
            </Button>
            <Button
              variant={reasonAction === 'request_changes' ? 'primary' : 'danger'}
              isLoading={busy}
              disabled={busy || Boolean(validateReviewReason(reasonText))}
              onClick={() => void handleConfirmReasonAction()}
            >
              Xác nhận
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {reasonError && <AlertBanner type="error" message={reasonError} onClose={() => setReasonError('')} />}
          <label htmlFor="km-review-reason" className="block text-xs font-bold text-slate-700">
            Lý do / nội dung phản hồi <span className="text-rose-500">*</span>
          </label>
          <textarea
            id="km-review-reason"
            rows={4}
            maxLength={500}
            value={reasonText}
            onChange={(e) => setReasonText(e.target.value)}
            placeholder="Nhập tối thiểu 5 ký tự mô tả rõ lý do..."
            className="w-full p-3 border border-slate-300 rounded-lg text-sm"
          />
          <div className="text-xs text-slate-500 text-right">
            {reasonText.trim().length}/500 ký tự
          </div>
        </div>
      </Modal>
    </>
  );
};
