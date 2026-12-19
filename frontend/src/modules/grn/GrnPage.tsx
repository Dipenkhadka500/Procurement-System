import React, { useCallback, useEffect, useState } from 'react';
import { Plus, FileSpreadsheet, FileText } from 'lucide-react';
import { apiGet, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import {
  exportVoucherToExcel,
  exportVoucherToPdf,
  formatCurrency,
  formatDate,
  formatNumber,
  todayIso,
} from '../../utils/formatters';

interface GrnRow {
  id: string;
  grn_number: string;
  grn_date: string;
  po_number: string;
  supplier_name: string;
  warehouse_name: string;
  invoice_number: string;
  invoice_date: string;
  currency: string;
  total_value_npr: number;
  status: string;
  items: Array<{
    id: string;
    item_code: string;
    item_name: string;
    quantity: number;
    unit_symbol: string;
    batch_number: string;
    storage_location: string;
  }>;
}

interface ApprovedPoOption {
  id: string;
  po_number: string;
  supplier_name: string;
  currency: string;
  status: string;
  items: Array<{
    id: string;
    item_code: string;
    item_name: string;
    unit_symbol: string;
    ordered_qty: number;
    received_qty: number;
    outstanding_qty: number;
  }>;
}

export const GrnPage: React.FC = () => {
  const { master, hasPermission } = useAuth();
  const { notifySuccess, notifyError } = useNotification();
  const [rows, setRows] = useState<GrnRow[]>([]);
  const [pos, setPos] = useState<ApprovedPoOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [form, setForm] = useState({
    grnDate: todayIso(),
    poId: '',
    warehouseId: '',
    invoiceNumber: '',
    invoiceDate: todayIso(),
    remarks: '',
  });
  const [lines, setLines] = useState<
    Array<{
      poItemId: string;
      label: string;
      outstanding: number;
      quantity: number;
      batchNumber: string;
      storageLocation: string;
      manufacturingDate: string;
      expiryDate: string;
    }>
  >([]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [gData, pData] = await Promise.all([
        apiGet<GrnRow[]>('/grn'),
        apiGet<ApprovedPoOption[]>('/purchase-orders'),
      ]);
      setRows(gData);
      setPos(pData.filter((p) => p.status === 'Approved' || p.status === 'Partially Received'));
    } catch (err) {
      notifyError('Failed to load GRNs', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (master?.warehouses.length && !form.warehouseId) {
      setForm((f) => ({ ...f, warehouseId: master.warehouses[0].id }));
    }
  }, [master, form.warehouseId]);

  const handleSelectPo = (poId: string) => {
    setForm((f) => ({ ...f, poId }));
    const po = pos.find((p) => p.id === poId);
    if (!po) {
      setLines([]);
      return;
    }
    setLines(
      po.items
        .filter((it) => it.outstanding_qty > 0)
        .map((it) => ({
          poItemId: it.id,
          label: `${it.item_code} — ${it.item_name} (${it.unit_symbol})`,
          outstanding: it.outstanding_qty,
          quantity: it.outstanding_qty,
          batchNumber: `LOT-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}`,
          storageLocation: 'Rack A-01',
          manufacturingDate: todayIso(),
          expiryDate: '',
        }))
    );
  };

  const handlePostGrn = async (e: React.FormEvent) => {
    e.preventDefault();
    const valid = lines.filter((l) => l.quantity > 0);
    if (!form.poId || valid.length === 0) {
      notifyError('Validation', 'Select an approved PO and enter receipt quantities');
      return;
    }
    try {
      const res = await apiPost<{ grnNumber: string; poStatus: string }>('/grn', {
        ...form,
        items: valid.map((l) => ({
          poItemId: l.poItemId,
          quantity: l.quantity,
          batchNumber: l.batchNumber,
          storageLocation: l.storageLocation,
          manufacturingDate: l.manufacturingDate || undefined,
          expiryDate: l.expiryDate || undefined,
        })),
      });
      notifySuccess('GRN Posted', `${res.data.grnNumber} updated inventory (PO: ${res.data.poStatus})`);
      setModalOpen(false);
      setForm((f) => ({ ...f, poId: '', invoiceNumber: '', remarks: '' }));
      setLines([]);
      loadData();
    } catch (err) {
      notifyError('GRN Posting Failed', err instanceof Error ? err.message : '');
    }
  };

  const exportGrnVoucher = (g: GrnRow, format: 'excel' | 'pdf') => {
    const headerFields = [
      { label: 'GRN Voucher #', value: g.grn_number },
      { label: 'GRN Date', value: formatDate(g.grn_date) },
      { label: 'Purchase Order #', value: g.po_number },
      { label: 'Supplier', value: g.supplier_name },
      { label: 'Receiving Warehouse', value: g.warehouse_name },
      { label: 'Supplier Invoice #', value: `${g.invoice_number} (${formatDate(g.invoice_date)})` },
      { label: 'Currency', value: g.currency },
      { label: 'Total Landed Value (NPR)', value: formatCurrency(g.total_value_npr) },
      { label: 'Status', value: g.status },
    ];
    const lineItems = g.items.map((it) => ({
      item_code: it.item_code,
      item_name: it.item_name,
      qty: it.quantity,
      unit: it.unit_symbol,
      batch_number: it.batch_number,
      storage_location: it.storage_location,
    }));
    const safeFile = `grn_${g.grn_number.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    if (format === 'excel') {
      exportVoucherToExcel(`Goods Receipt Note — ${g.grn_number}`, headerFields, lineItems, safeFile);
    } else {
      exportVoucherToPdf(`Goods Receipt Note — ${g.grn_number}`, headerFields, lineItems, safeFile);
    }
  };

  const columns: ColumnDef<GrnRow>[] = [
    {
      key: 'grn',
      header: 'GRN / PO Ref',
      sortable: true,
      sortValue: (g) => g.grn_number,
      render: (g) => (
        <div>
          <span className="block font-mono text-xs font-semibold text-slate-900 dark:text-white">{g.grn_number}</span>
          <span className="block font-mono text-[11px] text-emerald-700 dark:text-green-300">PO: {g.po_number}</span>
        </div>
      ),
    },
    {
      key: 'invoice',
      header: 'Invoice & Warehouse',
      render: (g) => (
        <div className="text-xs">
          <span className="block font-medium text-slate-900 dark:text-white">Inv: {g.invoice_number} ({formatDate(g.invoice_date)})</span>
          <span className="block text-slate-500 dark:text-[#e2ebe6]">{g.supplier_name} · {g.warehouse_name}</span>
        </div>
      ),
    },
    {
      key: 'items',
      header: 'Received Batches',
      render: (g) => (
        <div className="space-y-0.5 text-xs">
          {g.items.map((it) => (
            <div key={it.id}>
              {it.item_code}: <strong className="font-mono">{formatNumber(it.quantity)} {it.unit_symbol}</strong> · Batch {it.batch_number} ({it.storage_location})
            </div>
          ))}
        </div>
      ),
    },
    {
      key: 'value',
      header: 'Landed Value (NPR)',
      align: 'right',
      render: (g) => <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{formatCurrency(g.total_value_npr)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (g) => <StatusBadge status={g.status} />,
    },
    {
      key: 'voucher',
      header: 'Voucher',
      align: 'right',
      render: (g) => (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => exportGrnVoucher(g, 'excel')}
            title="Export GRN Voucher (Excel)"
            className="rounded border border-emerald-200 bg-emerald-50 p-1.5 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => exportGrnVoucher(g, 'pdf')}
            title="Export GRN Voucher (PDF)"
            className="rounded border border-red-200 bg-red-50 p-1.5 text-red-700 hover:bg-red-100 dark:border-red-800/70 dark:bg-red-950/40 dark:text-red-300"
          >
            <FileText className="h-3.5 w-3.5" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Goods Receipt Note (GRN)"
        description="Receive partial or full shipments against approved Purchase Orders; prevents duplicate invoices and posts directly to inventory."
        actions={
          hasPermission('GRN_POST') && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" />
              Post New GRN
            </button>
          )
        }
      />

      <DataTable
        data={rows}
        columns={columns}
        rowKey={(g) => g.id}
        loading={loading}
        searchPlaceholder="Search GRN #, PO #, invoice, supplier..."
        dateFilter={{ getDate: (g) => g.grn_date, label: 'GRN Date' }}
        exportConfig={{
          fileName: 'grn_receipts',
          title: 'Goods Receipt Notes (GRN)',
          sheetName: 'GRN',
          mapRow: (g) => ({
            'GRN #': g.grn_number,
            'GRN Date': formatDate(g.grn_date),
            'PO #': g.po_number,
            Supplier: g.supplier_name,
            Warehouse: g.warehouse_name,
            'Invoice #': g.invoice_number,
            'Invoice Date': formatDate(g.invoice_date),
            'Landed Value (NPR)': g.total_value_npr,
            Status: g.status,
          }),
        }}
      />

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Post Goods Receipt Note (GRN)" maxWidthClass="max-w-4xl">
        <form onSubmit={handlePostGrn} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Approved Purchase Order</label>
              <select required value={form.poId} onChange={(e) => handleSelectPo(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]">
                <option value="">Select Approved / Partial PO...</option>
                {pos.map((p) => (
                  <option key={p.id} value={p.id}>{p.po_number} — {p.supplier_name} ({p.status})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Receiving Warehouse</label>
              <select required value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]">
                {master?.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">GRN Date</label>
              <input type="date" required value={form.grnDate} onChange={(e) => setForm({ ...form, grnDate: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Supplier Invoice No.</label>
              <input type="text" required value={form.invoiceNumber} onChange={(e) => setForm({ ...form, invoiceNumber: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" placeholder="INV-2026-019" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Invoice Date</label>
              <input type="date" required value={form.invoiceDate} onChange={(e) => setForm({ ...form, invoiceDate: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
          </div>

          {lines.length > 0 && (
            <div className="space-y-2.5 rounded-lg border border-[#d8e2dc] p-3.5 dark:border-[#1f4236]">
              <p className="text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Items to Receive (Partial Receipt Supported)</p>
              {lines.map((l, idx) => (
                <div key={l.poItemId} className="grid gap-2 rounded border border-[#e9efeb] bg-slate-50/70 p-2.5 text-xs sm:grid-cols-12 items-center dark:border-[#1b3a30]">
                  <div className="sm:col-span-4">
                    <span className="block font-semibold text-slate-900 dark:text-white">{l.label}</span>
                    <span className="text-[11px] text-amber-700 dark:text-orange-300">Outstanding: {formatNumber(l.outstanding)}</span>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-[#e2ebe6]">Recv Qty</label>
                    <input
                      type="number"
                      min="0"
                      max={l.outstanding}
                      step="any"
                      value={l.quantity}
                      onChange={(e) => {
                        const copy = [...lines];
                        copy[idx].quantity = Number(e.target.value);
                        setLines(copy);
                      }}
                      className="w-full rounded border border-[#d8e2dc] bg-white px-2 py-1 tabular-nums dark:border-[#1f4236] dark:bg-[#0f221b]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-[#e2ebe6]">Batch #</label>
                    <input
                      type="text"
                      required
                      value={l.batchNumber}
                      onChange={(e) => {
                        const copy = [...lines];
                        copy[idx].batchNumber = e.target.value;
                        setLines(copy);
                      }}
                      className="w-full rounded border border-[#d8e2dc] bg-white px-2 py-1 dark:border-[#1f4236] dark:bg-[#0f221b]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-[#e2ebe6]">Location</label>
                    <input
                      type="text"
                      required
                      value={l.storageLocation}
                      onChange={(e) => {
                        const copy = [...lines];
                        copy[idx].storageLocation = e.target.value;
                        setLines(copy);
                      }}
                      className="w-full rounded border border-[#d8e2dc] bg-white px-2 py-1 dark:border-[#1f4236] dark:bg-[#0f221b]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-[#e2ebe6]">Expiry Date</label>
                    <input
                      type="date"
                      value={l.expiryDate}
                      onChange={(e) => {
                        const copy = [...lines];
                        copy[idx].expiryDate = e.target.value;
                        setLines(copy);
                      }}
                      className="w-full rounded border border-[#d8e2dc] bg-white px-2 py-1 dark:border-[#1f4236] dark:bg-[#0f221b]"
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]">Cancel</button>
            <button type="submit" className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600">Post GRN & Update Stock</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
