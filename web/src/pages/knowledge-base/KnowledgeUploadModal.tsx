import React, { useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope } from '../../utils/auth';
import { executeDirectSignedUpload } from '../../utils/mediaUpload';
import {
  KM_CATEGORY_LABELS,
  KM_DEPARTMENT_LABELS,
  KM_MAX_CONTENT_LENGTH,
  KM_MAX_DESCRIPTION_LENGTH,
  validateKnowledgeFormInput,
  validateKnowledgeUploadFile,
} from '../../utils/knowledgeBase';
import { AlertBanner, Button, Modal } from '../../components/common';
import { EMPTY_KM_FORM, KmDocumentRecord, KmUploadFormState } from './types';

interface KnowledgeUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialForm: KmUploadFormState;
  canUploadMedia: boolean;
  onSaved: (savedDoc: KmDocumentRecord, actionLabel: string) => void;
}

export const KnowledgeUploadModal: React.FC<KnowledgeUploadModalProps> = ({
  isOpen,
  onClose,
  initialForm,
  canUploadMedia,
  onSaved,
}) => {
  const { activeUser } = useAuth();
  const isStaffScoped = activeUser?.role === 'STAFF' && Boolean(activeUser.department);
  const [form, setForm] = useState<KmUploadFormState>(EMPTY_KM_FORM);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileHint, setFileHint] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setForm({
        ...initialForm,
        ...(isStaffScoped && activeUser?.department ? { ownerDepartment: activeUser.department } : {}),
      });
      setSelectedFile(null);
      setFileHint('');
      setError('');
    }
  }, [activeUser?.department, initialForm, isOpen, isStaffScoped]);

  const isEditMode = Boolean(form.id);
  const isNewVersionMode = Boolean(form.previousVersionId && !form.id);
  const isInternalSop = form.category === 'INTERNAL_SOP';

  const handleCategoryChange = (nextCategory: string) => {
    setForm((prev) => ({
      ...prev,
      category: nextCategory,
      visibility: nextCategory === 'INTERNAL_SOP' ? 'STAFF_ONLY' : prev.visibility,
    }));
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setError('');
    setFileHint('');
    const file = e.target.files?.[0] || null;
    if (!file) {
      setSelectedFile(null);
      return;
    }

    const check = validateKnowledgeUploadFile(file);
    if (!check.isValid) {
      e.target.value = '';
      setSelectedFile(null);
      setError(check.error || 'Tệp không hợp lệ.');
      return;
    }

    if (check.kind === 'text_import') {
      try {
        const text = await file.text();
        if (text.length > KM_MAX_CONTENT_LENGTH) {
          e.target.value = '';
          setError(`Nội dung tệp .${check.extension} vượt quá ${KM_MAX_CONTENT_LENGTH.toLocaleString('vi-VN')} ký tự.`);
          return;
        }
        setForm((prev) => ({
          ...prev,
          content: text,
          title: prev.title || file.name.replace(/\.[^.]+$/, ''),
        }));
        setSelectedFile(null);
        setFileHint(`Đã nạp nội dung từ ${file.name} (${text.length.toLocaleString('vi-VN')} ký tự). Vui lòng kiểm tra trước khi lưu.`);
      } catch {
        setError('Không thể đọc nội dung tệp văn bản UTF-8.');
      }
      return;
    }

    if (!canUploadMedia) {
      e.target.value = '';
      setSelectedFile(null);
      setError('Tài khoản của bạn chưa được cấp quyền media.upload_documents để tải tệp PDF/ảnh lên kho bảo mật.');
      return;
    }

    setSelectedFile(file);
    setFileHint(`Sẵn sàng tải lên bảo mật (Signed Upload): ${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB).`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError('');

    const hasAttachment = Boolean(selectedFile || form.existingMediaAssetId);
    const valErr = validateKnowledgeFormInput(form, hasAttachment);
    if (valErr) {
      setError(valErr);
      return;
    }

    setSubmitting(true);
    try {
      let mediaAssetId: number | undefined = form.existingMediaAssetId ?? undefined;
      if (selectedFile) {
        const uploaded = await executeDirectSignedUpload(selectedFile, {
          purpose: 'documents',
          apiClient: axiosClient,
        });
        mediaAssetId = uploaded.id;
      }

      const payload: Record<string, unknown> = {
        title: form.title.trim(),
        documentCode: form.documentCode.trim().toUpperCase() || undefined,
        category: form.category,
        visibility: isInternalSop ? 'STAFF_ONLY' : form.visibility,
        ownerDepartment: form.ownerDepartment || undefined,
        sourceAuthority: form.sourceAuthority.trim() || undefined,
        sourceReference: form.sourceReference.trim() || undefined,
        effectiveFrom: form.effectiveFrom ? `${form.effectiveFrom}T00:00:00.000Z` : null,
        effectiveTo: form.effectiveTo ? `${form.effectiveTo}T23:59:59.999Z` : null,
        lastReviewedAt: form.lastReviewedAt ? `${form.lastReviewedAt}T00:00:00.000Z` : undefined,
        description: form.description.trim() || null,
        content: form.content.trim() || null,
        ...(mediaAssetId !== undefined ? { mediaAssetId } : {}),
        ...(isNewVersionMode ? { previousVersionId: form.previousVersionId } : {}),
      };

      const res = (isEditMode && form.id
        ? await axiosClient.put(API_ENDPOINTS.DOCUMENTS.UPDATE(form.id), payload)
        : await axiosClient.post(API_ENDPOINTS.DOCUMENTS.CREATE, payload)) as unknown as ApiEnvelope<KmDocumentRecord>;

      const saved = res?.data;
      if (!saved?.id) {
        throw new Error('Máy chủ không trả về thông tin tài liệu sau khi lưu.');
      }

      // Tự động chạy trích xuất xem trước sau khi lưu (không ghi đè nguồn gốc)
      try {
        await axiosClient.post(API_ENDPOINTS.DOCUMENTS.EXTRACT_PREVIEW(saved.id));
      } catch {
        // Không chặn thao tác lưu nếu bước trích xuất xem trước gặp lỗi tạm thời
      }

      const label = isEditMode
        ? 'Đã cập nhật bản nháp và làm mới xem trước trích xuất.'
        : isNewVersionMode
          ? `Đã tạo phiên bản mới (v${saved.version}) và làm mới xem trước trích xuất.`
          : 'Đã tạo bản nháp tài liệu và chạy kiểm tra trích xuất xem trước.';
      onSaved(saved, label);
    } catch (err: any) {
      setError(err?.message || 'Không thể lưu tài liệu lúc này.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => !submitting && onClose()}
      title={
        isEditMode
          ? `Chỉnh Sửa Bản Nháp #${form.id}`
          : isNewVersionMode
            ? `Tạo Phiên Bản Mới (từ #${form.previousVersionId})`
            : 'Tải Lên / Tạo Tài Liệu Tri Thức Mới'
      }
      maxWidth="2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}

        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
          <strong>Định dạng hỗ trợ (Wave 1):</strong> Nhập văn bản <code>.md</code> / <code>.txt</code> UTF-8 (≤ 100.000 ký tự) hoặc đính kèm bảo mật <code>.pdf</code> (≤ 10 MB, ≤ 100 trang) / ảnh <code>.jpg, .jpeg, .png, .webp</code> (≤ 10 MB). <strong>Không hỗ trợ</strong> <code>.docx</code>, <code>.doc</code>, <code>.xlsx</code>. PDF scan không có lớp văn bản sẽ chuyển vào <em>Cần rà soát thủ công</em>.
        </div>

        <div>
          <label htmlFor="km-doc-title" className="block text-xs font-bold text-slate-700 mb-1">
            Tiêu đề tài liệu <span className="text-rose-500">*</span>
          </label>
          <input
            id="km-doc-title"
            required
            maxLength={200}
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            placeholder="Ví dụ: Nội quy quản lý sử dụng tòa nhà"
            className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="km-doc-code" className="block text-xs font-bold text-slate-700 mb-1">
              Mã tài liệu (bắt buộc khi gửi duyệt)
            </label>
            <input
              id="km-doc-code"
              value={form.documentCode}
              readOnly={Boolean(isNewVersionMode && form.documentCode)}
              onChange={(e) => setForm({ ...form, documentCode: e.target.value.toUpperCase() })}
              placeholder="VD: DOC-REG-001"
              className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono read-only:bg-slate-100"
            />
          </div>
          <div>
            <label htmlFor="km-doc-category" className="block text-xs font-bold text-slate-700 mb-1">
              Danh mục
            </label>
            <select
              id="km-doc-category"
              value={form.category}
              onChange={(e) => handleCategoryChange(e.target.value)}
              className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm bg-white"
            >
              {Object.entries(KM_CATEGORY_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="km-doc-visibility" className="block text-xs font-bold text-slate-700 mb-1">
              Phạm vi hiển thị
            </label>
            <select
              id="km-doc-visibility"
              value={isInternalSop ? 'STAFF_ONLY' : form.visibility}
              disabled={isInternalSop}
              onChange={(e) => setForm({ ...form, visibility: e.target.value as 'RESIDENTS' | 'STAFF_ONLY' })}
              className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm bg-white disabled:bg-slate-100"
            >
              <option value="RESIDENTS">Cư dân (RESIDENTS)</option>
              <option value="STAFF_ONLY">Nội bộ BQL (STAFF_ONLY)</option>
            </select>
            {isInternalSop && (
              <p className="text-[11px] text-rose-600 mt-1">
                INTERNAL_SOP luôn bắt buộc là STAFF_ONLY.
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="km-doc-authority" className="block text-xs font-bold text-slate-700 mb-1">
              Cơ quan/bộ phận ban hành
            </label>
            <input
              id="km-doc-authority"
              value={form.sourceAuthority}
              onChange={(e) => setForm({ ...form, sourceAuthority: e.target.value })}
              placeholder="VD: Ban Quản Lý Tòa Nhà"
              className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label htmlFor="km-doc-reference" className="block text-xs font-bold text-slate-700 mb-1">
              Số hiệu / nguồn tham chiếu
            </label>
            <input
              id="km-doc-reference"
              value={form.sourceReference}
              onChange={(e) => setForm({ ...form, sourceReference: e.target.value })}
              placeholder="VD: QĐ-01/2026/BQL"
              className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label htmlFor="km-doc-dept" className="block text-xs font-bold text-slate-700 mb-1">
              Phòng ban phụ trách
            </label>
            <select
              id="km-doc-dept"
              value={isStaffScoped && activeUser?.department ? activeUser.department : form.ownerDepartment}
              disabled={isStaffScoped}
              onChange={(e) => setForm({ ...form, ownerDepartment: e.target.value })}
              className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm bg-white disabled:bg-slate-100"
            >
              <option value="">-- Theo người tạo --</option>
              {Object.entries(KM_DEPARTMENT_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            {isStaffScoped && (
              <p className="text-[11px] text-slate-500 mt-1">
                Khóa theo phòng ban phụ trách của bạn ({activeUser?.department}).
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="km-doc-from" className="block text-xs font-bold text-slate-700 mb-1">
              Hiệu lực từ (UTC)
            </label>
            <input
              id="km-doc-from"
              type="date"
              value={form.effectiveFrom}
              onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })}
              className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label htmlFor="km-doc-to" className="block text-xs font-bold text-slate-700 mb-1">
              Hiệu lực đến (UTC)
            </label>
            <input
              id="km-doc-to"
              type="date"
              value={form.effectiveTo}
              onChange={(e) => setForm({ ...form, effectiveTo: e.target.value })}
              className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label htmlFor="km-doc-reviewed" className="block text-xs font-bold text-slate-700 mb-1">
              Ngày rà soát gần nhất
            </label>
            <input
              id="km-doc-reviewed"
              type="date"
              value={form.lastReviewedAt}
              onChange={(e) => setForm({ ...form, lastReviewedAt: e.target.value })}
              className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
            />
          </div>
        </div>

        <div>
          <div className="flex justify-between text-xs font-bold text-slate-700 mb-1">
            <label htmlFor="km-doc-desc">Mô tả ngắn</label>
            <span className="font-mono text-slate-400">
              {form.description.length}/{KM_MAX_DESCRIPTION_LENGTH}
            </span>
          </div>
          <input
            id="km-doc-desc"
            maxLength={KM_MAX_DESCRIPTION_LENGTH}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="Tóm tắt phạm vi áp dụng của tài liệu..."
            className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
          />
        </div>

        <div>
          <label htmlFor="km-doc-file" className="block text-xs font-bold text-slate-700 mb-1">
            Tải tệp nguồn (.md, .txt, .pdf, ảnh JPG/PNG/WebP)
          </label>
          <input
            id="km-doc-file"
            type="file"
            onChange={(e) => void handleFileChange(e)}
            className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:text-indigo-700 file:font-semibold hover:file:bg-indigo-100"
          />
          {fileHint && <p className="text-xs text-emerald-700 mt-1">{fileHint}</p>}
          {form.existingMediaAssetId && !selectedFile && (
            <p className="text-xs text-slate-500 mt-1">
              Đang giữ tệp đính kèm gốc bất biến (#asset {form.existingMediaAssetId}).
            </p>
          )}
        </div>

        <div>
          <div className="flex justify-between text-xs font-bold text-slate-700 mb-1">
            <label htmlFor="km-doc-content">Nội dung văn bản / Markdown gốc</label>
            <span className={form.content.length > KM_MAX_CONTENT_LENGTH ? 'font-mono text-rose-600' : 'font-mono text-slate-400'}>
              {form.content.length.toLocaleString('vi-VN')}/{KM_MAX_CONTENT_LENGTH.toLocaleString('vi-VN')}
            </span>
          </div>
          <textarea
            id="km-doc-content"
            rows={7}
            maxLength={KM_MAX_CONTENT_LENGTH}
            value={form.content}
            onChange={(e) => setForm({ ...form, content: e.target.value })}
            placeholder="# Tiêu đề mục&#10;Dán nội dung Markdown hoặc nạp từ tệp .md/.txt..."
            className="w-full p-3 border border-slate-300 rounded-lg text-sm font-mono outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-200">
          <Button type="button" variant="secondary" disabled={submitting} onClick={onClose}>
            Hủy bỏ
          </Button>
          <Button type="submit" variant="primary" isLoading={submitting}>
            {isEditMode ? 'Lưu bản nháp' : isNewVersionMode ? 'Tạo phiên bản mới' : 'Tạo bản nháp & Xem trước'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
