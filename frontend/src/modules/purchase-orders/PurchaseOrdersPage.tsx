import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Eye, Check, X, Trash2, FileSpreadsheet, FileText } from 'lucide-react';
import { apiGet, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { exportVoucherToExcel, exportVoucherToPdf, formatCurrency, formatDate, formatNumber, todayIso } from '../../utils/formatters';

interface PoRow {
  id: string;
  po_number: string;
  po_date: string;
  quotation_number?: string;
  supplier_name: string;
  supplier_country: string;
  currency: string;
  incoterms: string;
  delivery_terms: string;
  payment_terms: string;
  expected_delivery_date: string;
  total_amount: number;
  total_amount_npr: number;
  status: string;
  items: Array<{
    id: string;
    item_code: string;
    item_name: string;
    ordered_qty: number;
    received_qty: number;
    outstanding_qty: number;
    unit_symbol: string;
    unit_price: number;
    line_total: number;
  }>;
}

interface PoDetail extends PoRow {
  supplier_contact: string;
  supplier_phone: string;
  payments: Array<{ payment_number: string; payment_type: string; amount_npr: number; status: string }>;
  shipments: Array<{ shipment_number: string; bl_awb_number: string; shipment_status: string; forwarder_name: string }>;
  grns: Array<{ grn_number: string; grn_date: string; invoice_number: string; warehouse_name: string; total_value_npr: number }>;
}

export const PurchaseOrdersPage: React.FC = () => {
  const { master, hasPermission } = useAuth();
  const { notifySuccess, notifyError, confirmAction } = useNotification();
  const [searchParams, setSearchParams] = useSearchParams();

  const [rows, setRows] = useState<PoRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<PoDetail | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const [form, setForm] = useState({
    poDate: todayIso(),
    supplierId: '',
    currency: 'NPR',
    incoterms: 'CIF',
    deliveryTerms: 'Road delivery to Biratnagar Plant',
    paymentTerms: 'Net 30 Days',
    expectedDeliveryDate: todayIso(),
    freightCharges: 0,
    otherCharges: 0,
    remarks: '',
  });
  const [lines, setLines] = useState<Array<{ itemId: string; orderedQty: number; unitId: string; unitPrice: number }>>([
    { itemId: '', orderedQty: 100, unitId: '', unitPrice: 0 },
  ]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiGet<PoRow[]>('/purchase-orders');
      setRows(data);
    } catch (err) {
      notifyError('Failed to load purchase orders', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  const openDetail = useCallback(
    async (poId: string) => {
      try {
        const d = await apiGet<PoDetail>(`/purchase-orders/${poId}`);
        setDetail(d);
      } catch (err) {
        notifyError('Failed to load PO details', err instanceof Error ? err.message : '');
      }
    },
    [notifyError]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const poId = searchParams.get('poId');
    if (poId) {
      openDetail(poId);
    }
  }, [searchParams, openDetail]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const valid = lines.filter((l) => l.itemId && l.orderedQty > 0);
    if (!form.supplierId || valid.length === 0) {
      notifyError('Validation', 'Select a supplier and at least one item');
      return;
    }
    try {
      const res = await apiPost<{ poNumber: string }>('/purchase-orders', { ...form, items: valid });
      notifySuccess('Purchase Order Created', `${res.data.poNumber} saved`);
      setCreateOpen(false);
      loadData();
    } catch (err) {
      notifyError('Creation failed', err instanceof Error ? err.message : '');
    }
  };

  const handleDecision = async (po: PoRow, action: 'APPROVED' | 'CANCELLED') => {
    const ok = await confirmAction({
      title: `${action === 'APPROVED' ? 'Approve' : 'Cancel'} ${po.po_number}?`,
      message: `Supplier: ${po.supplier_name} · Total: ${formatCurrency(po.total_amount_npr)}`,
      confirmLabel: action === 'APPROVED' ? 'Approve PO' : 'Cancel PO',
      tone: action === 'CANCELLED' ? 'danger' : 'primary',
    });
    if (!ok) return;
    try {
      await apiPost(`/purchase-orders/${po.id}/decision`, { action });
      notifySuccess('Purchase Order Updated', `${po.po_number} ${action.toLowerCase()}`);
      loadData();
    } catch (err) {
      notifyError('Action failed', err instanceof Error ? err.message : '');
    }
  };

  const exportSinglePo = (p: PoRow, format: 'excel' | 'pdf') => {
    const headers = [
      { label: 'PO Voucher #', value: p.po_number },
      { label: 'PO Date', value: formatDate(p.po_date) },
      { label: 'Expected Delivery', value: formatDate(p.expected_delivery_date) },
      { label: 'Quotation Ref', value: p.quotation_number || 'Direct PO' },
      { label: 'Supplier', value: `${p.supplier_name} (${p.supplier_country})` },
      { label: 'Currency / Incoterms', value: `${p.currency} / ${p.incoterms}` },
      { label: 'Delivery Terms', value: p.delivery_terms },
      { label: 'Payment Terms', value: p.payment_terms },
      { label: 'Total (Original)', value: formatCurrency(p.total_amount, p.currency) },
      { label: 'Total (NPR)', value: formatCurrency(p.total_amount_npr) },
      { label: 'Status', value: p.status },
    ];
    const lineItems = p.items.map((it) => ({
      item_code: it.item_code,
      item_name: it.item_name,
      ordered_qty: it.ordered_qty,
      received_qty: it.received_qty,
      unit: it.unit_symbol,
      unit_price: it.unit_price,
      line_total: it.line_total,
    }));
    const file = `po_voucher_${p.po_number.replace(/\//g, '-')}`;
    if (format === 'excel') exportVoucherToExcel(`Purchase Order — ${p.po_number}`, headers, lineItems, file);
    else exportVoucherToPdf(`Purchase Order — ${p.po_number}`, headers, lineItems, file);
  };

  const columns: ColumnDef<PoRow>[] = [
    {
      key: 'po_number',
      header: 'PO Number',
      sortable: true,
      sortValue: (p) => p.po_number,
      render: (p) => (
        <button
          type="button"
          onClick={() => openDetail(p.id)}
          className="text-left font-mono text-xs font-semibold text-emerald-700 hover:underline dark:text-green-300"
        >
          {p.po_number}
        </button>
      ),
    },
    {
      key: 'po_date',
      header: 'PO Date / Expected',
      sortable: true,
      sortValue: (p) => p.po_date,
      render: (p) => (
        <div className="font-mono text-xs">
          <span className="block text-slate-900 dark:text-white">{formatDate(p.po_date)}</span>
          <span className="block text-slate-500 dark:text-[#e2ebe6]">ETA: {formatDate(p.expected_delivery_date)}</span>
        </div>
      ),
    },
    {
      key: 'supplier',
      header: 'Supplier',
      sortable: true,
      sortValue: (p) => p.supplier_name,
      render: (p) => (
        <div>
          <span className="block font-medium text-slate-900 dark:text-white">{p.supplier_name}</span>
          <span className="block text-xs text-slate-500 dark:text-[#e2ebe6]">
            {p.incoterms} · {p.payment_terms}
          </span>
        </div>
      ),
    },
    {
      key: 'total',
      header: 'PO Value (Orig / NPR)',
      align: 'right',
      sortable: true,
      sortValue: (p) => p.total_amount_npr,
      render: (p) => (
        <div className="text-right font-mono text-xs">
          <span className="block font-semibold text-slate-900 dark:text-white">{formatCurrency(p.total_amount, p.currency)}</span>
          <span className="block text-slate-500 dark:text-[#e2ebe6]">{formatCurrency(p.total_amount_npr)}</span>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (p) => <StatusBadge status={p.status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (p) => (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => openDetail(p.id)}
            className="inline-flex items-center gap-1 rounded border border-[#d8e2dc] px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]"
          >
            <Eye className="h-3.5 w-3.5 text-emerald-600 dark:text-green-300" /> View
          </button>
          <button
            type="button"
            onClick={() => exportSinglePo(p, 'excel')}
            title="Export PO Voucher Excel"
            className="rounded border border-[#d8e2dc] p-1 text-emerald-700 hover:bg-emerald-50 dark:border-[#1f4236] dark:text-green-300 dark:hover:bg-emerald-950/60"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => exportSinglePo(p, 'pdf')}
            title="Export PO Voucher PDF"
            className="rounded border border-[#d8e2dc] p-1 text-red-700 hover:bg-red-50 dark:border-[#1f4236] dark:text-red-300 dark:hover:bg-red-950/60"
          >
            <FileText className="h-3.5 w-3.5" />
          </button>
          {p.status === 'Pending Approval' && hasPermission('PO_APPROVE') && (
            <>
              <button
                type="button"
                onClick={() => handleDecision(p, 'APPROVED')}
                className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
              >
                <Check className="h-3.5 w-3.5" /> Approve
              </button>
              <button
                type="button"
                onClick={() => handleDecision(p, 'CANCELLED')}
                className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100 dark:border-red-800/70 dark:bg-red-950/40 dark:text-red-300"
              >
                <X className="h-3.5 w-3.5" /> Cancel
              </button>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Purchase Order Management"
        description="Official purchase orders linked to quotations, LC/TT payments, shipments, and Goods Receipt (GRN)."
        actions={
          hasPermission('PO_MANAGE') && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" />
              New Direct PO
            </button>
          )
        }
      />

      <DataTable
        data={rows}
        columns={columns}
        rowKey={(p) => p.id}
        loading={loading}
        searchPlaceholder="Search PO number, supplier, or terms..."
        dateFilter={{ getDate: (p) => p.po_date, label: 'PO Date' }}
        exportConfig={{
          fileName: 'purchase_orders',
          title: 'Purchase Orders',
          sheetName: 'Purchase Orders',
          mapRow: (p) => ({
            'PO #': p.po_number,
            'PO Date': formatDate(p.po_date),
            Expected: formatDate(p.expected_delivery_date),
            Supplier: p.supplier_name,
            Country: p.supplier_country,
            Currency: p.currency,
            Incoterms: p.incoterms,
            'Total (Orig)': p.total_amount,
            'Total (NPR)': p.total_amount_npr,
            Status: p.status,
          }),
        }}
      />

      {/* Create Direct PO Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Purchase Order">
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Supplier</label>
              <select
                required
                value={form.supplierId}
                onChange={(e) => {
                  const sup = master?.suppliers.find((s) => s.id === e.target.value);
                  setForm({
                    ...form,
                    supplierId: e.target.value,
                    currency: sup?.currency || 'NPR',
                    paymentTerms: sup?.payment_terms || 'Net 30 Days',
                  });
                }}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              >
                <option value="">Select Supplier...</option>
                {master?.suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.currency})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">PO Date</label>
              <input type="date" required value={form.poDate} onChange={(e) => setForm({ ...form, poDate: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Expected Delivery</label>
              <input type="date" required value={form.expectedDeliveryDate} onChange={(e) => setForm({ ...form, expectedDeliveryDate: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Currency & Incoterms</label>
              <div className="grid grid-cols-2 gap-2">
                <select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} className="rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-sm dark:border-[#1f4236]">
                  <option value="NPR">NPR</option>
                  <option value="INR">INR</option>
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                </select>
                <input type="text" required value={form.incoterms} onChange={(e) => setForm({ ...form, incoterms: e.target.value })} className="rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-sm dark:border-[#1f4236]" />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Delivery Terms</label>
              <input type="text" required value={form.deliveryTerms} onChange={(e) => setForm({ ...form, deliveryTerms: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Payment Terms</label>
              <input type="text" required value={form.paymentTerms} onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
          </div>

          <div className="rounded-lg border border-[#d8e2dc] p-3.5 dark:border-[#1f4236]">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">PO Items</span>
              <button
                type="button"
                onClick={() => setLines([...lines, { itemId: '', orderedQty: 1, unitId: '', unitPrice: 0 }])}
                className="text-xs font-semibold text-emerald-700 dark:text-green-300"
              >
                + Add Item
              </button>
            </div>
            <div className="space-y-2">
              {lines.map((line, idx) => (
                <div key={idx} className="grid grid-cols-12 items-center gap-2 text-xs">
                  <select
                    required
                    value={line.itemId}
                    onChange={(e) => {
                      const chosen = master?.items.find((i) => i.id === e.target.value);
                      const copy = [...lines];
                      copy[idx] = {
                        ...copy[idx],
                        itemId: e.target.value,
                        unitId: chosen?.unit_id || '',
                        unitPrice: chosen?.standard_rate || 0,
                      };
                      setLines(copy);
                    }}
                    className="col-span-6 rounded border border-[#d8e2dc] px-2 py-1.5 dark:border-[#1f4236]"
                  >
                    <option value="">Select Item...</option>
                    {master?.items.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.item_code} — {it.item_name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    required
                    placeholder="Qty"
                    value={line.orderedQty}
                    onChange={(e) => {
                      const copy = [...lines];
                      copy[idx].orderedQty = Number(e.target.value);
                      setLines(copy);
                    }}
                    className="col-span-2 rounded border border-[#d8e2dc] px-2 py-1.5 tabular-nums dark:border-[#1f4236]"
                  />
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    placeholder="Price"
                    value={line.unitPrice}
                    onChange={(e) => {
                      const copy = [...lines];
                      copy[idx].unitPrice = Number(e.target.value);
                      setLines(copy);
                    }}
                    className="col-span-3 rounded border border-[#d8e2dc] px-2 py-1.5 tabular-nums dark:border-[#1f4236]"
                  />
                  <button
                    type="button"
                    disabled={lines.length === 1}
                    onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                    className="col-span-1 text-slate-400 hover:text-red-600 disabled:opacity-30 dark:text-orange-200"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]">Cancel</button>
            <button type="submit" className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600">Create Purchase Order</button>
          </div>
        </form>
      </Modal>

      {/* PO Detail Modal */}
      <Modal
        open={Boolean(detail)}
        onClose={() => {
          setDetail(null);
          if (searchParams.get('poId')) {
            setSearchParams({});
          }
        }}
        title={detail ? `Purchase Order ${detail.po_number}` : ''}
        subtitle={detail ? `${detail.supplier_name} (${detail.supplier_country}) · Status: ${detail.status}` : ''}
        maxWidthClass="max-w-4xl"
      >
        {detail && (
          <div className="space-y-5 text-xs">
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => exportSinglePo(detail, 'excel')}
                className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" /> Export Excel
              </button>
              <button
                type="button"
                onClick={() => exportSinglePo(detail, 'pdf')}
                className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 dark:border-red-800/70 dark:bg-red-950/40 dark:text-red-300"
              >
                <FileText className="h-3.5 w-3.5" /> Export PDF
              </button>
            </div>
            <div className="grid gap-3 rounded-lg border border-[#d8e2dc] bg-slate-50 p-3.5 sm:grid-cols-3 dark:border-[#1f4236] dark:bg-[#142d24]">
              <div>
                <span className="block text-slate-500 dark:text-[#e2ebe6]">PO Date / Expected</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-white">
                  {formatDate(detail.po_date)} → {formatDate(detail.expected_delivery_date)}
                </span>
              </div>
              <div>
                <span className="block text-slate-500 dark:text-[#e2ebe6]">Terms</span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {detail.incoterms} · {detail.payment_terms}
                </span>
              </div>
              <div className="sm:text-right">
                <span className="block text-slate-500 dark:text-[#e2ebe6]">Total Value</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">
                  {formatCurrency(detail.total_amount, detail.currency)} ({formatCurrency(detail.total_amount_npr)})
                </span>
              </div>
            </div>

            <div>
              <h4 className="mb-2 font-semibold text-slate-800 dark:text-white">Line Items & Outstanding Quantities</h4>
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-[#d8e2dc] text-slate-500 dark:border-[#1f4236] dark:text-[#e2ebe6]">
                    <th className="py-2 text-left">Item</th>
                    <th className="py-2 text-right">Ordered</th>
                    <th className="py-2 text-right">Received (GRN)</th>
                    <th className="py-2 text-right">Outstanding</th>
                    <th className="py-2 text-right">Unit Price</th>
                    <th className="py-2 text-right">Line Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f0] dark:divide-[#1a382d]">
                  {detail.items.map((it) => (
                    <tr key={it.id}>
                      <td className="py-2 font-medium text-slate-900 dark:text-white">
                        <span className="font-mono text-slate-500 dark:text-[#e2ebe6]">{it.item_code}</span> · {it.item_name}
                      </td>
                      <td className="py-2 text-right font-mono">{formatNumber(it.ordered_qty)} {it.unit_symbol}</td>
                      <td className="py-2 text-right font-mono text-emerald-700 dark:text-green-300">{formatNumber(it.received_qty)}</td>
                      <td className="py-2 text-right font-mono font-semibold text-amber-700 dark:text-orange-300">{formatNumber(it.outstanding_qty)}</td>
                      <td className="py-2 text-right font-mono">{formatCurrency(it.unit_price, detail.currency)}</td>
                      <td className="py-2 text-right font-mono font-semibold">{formatCurrency(it.line_total, detail.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="rounded-lg border border-[#d8e2dc] p-3 dark:border-[#1f4236]">
                <h5 className="mb-2 font-semibold text-slate-800 dark:text-white">LC / TT Payments ({detail.payments.length})</h5>
                {detail.payments.length === 0 ? (
                  <p className="text-slate-400 dark:text-orange-200">No payments recorded</p>
                ) : (
                  detail.payments.map((p) => (
                    <div key={p.payment_number} className="mb-1.5 flex items-center justify-between">
                      <span className="font-mono">{p.payment_number} ({p.payment_type})</span>
                      <StatusBadge status={p.status} />
                    </div>
                  ))
                )}
              </div>
              <div className="rounded-lg border border-[#d8e2dc] p-3 dark:border-[#1f4236]">
                <h5 className="mb-2 font-semibold text-slate-800 dark:text-white">Shipments ({detail.shipments.length})</h5>
                {detail.shipments.length === 0 ? (
                  <p className="text-slate-400 dark:text-orange-200">No shipments linked</p>
                ) : (
                  detail.shipments.map((s) => (
                    <div key={s.shipment_number} className="mb-1.5 flex items-center justify-between">
                      <span className="font-mono">{s.shipment_number}</span>
                      <StatusBadge status={s.shipment_status} />
                    </div>
                  ))
                )}
              </div>
              <div className="rounded-lg border border-[#d8e2dc] p-3 dark:border-[#1f4236]">
                <h5 className="mb-2 font-semibold text-slate-800 dark:text-white">GRN Receipts ({detail.grns.length})</h5>
                {detail.grns.length === 0 ? (
                  <p className="text-slate-400 dark:text-orange-200">No GRNs posted</p>
                ) : (
                  detail.grns.map((g) => (
                    <div key={g.grn_number} className="mb-1.5 flex items-center justify-between">
                      <span className="font-mono">{g.grn_number}</span>
                      <span className="font-mono">{formatCurrency(g.total_value_npr)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
