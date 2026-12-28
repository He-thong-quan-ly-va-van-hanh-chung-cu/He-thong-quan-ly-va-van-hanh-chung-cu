import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope } from '../../utils/auth';
import {
  ActionPromptModal,
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  FeatureHeader,
  LoadingSpinner,
  Modal,
} from '../../components/common';

export const ChecklistsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('checklists.manage_templates');
  const canExecute = hasPermission('checklists.execute');
  const canReview = hasPermission('checklists.review');
  const canReopen = hasPermission('checklists.reopen');

  const [tab, setTab] = useState<'RUNS' | 'TEMPLATES'>('RUNS');
  const [runs, setRuns] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [tplOpen, setTplOpen] = useState(false);
  const [tplForm, setTplForm] = useState({ templateCode: '', name: '', category: 'CLEANING', department: 'OPERATIONS', firstItemTitle: '' });
  const [activeRun, setActiveRun] = useState<any | null>(null);
  const [failTarget, setFailTarget] = useState<{ runId: number; itemId: number; title?: string } | null>(null);
  const [reopenTarget, setReopenTarget] = useState<any | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [tRes, rRes] = await Promise.all([
        axiosClient.get(`${API_ENDPOINTS.CHECKLISTS.TEMPLATES}?limit=50`) as Promise<ApiEnvelope<any[]>>,
        axiosClient.get(`${API_ENDPOINTS.CHECKLISTS.RUNS}?limit=50`) as Promise<ApiEnvelope<any[]>>,
      ]);
      setTemplates(Array.isArray(tRes?.data) ? tRes.data : []);
      setRuns(Array.isArray(rRes?.data) ? rRes.data : []);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải dữ liệu checklist.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      await axiosClient.post(API_ENDPOINTS.CHECKLISTS.TEMPLATES, {
        templateCode: tplForm.templateCode.trim().toUpperCase(),
        name: tplForm.name.trim(),
        category: tplForm.category.trim().toUpperCase(),
        department: tplForm.department,
        frequency: 'DAILY',
        items: [{ orderIndex: 1, title: tplForm.firstItemTitle.trim(), isRequired: true, requiresNoteOnFailure: true }],
      });
      setTplOpen(false);
      setTplForm({ templateCode: '', name: '', category: 'CLEANING', department: 'OPERATIONS', firstItemTitle: '' });
      setNotice({ type: 'success', text: 'Đã tạo bản nháp mẫu checklist.' });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Tạo mẫu checklist thất bại.' });
    } finally {
      setSubmitting(false);
    }
  };

  const act = async (url: string, msg: string, body?: any) => {
    setNotice(null);
    try {
      await axiosClient.post(url, body);
      setNotice({ type: 'success', text: msg });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Thao tác thất bại.' });
    }
  };

  const updateItemResult = async (runId: number, itemId: number, result: 'PASS' | 'FAIL' | 'NOT_APPLICABLE', failNotes?: string) => {
    try {
      await axiosClient.put(API_ENDPOINTS.CHECKLISTS.RUN_ITEM(runId, itemId), { result, notes: failNotes });
      await load();
      const fresh = (await axiosClient.get(API_ENDPOINTS.CHECKLISTS.RUN_DETAIL(runId))) as unknown as ApiEnvelope<any>;
      if (fresh?.data) setActiveRun(fresh.data);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể cập nhật mục.' });
    }
  };

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="cyan"
        eyebrow="Ca trực & An ninh"
        title="Checklist Vận Hành"
        description="Quản lý mẫu checklist theo phiên bản (versioning), sinh lượt chạy idempotent và lưu snapshot bảo toàn lịch sử."
      />

      {notice && <AlertBanner type={notice.type} message={notice.text} onClose={() => setNotice(null)} />}
      {error && <AlertBanner type="error" message={error} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <Button size="sm" variant={tab === 'RUNS' ? 'primary' : 'secondary'} onClick={() => setTab('RUNS')}>
            Lượt thực hiện ({runs.length})
          </Button>
          <Button size="sm" variant={tab === 'TEMPLATES' ? 'primary' : 'secondary'} onClick={() => setTab('TEMPLATES')}>
            Mẫu checklist ({templates.length})
          </Button>
        </div>
        {canManage && <Button size="sm" variant="primary" onClick={() => setTplOpen(true)}>+ Tạo mẫu</Button>}
      </div>

      {loading ? (
        <LoadingSpinner text="Đang tải checklist..." />
      ) : tab === 'TEMPLATES' ? (
        templates.length === 0 ? (
          <EmptyState title="Chưa có mẫu checklist" description="Bắt đầu bằng cách tạo bản nháp mẫu checklist." />
        ) : (
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="bg-slate-50 border-b text-xs font-bold uppercase text-slate-600">
                    <th className="px-4 py-3">Mã / Phiên bản</th>
                    <th className="px-4 py-3">Tên mẫu</th>
                    <th className="px-4 py-3">Phòng ban</th>
                    <th className="px-4 py-3">Trạng thái</th>
                    <th className="px-4 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {templates.map((t) => (
                    <tr key={t.id}>
                      <td className="px-4 py-3 font-mono text-xs font-bold text-cyan-700">{t.templateCode} · v{t.version}</td>
                      <td className="px-4 py-3 font-semibold">{t.name}</td>
                      <td className="px-4 py-3 text-xs">{t.department}</td>
                      <td className="px-4 py-3"><Badge variant={t.status === 'PUBLISHED' ? 'success' : t.status === 'ARCHIVED' ? 'neutral' : 'warning'}>{t.status}</Badge></td>
                      <td className="px-4 py-3 text-right space-x-1">
                        {canManage && t.status === 'DRAFT' && (
                          <Button size="sm" variant="primary" onClick={() => void act(API_ENDPOINTS.CHECKLISTS.TEMPLATE_PUBLISH(t.id), 'Đã phát hành mẫu.')}>Phát hành</Button>
                        )}
                        {canExecute && t.status === 'PUBLISHED' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void act(API_ENDPOINTS.CHECKLISTS.RUN_GENERATE, 'Đã sinh lượt checklist.', { templateId: t.id, scheduleKey: new Date().toISOString().slice(0, 10) })}
                          >
                            Sinh lượt hôm nay
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )
      ) : runs.length === 0 ? (
        <EmptyState title="Chưa có lượt checklist" description="Chọn một mẫu đã phát hành để sinh lượt kiểm tra." />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="bg-slate-50 border-b text-xs font-bold uppercase text-slate-600">
                  <th className="px-4 py-3">Mã Run</th>
                  <th className="px-4 py-3">Mẫu (Snapshot v.)</th>
                  <th className="px-4 py-3">Phòng ban</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-mono text-xs font-bold text-cyan-700">{r.runNumber}</td>
                    <td className="px-4 py-3">{r.template?.name} <span className="text-xs text-slate-500">(v{r.templateVersion})</span></td>
                    <td className="px-4 py-3 text-xs">{r.assignedDepartment}</td>
                    <td className="px-4 py-3"><Badge variant={r.status === 'REVIEWED' ? 'success' : r.status === 'SUBMITTED' ? 'warning' : 'neutral'}>{r.status}</Badge></td>
                    <td className="px-4 py-3 text-right space-x-1">
                      <Button size="sm" variant="secondary" onClick={() => setActiveRun(r)}>Chi tiết</Button>
                      {canExecute && (r.status === 'SCHEDULED' || r.status === 'IN_PROGRESS') && (
                        <Button size="sm" variant="primary" onClick={() => void act(API_ENDPOINTS.CHECKLISTS.RUN_SUBMIT(r.id), 'Đã nộp checklist.')}>Nộp</Button>
                      )}
                      {canReview && r.status === 'SUBMITTED' && (
                        <Button size="sm" variant="primary" onClick={() => void act(API_ENDPOINTS.CHECKLISTS.RUN_REVIEW(r.id), 'Đã duyệt checklist.')}>Duyệt</Button>
                      )}
                      {canReopen && (r.status === 'REVIEWED' || r.status === 'SUBMITTED') && (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => setReopenTarget(r)}
                        >
                          Mở lại
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal isOpen={tplOpen} onClose={() => setTplOpen(false)} title="Tạo Mẫu Checklist Mới">
        <form onSubmit={handleCreateTemplate} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <input required placeholder="Mã mẫu (VD: CHK-VS-01) *" value={tplForm.templateCode} onChange={(e) => setTplForm({ ...tplForm, templateCode: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            <select value={tplForm.department} onChange={(e) => setTplForm({ ...tplForm, department: e.target.value })} className="h-10 px-3 border rounded-lg text-sm bg-white">
              <option value="OPERATIONS">OPERATIONS</option>
              <option value="SECURITY">SECURITY</option>
              <option value="TECHNICAL">TECHNICAL</option>
              <option value="RECEPTION">RECEPTION</option>
            </select>
          </div>
          <input required placeholder="Tên mẫu checklist *" value={tplForm.name} onChange={(e) => setTplForm({ ...tplForm, name: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <input required placeholder="Mục kiểm tra đầu tiên *" value={tplForm.firstItemTitle} onChange={(e) => setTplForm({ ...tplForm, firstItemTitle: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setTplOpen(false)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Lưu mẫu nháp</Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={activeRun !== null} onClose={() => setActiveRun(null)} title={`Checklist ${activeRun?.runNumber || ''}`}>
        <div className="space-y-3">
          {(activeRun?.items || []).map((it: any) => (
            <div key={it.id} className="p-3 border rounded-lg flex flex-wrap items-center justify-between gap-2 text-sm">
              <div>
                <div className="font-semibold">#{it.orderIndex} {it.titleSnapshot}</div>
                {it.notes && <div className="text-xs text-slate-600">Ghi chú: {it.notes}</div>}
              </div>
              <div className="flex items-center gap-1">
                <Badge variant={it.result === 'PASS' ? 'success' : it.result === 'FAIL' ? 'danger' : 'neutral'}>{it.result}</Badge>
                {canExecute && (activeRun.status === 'SCHEDULED' || activeRun.status === 'IN_PROGRESS') && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => void updateItemResult(activeRun.id, it.id, 'PASS')}>PASS</Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => setFailTarget({ runId: activeRun.id, itemId: it.id, title: it.titleSnapshot })}
                    >
                      FAIL
                    </Button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </Modal>

      <ActionPromptModal
        isOpen={Boolean(failTarget)}
        onClose={() => setFailTarget(null)}
        title="Ghi nhận lỗi mục kiểm tra"
        description={failTarget?.title ? `Mục: ${failTarget.title}` : undefined}
        fieldLabel="Mô tả lỗi bắt buộc"
        fieldPlaceholder="Nhập mô tả lỗi tối thiểu 3 ký tự..."
        confirmLabel="Xác nhận FAIL"
        confirmVariant="danger"
        minLength={3}
        isLoading={submitting}
        onConfirm={async ({ primary }) => {
          if (!failTarget) return;
          setSubmitting(true);
          try {
            await updateItemResult(failTarget.runId, failTarget.itemId, 'FAIL', primary);
            setFailTarget(null);
          } finally {
            setSubmitting(false);
          }
        }}
      />

      <ActionPromptModal
        isOpen={Boolean(reopenTarget)}
        onClose={() => setReopenTarget(null)}
        title={`Mở lại lượt checklist ${reopenTarget?.runNumber || ''}`}
        description="Bắt buộc nhập lý do mở lại để lưu lịch sử kiểm tra."
        fieldLabel="Lý do mở lại"
        fieldPlaceholder="Nhập lý do tối thiểu 5 ký tự..."
        confirmLabel="Xác nhận mở lại"
        confirmVariant="danger"
        minLength={5}
        isLoading={submitting}
        onConfirm={async ({ primary }) => {
          if (!reopenTarget) return;
          setSubmitting(true);
          try {
            await act(API_ENDPOINTS.CHECKLISTS.RUN_REOPEN(reopenTarget.id), 'Đã mở lại.', { reason: primary });
            setReopenTarget(null);
          } finally {
            setSubmitting(false);
          }
        }}
      />
    </div>
  );
};
