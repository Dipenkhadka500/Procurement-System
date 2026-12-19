import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Upload, Eye, Check, X, ShoppingCart, Scale, Trash2, FileSpreadsheet, FileText } from 'lucide-react';
import { apiClient, apiGet, apiPost, getStoredToken } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { exportVoucherToExcel, exportVoucherToPdf, formatCurrency, formatDate, formatNumber, todayIso } from '../../utils/formatters';

interface QuotationRow {
  id: string;
  quotation_number: string;
  quotation_date: string;
  indent_id: string;
  indent_number: string;
  supplier_id: string;
  supplier_name: string;
  supplier_country: string;
  currency: string;
  incoterms: string;
  freight_charges: number;
  other_charges: number;
  total_amount: number;
  total_amount_npr: number;
  validity_date: string;
  status: string;
  md_remarks?: string;
  items: Array<{
    id: string;
    item_id: string;
    item_code: string;
    item_name: string;
    quantity: number;
    unit_id: string;
    unit_symbol: string;
    unit_price: number;
    line_total: number;
  }>;
  attachments: Array<{
    id: string;
    file_name: string;
    mime_type: string;
  }>;
}

interface IndentSummary {
  id: string;
  indent_number: string;
  status: string;
  items: Array<{ item_id: string; item_code: string; item_name: string; required_qty: number; unit_id: string; unit_symbol: string }>;
}

