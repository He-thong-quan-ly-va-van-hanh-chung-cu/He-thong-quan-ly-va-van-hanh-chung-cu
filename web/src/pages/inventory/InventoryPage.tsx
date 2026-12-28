import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { API_ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../contexts/AuthContext';
import { ApiEnvelope } from '../../utils/auth';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  FeatureHeader,
  LoadingSpinner,
  Modal,
} from '../../components/common';

export const InventoryPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('inventory.manage');
  const canReceipt = hasPermission('inventory.receipt');
  const canIssue = hasPermission('inventory.issue');
  const canAdjust = hasPermission('inventory.adjust');

  const [tab, setTab] = useState<'ITEMS' | 'LEDGER'>('ITEMS');
  const [items, setItems] = useState<any[]>([]);
  const [txs, setTxs] = useState<any[]>([]);
  const [lowOnly, setLowOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [itemOpen, setItemOpen] = useState(false);
  const [itemForm, setItemForm] = useState({ sku: '', name: '', category: 'Điện', unit: 'cái', minimumStock: '5', initialQuantity: '0', storageLocation: '' });

  const [txModal, setTxModal] = useState<{ type: 'RECEIPT' | 'ISSUE' | 'RETURN' | 'ADJUSTMENT'; item: any } | null>(null);
  const [txForm, setTxForm] = useState({ quantity: '', direction: 'INCREASE', workOrderId: '', vendorId: '', reason: '' });
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const p = new URLSearchParams({ limit: '50' });
      if (search.trim()) p.set('search', search.trim());
      if (lowOnly) p.set('lowStockOnly', 'true');
      const [iRes, tRes] = await Promise.all([
        axiosClient.get(`${API_ENDPOINTS.INVENTORY.ITEMS}?${p.toString()}`) as Promise<ApiEnvelope<any[]>>,
        axiosClient.get(`${API_ENDPOINTS.INVENTORY.TRANSACTIONS}?limit=50`) as Promise<ApiEnvelope<any[]>>,
      ]);
      setItems(Array.isArray(iRes?.data) ? iRes.data : []);
      setTxs(Array.isArray(tRes?.data) ? tRes.data : []);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải dữ liệu kho.');
    } finally {
      setLoading(false);
    }
  }, [search, lowOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      await axiosClient.post(API_ENDPOINTS.INVENTORY.ITEMS, itemForm);
      setItemOpen(false);
      setItemForm({ sku: '', name: '', category: 'Điện', unit: 'cái', minimumStock: '5', initialQuantity: '0', storageLocation: '' });
      setNotice({ type: 'success', text: 'Đã tạo vật tư mới.' });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Không thể tạo vật tư.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!txModal || submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const url =
        txModal.type === 'RECEIPT'
          ? API_ENDPOINTS.INVENTORY.RECEIPT
          : txModal.type === 'ISSUE'
            ? API_ENDPOINTS.INVENTORY.ISSUE
            : txModal.type === 'RETURN'
              ? API_ENDPOINTS.INVENTORY.RETURN
              : API_ENDPOINTS.INVENTORY.ADJUSTMENT;
      await axiosClient.post(url, {
        inventoryItemId: txModal.item.id,
        quantity: txForm.quantity,
        direction: txModal.type === 'ADJUSTMENT' ? txForm.direction : undefined,
        workOrderId: txForm.workOrderId ? Number(txForm.workOrderId) : undefined,
        vendorId: txForm.vendorId ? Number(txForm.vendorId) : undefined,
        reason: txForm.reason.trim(),
      });
      setTxModal(null);
      setTxForm({ quantity: '', direction: 'INCREASE', workOrderId: '', vendorId: '', reason: '' });
      setNotice({ type: 'success', text: `Đã ghi nhận giao dịch ${txModal.type}.` });
      await load();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Giao dịch kho thất bại.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <FeatureHeader
        accent="amber"
        eyebrow="Tài sản & Thiết bị"
        title="Quản Lý Kho & Vật Tư"
        description="Sổ cái bất biến Receipt/Issue/Return/Adjustment với khóa nguyên tử chống âm kho và cảnh báo tồn tối thiểu."
      />

      {notice && <AlertBanner type={notice.type} message={notice.text} onClose={() => setNotice(null)} />}
      {error && <AlertBanner type="error" message={error} />}

      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200">
        <div className="flex gap-2">
          <Button size="sm" variant={tab === 'ITEMS' ? 'primary' : 'secondary'} onClick={() => setTab('ITEMS')}>Danh mục ({items.length})</Button>
          <Button size="sm" variant={tab === 'LEDGER' ? 'primary' : 'secondary'} onClick={() => setTab('LEDGER')}>Sổ cái giao dịch ({txs.length})</Button>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm SKU / tên vật tư..." className="h-9 px-3 border rounded-lg text-sm" />
          <label className="text-xs flex items-center gap-1.5">
            <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
            Chỉ hiện sắp hết
          </label>
          {canManage && <Button size="sm" variant="primary" onClick={() => setItemOpen(true)}>+ Thêm vật tư</Button>}
        </div>
      </div>

      {loading ? (
        <LoadingSpinner text="Đang tải dữ liệu kho..." />
      ) : tab === 'ITEMS' ? (
        items.length === 0 ? (
          <EmptyState title="Chưa có vật tư" description="Không có vật tư phù hợp bộ lọc." />
        ) : (
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="bg-slate-50 border-b text-xs font-bold uppercase text-slate-600">
                    <th className="px-4 py-3">SKU / Tên</th>
                    <th className="px-4 py-3">Tồn hiện tại</th>
                    <th className="px-4 py-3">Tối thiểu</th>
                    <th className="px-4 py-3">Trạng thái</th>
                    <th className="px-4 py-3 text-right">Giao dịch</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((it) => (
                    <tr key={it.id}>
                      <td className="px-4 py-3">
                        <div className="font-mono text-xs font-bold text-amber-700">{it.sku}</div>
                        <div className="font-semibold">{it.name}</div>
                      </td>
                      <td className="px-4 py-3 font-mono font-bold">{it.quantityOnHand} {it.unit}</td>
                      <td className="px-4 py-3 font-mono text-xs">{it.minimumStock} {it.unit}</td>
                      <td className="px-4 py-3">
                        {it.isLowStock ? <Badge variant="danger">Sắp hết</Badge> : <Badge variant="success">Đủ tồn</Badge>}
                      </td>
                      <td className="px-4 py-3 text-right space-x-1">
                        {canReceipt && <Button size="sm" variant="secondary" onClick={() => setTxModal({ type: 'RECEIPT', item: it })}>Nhập</Button>}
                        {canIssue && <Button size="sm" variant="primary" onClick={() => setTxModal({ type: 'ISSUE', item: it })}>Xuất</Button>}
                        {canIssue && <Button size="sm" variant="secondary" onClick={() => setTxModal({ type: 'RETURN', item: it })}>Trả</Button>}
                        {canAdjust && <Button size="sm" variant="danger" onClick={() => setTxModal({ type: 'ADJUSTMENT', item: it })}>Điều chỉnh</Button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="bg-slate-50 border-b font-bold uppercase text-slate-600">
                  <th className="px-4 py-3">Loại</th>
                  <th className="px-4 py-3">Vật tư</th>
                  <th className="px-4 py-3">Số lượng</th>
                  <th className="px-4 py-3">Trước → Sau</th>
                  <th className="px-4 py-3">Lý do</th>
                  <th className="px-4 py-3">Người thực hiện</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {txs.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-2.5"><Badge variant={t.transactionType === 'ISSUE' ? 'warning' : t.transactionType === 'ADJUSTMENT' ? 'danger' : 'success'}>{t.transactionType}</Badge></td>
                    <td className="px-4 py-2.5 font-mono">{t.inventoryItem?.sku}</td>
                    <td className="px-4 py-2.5 font-mono font-bold">{t.quantity}</td>
                    <td className="px-4 py-2.5 font-mono">{t.quantityBefore} → {t.quantityAfter}</td>
                    <td className="px-4 py-2.5">{t.reason}</td>
                    <td className="px-4 py-2.5">{t.performedBy?.fullName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal isOpen={itemOpen} onClose={() => setItemOpen(false)} title="Thêm Vật Tư Kho Mới">
        <form onSubmit={handleCreateItem} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <input required placeholder="SKU *" value={itemForm.sku} onChange={(e) => setItemForm({ ...itemForm, sku: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            <input required placeholder="Đơn vị *" value={itemForm.unit} onChange={(e) => setItemForm({ ...itemForm, unit: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
          </div>
          <input required placeholder="Tên vật tư *" value={itemForm.name} onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          <div className="grid grid-cols-3 gap-2">
            <input required placeholder="Danh mục" value={itemForm.category} onChange={(e) => setItemForm({ ...itemForm, category: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            <input type="number" min="0" step="0.001" placeholder="Tồn tối thiểu" value={itemForm.minimumStock} onChange={(e) => setItemForm({ ...itemForm, minimumStock: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
            <input type="number" min="0" step="0.001" placeholder="Tồn đầu kỳ" value={itemForm.initialQuantity} onChange={(e) => setItemForm({ ...itemForm, initialQuantity: e.target.value })} className="h-10 px-3 border rounded-lg text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setItemOpen(false)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Lưu vật tư</Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={txModal !== null} onClose={() => setTxModal(null)} title={`${txModal?.type || ''} — ${txModal?.item?.sku || ''}`}>
        <form onSubmit={handleTx} className="space-y-3">
          {txModal?.type === 'ADJUSTMENT' && (
            <select value={txForm.direction} onChange={(e) => setTxForm({ ...txForm, direction: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm bg-white">
              <option value="INCREASE">Điều chỉnh tăng</option>
              <option value="DECREASE">Điều chỉnh giảm</option>
            </select>
          )}
          <input required type="number" min="0.001" step="0.001" placeholder="Số lượng *" value={txForm.quantity} onChange={(e) => setTxForm({ ...txForm, quantity: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          {(txModal?.type === 'ISSUE' || txModal?.type === 'RETURN') && (
            <input type="number" min="1" placeholder="ID WorkOrder (nếu có)" value={txForm.workOrderId} onChange={(e) => setTxForm({ ...txForm, workOrderId: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          )}
          {txModal?.type === 'RECEIPT' && (
            <input type="number" min="1" placeholder="ID Nhà cung cấp (nếu có)" value={txForm.vendorId} onChange={(e) => setTxForm({ ...txForm, vendorId: e.target.value })} className="w-full h-10 px-3 border rounded-lg text-sm" />
          )}
          <textarea required minLength={3} rows={2} placeholder="Lý do giao dịch *" value={txForm.reason} onChange={(e) => setTxForm({ ...txForm, reason: e.target.value })} className="w-full p-3 border rounded-lg text-sm" />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setTxModal(null)}>Hủy</Button>
            <Button variant="primary" type="submit" isLoading={submitting}>Ghi nhận</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