export const QuotationsPage: React.FC = () => {
  const { master, hasPermission } = useAuth();
  const { notifySuccess, notifyError, confirmAction } = useNotification();
  const [rows, setRows] = useState<QuotationRow[]>([]);
  const [indents, setIndents] = useState<IndentSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [compareIndentId, setCompareIndentId] = useState<string>('');
  const [previewAttachment, setPreviewAttachment] = useState<{ id: string; name: string; mime: string } | null>(null);

  const [form, setForm] = useState({
    quotationDate: todayIso(),
    indentId: '',
    supplierId: '',
    currency: 'INR',
    incoterms: 'CIF',
    freightCharges: 0,
    otherCharges: 0,
    validityDate: todayIso(),
    mdRemarks: '',
  });
  const [items, setItems] = useState<Array<{ itemId: string; quantity: number; unitId: string; unitPrice: number }>>([]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [qData, iData] = await Promise.all([
        apiGet<QuotationRow[]>('/quotations'),
        apiGet<IndentSummary[]>('/indents'),
      ]);
      setRows(qData);
      setIndents(iData.filter((i) => i.status === 'Approved' || i.status === 'Converted'));
    } catch (err) {
      notifyError('Failed to load quotations', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleIndentSelect = (indentId: string) => {
    const ind = indents.find((i) => i.id === indentId);
    setForm((prev) => ({ ...prev, indentId }));
    if (ind) {
      setItems(
        ind.items.map((it) => ({
          itemId: it.item_id,
          quantity: it.required_qty,
          unitId: it.unit_id,
          unitPrice: 0,
        }))
      );
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.indentId || !form.supplierId || items.length === 0) {
      notifyError('Validation', 'Select an approved indent, supplier, and enter item rates');
      return;
    }
    try {
      await apiPost('/quotations', { ...form, items });
      notifySuccess('Quotation Created', 'Ready for price comparison and MD approval');
      setCreateOpen(false);
      loadData();
    } catch (err) {
      notifyError('Quotation failed', err instanceof Error ? err.message : '');
    }
  };

  const handleUpload = async (quoteId: string, file: File, replace: boolean) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('replace', String(replace));
    try {
      await apiClient.post(`/quotations/${quoteId}/attachment`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      notifySuccess('Document Uploaded', file.name);
      loadData();
    } catch (err) {
      notifyError('Upload failed', err instanceof Error ? err.message : '');
    }
  };

  const handleMdDecision = async (q: QuotationRow, action: 'APPROVED' | 'REJECTED') => {
    const ok = await confirmAction({
      title: `MD ${action === 'APPROVED' ? 'Approve' : 'Reject'} ${q.quotation_number}?`,
      message: `${q.supplier_name} quoted ${formatCurrency(q.total_amount, q.currency)} (${formatCurrency(q.total_amount_npr)}).`,
      confirmLabel: action === 'APPROVED' ? 'Approve Quotation' : 'Reject Quotation',
      tone: action === 'REJECTED' ? 'danger' : 'primary',
    });
    if (!ok) return;
    try {
      await apiPost(`/quotations/${q.id}/md-decision`, { action });
      notifySuccess('MD Decision Recorded', `${q.quotation_number} updated`);
      loadData();
    } catch (err) {
      notifyError('Decision failed', err instanceof Error ? err.message : '');
    }
  };

  const handleConvertToPo = async (q: QuotationRow) => {
    const ok = await confirmAction({
      title: `Generate Purchase Order from ${q.quotation_number}?`,
      message: `This creates an approved Purchase Order for ${q.supplier_name} totaling ${formatCurrency(q.total_amount, q.currency)}.`,
      confirmLabel: 'Generate Purchase Order',
    });
    if (!ok) return;
    try {
      const res = await apiPost<{ poNumber: string }>('/purchase-orders', {
        poDate: todayIso(),
        quotationId: q.id,
        indentId: q.indent_id,
        supplierId: q.supplier_id,
        currency: q.currency,
        incoterms: q.incoterms,
        deliveryTerms: `${q.incoterms} Standard Plant Delivery`,
        paymentTerms: 'As per approved Proforma Invoice',
        expectedDeliveryDate: q.validity_date,
        freightCharges: q.freight_charges,
        otherCharges: q.other_charges,
        items: q.items.map((it) => ({
          itemId: it.item_id,
          orderedQty: it.quantity,
          unitId: it.unit_id,
          unitPrice: it.unit_price,
        })),
      });
      notifySuccess('Purchase Order Generated', `PO ${res.data.poNumber} created from ${q.quotation_number}`);
      loadData();
    } catch (err) {
      notifyError('PO conversion failed', err instanceof Error ? err.message : '');
    }
  };

  const comparisonQuotes = useMemo(() => {
    if (!compareIndentId) return [];
    return rows.filter((r) => r.indent_id === compareIndentId).sort((a, b) => a.total_amount_npr - b.total_amount_npr);
  }, [rows, compareIndentId]);

  const exportSingleQuote = (q: QuotationRow, format: 'excel' | 'pdf') => {
    const headers = [
      { label: 'Quotation Voucher #', value: q.quotation_number },
      { label: 'Indent Reference', value: q.indent_number },
      { label: 'Quotation Date', value: formatDate(q.quotation_date) },
      { label: 'Validity Date', value: formatDate(q.validity_date) },
      { label: 'Supplier', value: `${q.supplier_name} (${q.supplier_country})` },
      { label: 'Currency / Incoterms', value: `${q.currency} / ${q.incoterms}` },
      { label: 'Total (Original)', value: formatCurrency(q.total_amount, q.currency) },
      { label: 'Total (NPR)', value: formatCurrency(q.total_amount_npr) },
      { label: 'Status', value: q.status },
      { label: 'MD Remarks', value: q.md_remarks || '—' },
    ];
    const lineItems = q.items.map((it) => ({
      item_code: it.item_code,
      item_name: it.item_name,
      qty: it.quantity,
      unit: it.unit_symbol,
      unit_price: it.unit_price,
      line_total: it.line_total,
    }));
    const file = `quotation_voucher_${q.quotation_number.replace(/\//g, '-')}`;
    if (format === 'excel') exportVoucherToExcel(`Quotation / PI — ${q.quotation_number}`, headers, lineItems, file);
    else exportVoucherToPdf(`Quotation / PI — ${q.quotation_number}`, headers, lineItems, file);
  };

  const columns: ColumnDef<QuotationRow>[] = [
    {
      key: 'number',
      header: 'Quotation / Indent',
      sortable: true,
      sortValue: (q) => q.quotation_number,
      render: (q) => (
        <div>
          <span className="block font-mono text-xs font-semibold text-slate-900 dark:text-white">{q.quotation_number}</span>
          <span className="block font-mono text-[11px] text-slate-500 dark:text-[#e2ebe6]">Ref: {q.indent_number}</span>
        </div>
      ),
    },
    {
      key: 'supplier',
      header: 'Supplier & Terms',
      render: (q) => (
        <div>
          <span className="block font-medium text-slate-900 dark:text-white">{q.supplier_name}</span>
          <span className="block text-xs text-slate-500 dark:text-[#e2ebe6]">
            {q.incoterms} · Valid until {formatDate(q.validity_date)}
          </span>
        </div>
      ),
    },
    {
      key: 'total',
      header: 'Total (Orig / NPR)',
      align: 'right',
      sortable: true,
      sortValue: (q) => q.total_amount_npr,
      render: (q) => (
        <div className="text-right font-mono text-xs">
          <span className="block font-semibold text-slate-900 dark:text-white">{formatCurrency(q.total_amount, q.currency)}</span>
          <span className="block text-slate-500 dark:text-[#e2ebe6]">{formatCurrency(q.total_amount_npr)}</span>
        </div>
      ),
    },
    {
      key: 'docs',
      header: 'Proforma PDF',
      render: (q) => (
        <div className="flex flex-wrap items-center gap-1.5">
          {q.attachments.length > 0 ? (
            <>
              <button
                type="button"
                onClick={() =>
                  setPreviewAttachment({
                    id: q.attachments[0].id,
                    name: q.attachments[0].file_name,
                    mime: q.attachments[0].mime_type,
                  })
                }
                className="inline-flex items-center gap-1 rounded border border-[#d8e2dc] bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-[#f1f5f3] dark:hover:bg-[#1f4437]"
              >
                <Eye className="h-3.5 w-3.5 text-emerald-600 dark:text-green-300" /> Preview
              </button>
              {hasPermission('QUOTATION_MANAGE') && (
                <label className="cursor-pointer rounded border border-[#d8e2dc] px-2 py-1 text-xs text-slate-600 hover:bg-slate-50 dark:border-[#1f4236] dark:text-[#e2ebe6] dark:hover:bg-[#19382d]">
                  Replace
                  <input
                    type="file"
                    accept=".pdf,image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUpload(q.id, f, true);
                    }}
                  />
                </label>
              )}
            </>
          ) : (
            hasPermission('QUOTATION_MANAGE') && (
              <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-dashed border-slate-300 px-2.5 py-1 text-xs text-slate-600 hover:border-emerald-600 hover:text-emerald-700 dark:border-[#2b5747] dark:text-[#e2ebe6]">
                <Upload className="h-3.5 w-3.5" /> Upload PI
                <input
                  type="file"
                  accept=".pdf,image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUpload(q.id, f, false);
                  }}
                />
              </label>
            )
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (q) => <StatusBadge status={q.status} />,
    },
    {
      key: 'actions',
      header: 'MD Approval / PO',
      align: 'right',
      render: (q) => (
        <div className="inline-flex items-center gap-1.5">
          {q.status === 'Pending' && hasPermission('QUOTATION_MD_APPROVE') && (
            <>
              <button
                type="button"
                onClick={() => handleMdDecision(q, 'APPROVED')}
                className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
              >
                <Check className="h-3.5 w-3.5" /> MD Approve
              </button>
              <button
                type="button"
                onClick={() => handleMdDecision(q, 'REJECTED')}
                className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100 dark:border-red-800/70 dark:bg-red-950/40 dark:text-red-300"
              >
                <X className="h-3.5 w-3.5" /> Reject
              </button>
            </>
          )}
          {q.status === 'MD Approved' && hasPermission('PO_MANAGE') && (
            <button
              type="button"
              onClick={() => handleConvertToPo(q)}
              className="inline-flex items-center gap-1 rounded bg-[#0d2b22] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600"
            >
              <ShoppingCart className="h-3.5 w-3.5 text-emerald-400" /> Generate PO
            </button>
          )}
          <button
            type="button"
            onClick={() => exportSingleQuote(q, 'excel')}
            title="Export Quotation Voucher Excel"
            className="rounded border border-[#d8e2dc] p-1 text-emerald-700 hover:bg-emerald-50 dark:border-[#1f4236] dark:text-green-300 dark:hover:bg-emerald-950/60"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => exportSingleQuote(q, 'pdf')}
            title="Export Quotation Voucher PDF"
            className="rounded border border-[#d8e2dc] p-1 text-red-700 hover:bg-red-50 dark:border-[#1f4236] dark:text-red-300 dark:hover:bg-red-950/60"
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
        title="Quotations & Proforma Invoices"
        description="Compare multi-supplier quotes against purchase indents, preview attached PIs, and convert MD-approved quotes into POs."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-lg border border-[#d8e2dc] bg-white px-2.5 py-1.5 text-xs dark:border-[#1f4236] dark:bg-[#0f221b]">
              <Scale className="h-4 w-4 text-emerald-600 dark:text-green-300" />
              <select
                value={compareIndentId}
                onChange={(e) => setCompareIndentId(e.target.value)}
                className="bg-transparent font-medium text-slate-700 focus:outline-none dark:text-[#f1f5f3]"
              >
                <option value="">Compare by Indent...</option>
                {Array.from(new Map(rows.map((r) => [r.indent_id, r.indent_number])).entries()).map(([id, num]) => (
                  <option key={id} value={id}>
                    Compare {num}
                  </option>
                ))}
              </select>
            </div>
            {hasPermission('QUOTATION_MANAGE') && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                <Plus className="h-4 w-4" />
                Add Quotation
              </button>
            )}
          </div>
        }
      />

      {compareIndentId && comparisonQuotes.length > 0 && (
        <div className="mb-5 rounded-xl border border-emerald-200 bg-white p-4 dark:border-emerald-800/70 dark:bg-[#0f221b]">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Item-Wise Supplier Price Comparison ({comparisonQuotes[0].indent_number})
            </h3>
            <button
              type="button"
              onClick={() => setCompareIndentId('')}
              className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-[#e2ebe6]"
            >
              Close Comparison
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#d8e2dc] bg-slate-50 text-slate-600 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-[#e2ebe6]">
                  <th className="px-3 py-2 text-left">Supplier</th>
                  <th className="px-3 py-2 text-left">Quotation #</th>
                  <th className="px-3 py-2 text-left">Item Breakdown</th>
                  <th className="px-3 py-2 text-right">Freight + Other</th>
                  <th className="px-3 py-2 text-right">Total (NPR)</th>
                  <th className="px-3 py-2 text-right">Rank</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f0] dark:divide-[#1a382d]">
                {comparisonQuotes.map((cq, idx) => (
                  <tr key={cq.id} className={idx === 0 ? 'bg-emerald-50/40' : ''}>
                    <td className="px-3 py-2 font-medium text-slate-900 dark:text-white">{cq.supplier_name}</td>
                    <td className="px-3 py-2 font-mono">{cq.quotation_number}</td>
                    <td className="px-3 py-2">
                      {cq.items.map((it) => (
                        <div key={it.id}>
                          {it.item_code}: {formatNumber(it.quantity)} {it.unit_symbol} @ {formatCurrency(it.unit_price, cq.currency)}
                        </div>
                      ))}
                    </td>
                    <td className="px-3 py-2 text-right font-mono">
                      {formatCurrency(cq.freight_charges + cq.other_charges, cq.currency)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900 dark:text-white">
                      {formatCurrency(cq.total_amount_npr)}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold">
                      {idx === 0 ? (
                        <span className="text-emerald-700 dark:text-green-300">L1 Lowest</span>
                      ) : (
                        <span className="text-slate-500 dark:text-[#e2ebe6]">L{idx + 1}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <DataTable
        data={rows}
        columns={columns}
        rowKey={(q) => q.id}
        loading={loading}
        searchPlaceholder="Search quotation number, indent, or supplier..."
        dateFilter={{ getDate: (q) => q.quotation_date, label: 'Quote Date' }}
        exportConfig={{
          fileName: 'quotations_register',
          title: 'Quotations & Proforma Invoices',
          sheetName: 'Quotations',
          mapRow: (q) => ({
            'Quotation #': q.quotation_number,
            Date: formatDate(q.quotation_date),
            'Indent #': q.indent_number,
            Supplier: q.supplier_name,
            Country: q.supplier_country,
            Currency: q.currency,
            Incoterms: q.incoterms,
            'Total (Orig)': q.total_amount,
            'Total (NPR)': q.total_amount_npr,
            Validity: formatDate(q.validity_date),
            Status: q.status,
          }),
        }}
      />

      {/* Create Quotation Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Record Supplier Quotation / PI">
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Linked Purchase Indent</label>
              <select
                required
                value={form.indentId}
                onChange={(e) => handleIndentSelect(e.target.value)}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              >
                <option value="">Select Approved Indent...</option>
                {indents.map((ind) => (
                  <option key={ind.id} value={ind.id}>
                    {ind.indent_number}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Supplier</label>
              <select
                required
                value={form.supplierId}
                onChange={(e) => {
                  const sup = master?.suppliers.find((s) => s.id === e.target.value);
                  setForm({ ...form, supplierId: e.target.value, currency: sup?.currency || 'NPR' });
                }}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              >
                <option value="">Select Supplier...</option>
                {master?.suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.country})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Quotation Date</label>
              <input type="date" required value={form.quotationDate} onChange={(e) => setForm({ ...form, quotationDate: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Validity Date</label>
              <input type="date" required value={form.validityDate} onChange={(e) => setForm({ ...form, validityDate: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Currency</label>
              <select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]">
                <option value="NPR">NPR</option>
                <option value="INR">INR</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="CNY">CNY</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Incoterms</label>
              <input type="text" required value={form.incoterms} onChange={(e) => setForm({ ...form, incoterms: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Freight Charges</label>
              <input type="number" min="0" step="any" value={form.freightCharges} onChange={(e) => setForm({ ...form, freightCharges: Number(e.target.value) })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Other Charges</label>
              <input type="number" min="0" step="any" value={form.otherCharges} onChange={(e) => setForm({ ...form, otherCharges: Number(e.target.value) })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]" />
            </div>
          </div>

          {items.length > 0 && (
            <div className="rounded-lg border border-[#d8e2dc] p-3.5 dark:border-[#1f4236]">
              <p className="mb-2 text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Quoted Item Rates ({form.currency})</p>
              <div className="space-y-2">
                {items.map((line, idx) => {
                  const itemMeta = master?.items.find((m) => m.id === line.itemId);
                  return (
                    <div key={idx} className="grid grid-cols-12 items-center gap-2 text-xs">
                      <span className="col-span-5 font-medium text-slate-800 dark:text-white">
                        {itemMeta?.item_code} — {itemMeta?.item_name}
                      </span>
                      <input
                        type="number"
                        min="0.01"
                        step="any"
                        value={line.quantity}
                        onChange={(e) => {
                          const copy = [...items];
                          copy[idx].quantity = Number(e.target.value);
                          setItems(copy);
                        }}
                        className="col-span-3 rounded border border-[#d8e2dc] px-2 py-1.5 tabular-nums dark:border-[#1f4236]"
                      />
                      <input
                        type="number"
                        min="0"
                        step="any"
                        required
                        placeholder="Unit Price"
                        value={line.unitPrice}
                        onChange={(e) => {
                          const copy = [...items];
                          copy[idx].unitPrice = Number(e.target.value);
                          setItems(copy);
                        }}
                        className="col-span-3 rounded border border-[#d8e2dc] px-2 py-1.5 tabular-nums dark:border-[#1f4236]"
                      />
                      <button
                        type="button"
                        onClick={() => setItems(items.filter((_, i) => i !== idx))}
                        className="col-span-1 text-slate-400 hover:text-red-600 dark:text-orange-200"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]">Cancel</button>
            <button type="submit" className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600">Save Quotation</button>
          </div>
        </form>
      </Modal>

      {/* PDF / Attachment Preview Modal */}
      <Modal
        open={Boolean(previewAttachment)}
        onClose={() => setPreviewAttachment(null)}
        title={previewAttachment ? `Document Preview — ${previewAttachment.name}` : ''}
        maxWidthClass="max-w-4xl"
      >
        {previewAttachment && (
          <div className="h-[70vh] w-full overflow-hidden rounded-lg border border-[#d8e2dc] bg-slate-100 dark:border-[#1f4236] dark:bg-[#19382d]">
            {previewAttachment.mime.startsWith('image/') ? (
              <img
                src={`/api/attachments/${previewAttachment.id}/file?token=${encodeURIComponent(getStoredToken() || '')}`}
                alt={previewAttachment.name}
                className="h-full w-full object-contain"
              />
            ) : (
              <iframe
                title={previewAttachment.name}
                src={`/api/attachments/${previewAttachment.id}/file?token=${encodeURIComponent(getStoredToken() || '')}`}
                className="h-full w-full"
              />
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
