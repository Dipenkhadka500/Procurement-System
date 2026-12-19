import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Upload, Eye, Check, X, Scale, FileSpreadsheet, FileText } from 'lucide-react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { apiClient, apiGet, apiPost, getStoredToken } from '../../services/api';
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

interface FreightQuotationRow {
  id: string;
  quotation_number: string;
  quotation_date: string;
  etd_date?: string;
  payment_id: string;
  payment_number: string;
  lc_number?: string;
  payment_type: string;
  payment_amount: number;
  payment_currency: string;
  po_id?: string;
  po_number?: string;
  supplier_name?: string;
  freight_forwarder_id: string;
  forwarder_code: string;
  forwarder_name: string;
  dealing_person_name: string;
  contact_number: string;
  origin_label?: string;
  container_info?: string;
  sea_freight_usd: number;
  lorry_freight_inr: number;
  usd_rate_npr: number;
  inr_rate_npr: number;
  sea_freight_npr: number;
  lorry_freight_npr: number;
  total_cost_npr: number;
  shipping_line?: string;
  free_time_days: number;
  remarks?: string;
  approval_status: 'Pending' | 'Approved' | 'Rejected';
  approved_by_name?: string;
  attachments: Array<{
    id: string;
    file_name: string;
    mime_type: string;
  }>;
}

interface PaymentOption {
  id: string;
  payment_number: string;
  payment_direction: 'SUPPLIER' | 'CUSTOMER';
  payment_type: string;
  lc_number?: string;
  po_number?: string;
  supplier_name?: string;
  amount: number;
  currency: string;
  payment_date: string;
}

export const FreightForwarderQuotationsPage: React.FC = () => {
  const { master, hasPermission } = useAuth();
  const { notifySuccess, notifyError, confirmAction } = useNotification();

  const [rows, setRows] = useState<FreightQuotationRow[]>([]);
  const [payments, setPayments] = useState<PaymentOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [nextCode, setNextCode] = useState('Frieght-83/84-0001');
  const [comparePaymentId, setComparePaymentId] = useState('');
  const [previewAttachment, setPreviewAttachment] = useState<{ id: string; name: string; mime: string } | null>(null);

  const canManage = hasPermission('SHIPMENT_MANAGE', 'PAYMENT_MANAGE', 'PO_MANAGE');
  const canApprove = hasPermission('SHIPMENT_MANAGE', 'QUOTATION_MD_APPROVE', 'PO_APPROVE', 'PAYMENT_MANAGE');

  const usdRate = master?.exchangeRates.find((r) => r.currency_code === 'USD')?.rate_to_npr || 135;
  const inrRate = master?.exchangeRates.find((r) => r.currency_code === 'INR')?.rate_to_npr || 1.6;

  const [form, setForm] = useState({
    quotationDate: todayIso(),
    etdDate: todayIso(),
    paymentId: '',
    freightForwarderId: '',
    dealingPersonName: '',
    contactNumber: '',
    originLabel: 'Xiamen to Kol',
    containerInfo: '1 container (27.3 MT)',
    seaFreightUsd: 0,
    lorryFreightInr: 0,
    shippingLine: '',
    freeTimeDays: 21,
    remarks: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [fqData, pData] = await Promise.all([
        apiGet<FreightQuotationRow[]>('/freight-quotations'),
        apiGet<PaymentOption[]>('/payments'),
      ]);
      setRows(fqData);
      setPayments(pData.filter((p) => p.payment_direction === 'SUPPLIER'));
    } catch (err) {
      notifyError('Failed to load freight quotations', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openCreateModal = async () => {
    try {
      const res = await apiGet<{ code: string }>('/next-code/freight_quotation');
      if (res?.code) setNextCode(res.code);
    } catch {
      // Fallback display stays
    }
    setCreateOpen(true);
  };

  const handleForwarderChange = (ffId: string) => {
    const ff = master?.freightForwarders.find((f) => f.id === ffId);
    setForm((prev) => ({
      ...prev,
      freightForwarderId: ffId,
      dealingPersonName: ff?.contact_person || prev.dealingPersonName,
      contactNumber: ff?.phone || prev.contactNumber,
    }));
  };

  const previewSeaNpr = Number((form.seaFreightUsd * usdRate).toFixed(2));
  const previewLorryNpr = Number((form.lorryFreightInr * inrRate).toFixed(2));
  const previewTotalNpr = Number((previewSeaNpr + previewLorryNpr).toFixed(2));

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.paymentId || !form.freightForwarderId) {
      notifyError('Validation', 'Please select an LC/TT Payment reference and a Freight Forwarder');
      return;
    }
    try {
      const res = await apiPost<{ quotationNumber: string }>('/freight-quotations', form);
      notifySuccess('Freight Quotation Saved', `Voucher ${res.data.quotationNumber} created`);
      setCreateOpen(false);
      setForm({
        quotationDate: todayIso(),
        etdDate: todayIso(),
        paymentId: form.paymentId,
        freightForwarderId: '',
        dealingPersonName: '',
        contactNumber: '',
        originLabel: 'Xiamen to Kol',
        containerInfo: '1 container (27.3 MT)',
        seaFreightUsd: 0,
        lorryFreightInr: 0,
        shippingLine: '',
        freeTimeDays: 21,
        remarks: '',
      });
      loadData();
    } catch (err) {
      notifyError('Save failed', err instanceof Error ? err.message : '');
    }
  };

  const handleDecision = async (row: FreightQuotationRow, action: 'APPROVED' | 'REJECTED') => {
    const ok = await confirmAction({
      title: `${action === 'APPROVED' ? 'Approve' : 'Reject'} ${row.quotation_number}?`,
      message: `${row.forwarder_name} — Sea USD ${formatNumber(row.sea_freight_usd)} + Lorry INR ${formatNumber(row.lorry_freight_inr)} = Total ${formatCurrency(row.total_cost_npr)}.`,
      confirmLabel: action === 'APPROVED' ? 'Approve Forwarder' : 'Reject Quote',
      tone: action === 'REJECTED' ? 'danger' : 'primary',
    });
    if (!ok) return;
    try {
      await apiPost(`/freight-quotations/${row.id}/decision`, { action });
      notifySuccess('Decision Saved', `${row.quotation_number} marked ${action === 'APPROVED' ? 'Approved' : 'Rejected'}`);
      loadData();
    } catch (err) {
      notifyError('Decision failed', err instanceof Error ? err.message : '');
    }
  };

  const handleUpload = async (quoteId: string, file: File, replace: boolean) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('replace', String(replace));
    try {
      await apiClient.post(`/freight-quotations/${quoteId}/attachment`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      notifySuccess('PDF Imported', file.name);
      loadData();
    } catch (err) {
      notifyError('Upload failed', err instanceof Error ? err.message : '');
    }
  };

  const exportSingleVoucher = (q: FreightQuotationRow, format: 'excel' | 'pdf') => {
    const headerFields = [
      { label: 'Quotation Number', value: q.quotation_number },
      { label: 'Quotation Date', value: formatDate(q.quotation_date) },
      { label: 'ETD Date', value: formatDate(q.etd_date) },
      { label: 'LC / TT Payment Ref', value: `${q.payment_number}${q.lc_number ? ` (LC: ${q.lc_number})` : ''}` },
      { label: 'PO / Supplier', value: `${q.po_number || '—'} · ${q.supplier_name || '—'}` },
      { label: 'Container / Cargo', value: q.container_info || '—' },
      { label: 'Forwarder Code', value: q.forwarder_code },
      { label: 'Forwarder Name', value: q.forwarder_name },
      { label: 'Dealing Person', value: q.dealing_person_name },
      { label: 'Contact Number', value: q.contact_number },
      { label: 'Shipping Line', value: q.shipping_line || '—' },
      { label: 'Free Time (Days)', value: q.free_time_days },
      { label: 'Approval Status', value: q.approval_status },
      { label: 'Remarks', value: q.remarks || '—' },
    ];
    const lines = [
      {
        leg: q.origin_label || 'Supplier Port to Kolkata',
        currency: 'USD',
        amount: q.sea_freight_usd,
        exchange_rate_npr: q.usd_rate_npr,
        amount_npr: q.sea_freight_npr,
      },
      {
        leg: 'Kolkata Port to Biratnagar',
        currency: 'INR',
        amount: q.lorry_freight_inr,
        exchange_rate_npr: q.inr_rate_npr,
        amount_npr: q.lorry_freight_npr,
      },
      {
        leg: 'TOTAL LANDED FREIGHT COST',
        currency: 'NPR',
        amount: q.total_cost_npr,
        exchange_rate_npr: 1,
        amount_npr: q.total_cost_npr,
      },
    ];
    const file = `freight_voucher_${q.quotation_number.replace(/\//g, '-')}`;
    if (format === 'excel') {
      exportVoucherToExcel(`Freight Forwarder Quotation — ${q.quotation_number}`, headerFields, lines, file);
    } else {
      exportVoucherToPdf(`Freight Forwarder Quotation — ${q.quotation_number}`, headerFields, lines, file);
    }
  };

  const comparisonQuotes = useMemo(() => {
    if (!comparePaymentId) return [];
    return rows
      .filter((r) => r.payment_id === comparePaymentId)
      .sort((a, b) => a.total_cost_npr - b.total_cost_npr);
  }, [rows, comparePaymentId]);

  const exportComparisonExcel = () => {
    if (comparisonQuotes.length === 0) return;
    const head = comparisonQuotes[0];
    const aoa: Array<Array<string | number>> = [
      ['Birat Healthcare Industries Pvt. Ltd'],
      ['Sea Freight, Port Clearance and Transportation upto Factory'],
      [`${head.supplier_name || ''} LC No.: ${head.lc_number || head.payment_number}`, '', '', '', head.container_info || '', '', '', '', '', `ETD: ${formatDate(head.etd_date)}`, `Date: ${formatDate(head.quotation_date)}`],
      [],
      [
        'S.N.',
        'Quotation #',
        'Service Provider Name',
        'Contact Person',
        'Contact No.',
        `Sea Freight (${head.origin_label || 'Origin to Kol'}) USD`,
        'Lorry Freight (Kol to Brt) INR',
        'FX USD',
        'FX INR',
        'Amount NRS (Sea)',
        'Amount NRS (Lorry)',
        'Total NRS',
        'Free Time (Days)',
        'Shipping Line',
        'Other Charges / Remarks',
        'Approval',
      ],
      ...comparisonQuotes.map((cq, idx) => [
        idx + 1,
        cq.quotation_number,
        cq.forwarder_name,
        cq.dealing_person_name,
        cq.contact_number,
        cq.sea_freight_usd,
        cq.lorry_freight_inr,
        cq.usd_rate_npr,
        cq.inr_rate_npr,
        cq.sea_freight_npr,
        cq.lorry_freight_npr,
        cq.total_cost_npr,
        cq.free_time_days,
        cq.shipping_line || '',
        cq.remarks || '',
        cq.approval_status,
      ]),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'FreightComparison');
    XLSX.writeFile(wb, `freight_comparison_${(head.lc_number || head.payment_number).replace(/\//g, '-')}.xlsx`);
  };

  const exportComparisonPdf = () => {
    if (comparisonQuotes.length === 0) return;
    const head = comparisonQuotes[0];
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    doc.setFontSize(14);
    doc.text('Birat Healthcare Industries Pvt. Ltd', doc.internal.pageSize.getWidth() / 2, 32, { align: 'center' });
    doc.setFontSize(11);
    doc.text('Sea Freight, Port Clearance and Transportation upto Factory', doc.internal.pageSize.getWidth() / 2, 50, { align: 'center' });
    doc.setFontSize(9);
    doc.text(`${head.supplier_name || ''}  |  LC No.: ${head.lc_number || head.payment_number}  |  ${head.container_info || ''}`, 36, 70);
    doc.text(`ETD: ${formatDate(head.etd_date)}   Date: ${formatDate(head.quotation_date)}`, doc.internal.pageSize.getWidth() - 36, 70, { align: 'right' });

    autoTable(doc, {
      startY: 82,
      head: [
        [
          'S.N.',
          'Service Provider Name',
          'Contact Person',
          'Contact No.',
          `Sea (USD)\n${head.origin_label || 'Origin-Kol'}`,
          'Lorry (INR)\nKol-Brt',
          'USD Rate',
          'INR Rate',
          'NRS Sea',
          'NRS Lorry',
          'Total NRS',
          'Free Days',
          'Line',
          'Remarks / Other Charges',
        ],
      ],
      body: comparisonQuotes.map((cq, idx) => [
        idx + 1,
        cq.forwarder_name,
        cq.dealing_person_name,
        cq.contact_number,
        formatNumber(cq.sea_freight_usd, 2),
        formatNumber(cq.lorry_freight_inr, 2),
        formatNumber(cq.usd_rate_npr, 2),
        formatNumber(cq.inr_rate_npr, 4),
        formatNumber(cq.sea_freight_npr, 2),
        formatNumber(cq.lorry_freight_npr, 2),
        formatNumber(cq.total_cost_npr, 2),
        cq.free_time_days,
        cq.shipping_line || '—',
        cq.remarks || '—',
      ]),
      styles: { fontSize: 7.2, cellPadding: 3.5 },
      headStyles: { fillColor: [11, 25, 44], textColor: [255, 255, 255], halign: 'center' },
      columnStyles: {
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right' },
        8: { halign: 'right' },
        9: { halign: 'right' },
        10: { halign: 'right', fontStyle: 'bold' },
        11: { halign: 'center' },
      },
    });
    doc.save(`freight_comparison_${(head.lc_number || head.payment_number).replace(/\//g, '-')}.pdf`);
  };

  // Exact column order requested by user, with PDF Import strictly AFTER Approval column
  const columns: ColumnDef<FreightQuotationRow>[] = [
    {
      key: 'quotation_number',
      header: 'Freight Quote #',
      sortable: true,
      sortValue: (q) => q.quotation_number,
      render: (q) => (
        <div className="whitespace-nowrap">
          <span className="block font-mono text-xs font-semibold text-slate-900 dark:text-white">{q.quotation_number}</span>
          <span className="block font-mono text-[10px] text-slate-500 dark:text-[#e2ebe6]">
            Dt: {formatDate(q.quotation_date)} · ETD: {formatDate(q.etd_date)}
          </span>
          <span className="block font-mono text-[10px] text-emerald-700 dark:text-green-300">
            {q.lc_number ? `LC: ${q.lc_number}` : q.payment_number}
          </span>
        </div>
      ),
    },
    {
      key: 'forwarder_code',
      header: 'FF Code',
      sortable: true,
      sortValue: (q) => q.forwarder_code,
      render: (q) => <span className="font-mono text-xs text-slate-700 dark:text-[#f1f5f3]">{q.forwarder_code}</span>,
    },
    {
      key: 'forwarder_name',
      header: 'Forwarder Name',
      sortable: true,
      sortValue: (q) => q.forwarder_name,
      render: (q) => <span className="text-xs font-medium text-slate-900 dark:text-white">{q.forwarder_name}</span>,
    },
    {
      key: 'dealing_person_name',
      header: 'Dealing Person',
      render: (q) => <span className="text-xs text-slate-700 dark:text-[#f1f5f3]">{q.dealing_person_name}</span>,
    },
    {
      key: 'contact_number',
      header: 'Contact No.',
      render: (q) => <span className="font-mono text-xs text-slate-600 dark:text-[#e2ebe6]">{q.contact_number}</span>,
    },
    {
      key: 'sea_freight_usd',
      header: 'Supplier → Kol (USD)',
      align: 'right',
      sortable: true,
      sortValue: (q) => q.sea_freight_usd,
      render: (q) => (
        <div className="text-right font-mono text-xs">
          <span className="block font-semibold text-slate-900 dark:text-white">$ {formatNumber(q.sea_freight_usd, 2)}</span>
          <span className="block text-[10px] text-slate-500 dark:text-[#e2ebe6]">NPR {formatNumber(q.sea_freight_npr, 0)}</span>
        </div>
      ),
    },
    {
      key: 'lorry_freight_inr',
      header: 'Kol → Brt (INR)',
      align: 'right',
      sortable: true,
      sortValue: (q) => q.total_cost_npr,
      render: (q) => (
        <div className="text-right font-mono text-xs">
          <span className="block font-semibold text-slate-900 dark:text-white">₹ {formatNumber(q.lorry_freight_inr, 2)}</span>
          <span className="block text-[10px] font-semibold text-emerald-700 dark:text-green-300">Total NPR {formatNumber(q.total_cost_npr, 0)}</span>
        </div>
      ),
    },
    {
      key: 'shipping_line',
      header: 'Shipping Line',
      render: (q) => <span className="text-xs text-slate-700 dark:text-[#f1f5f3]">{q.shipping_line || '—'}</span>,
    },
    {
      key: 'free_time_days',
      header: 'Free Time',
      align: 'center',
      render: (q) => <span className="font-mono text-xs text-slate-800 dark:text-white">{q.free_time_days} d</span>,
    },
    {
      key: 'remarks',
      header: 'Remarks',
      render: (q) => <span className="block max-w-[160px] truncate text-xs text-slate-600 dark:text-[#e2ebe6]" title={q.remarks || ''}>{q.remarks || '—'}</span>,
    },
    {
      key: 'approval_status',
      header: 'Approval',
      render: (q) => (
        <div className="flex flex-col items-start gap-1">
          <StatusBadge status={q.approval_status} />
          {q.approval_status === 'Pending' && canApprove && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleDecision(q, 'APPROVED')}
                className="inline-flex items-center gap-0.5 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
              >
                <Check className="h-3 w-3" /> Approve
              </button>
              <button
                type="button"
                onClick={() => handleDecision(q, 'REJECTED')}
                className="inline-flex items-center gap-0.5 rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-100 dark:border-red-800/70 dark:bg-red-950/40 dark:text-red-300"
              >
                <X className="h-3 w-3" /> Reject
              </button>
            </div>
          )}
        </div>
      ),
    },
    // PDF File Import/Preview strictly AFTER Approval column
    {
      key: 'pdf_doc',
      header: 'PDF File',
      render: (q) => (
        <div className="flex flex-wrap items-center gap-1">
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
                className="inline-flex items-center gap-1 rounded border border-[#d8e2dc] bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-[#f1f5f3] dark:hover:bg-[#1f4437]"
              >
                <Eye className="h-3 w-3 text-emerald-600 dark:text-green-300" /> View
              </button>
              {canManage && (
                <label className="cursor-pointer rounded border border-[#d8e2dc] px-1.5 py-1 text-[11px] text-slate-600 hover:bg-slate-50 dark:border-[#1f4236] dark:text-[#e2ebe6] dark:hover:bg-[#19382d]">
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
          ) : canManage ? (
            <label
              className={`inline-flex cursor-pointer items-center gap-1 rounded border border-dashed px-2 py-1 text-[11px] ${
                q.approval_status === 'Approved'
                  ? 'border-emerald-600 bg-emerald-50 font-semibold text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/45 dark:text-green-300'
                  : 'border-slate-300 text-slate-500 hover:border-emerald-600 hover:text-emerald-700 dark:border-[#2b5747] dark:text-[#e2ebe6]'
              }`}
              title={q.approval_status === 'Approved' ? 'Upload approved forwarder quotation PDF' : 'Upload quotation PDF'}
            >
              <Upload className="h-3 w-3" /> Import PDF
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
          ) : (
            <span className="text-[11px] text-slate-400 dark:text-orange-200">—</span>
          )}
        </div>
      ),
    },
    {
      key: 'voucher_export',
      header: 'Voucher',
      align: 'right',
      render: (q) => (
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => exportSingleVoucher(q, 'excel')}
            title="Export Voucher Excel"
            className="rounded border border-[#d8e2dc] p-1 text-emerald-700 hover:bg-emerald-50 dark:border-[#1f4236] dark:text-green-300 dark:hover:bg-emerald-950/60"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => exportSingleVoucher(q, 'pdf')}
            title="Export Voucher PDF"
            className="rounded border border-[#d8e2dc] p-1 text-red-700 hover:bg-red-50 dark:border-[#1f4236] dark:text-red-300 dark:hover:bg-red-950/60"
          >
            <FileText className="h-3.5 w-3.5" />
          </button>
        </div>
      ),
    },
  ];

  const paymentOptionsForCompare = useMemo(
    () =>
      Array.from(
        new Map(
          rows.map((r) => [
            r.payment_id,
            `${r.lc_number ? `LC ${r.lc_number}` : r.payment_number}${r.supplier_name ? ` — ${r.supplier_name}` : ''}`,
          ])
        ).entries()
      ),
    [rows]
  );

  return (
    <div>
      <PageHeader
        title="Freight Forwarder Quotations"
        description="Compare sea & inland freight quotes after LC/TT Payment, approve the best L1 forwarder rate, import signed PDF, and proceed to Import Shipments."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-lg border border-[#d8e2dc] bg-white px-2.5 py-1.5 text-xs dark:border-[#1f4236] dark:bg-[#0f221b]">
              <Scale className="h-4 w-4 text-emerald-600 dark:text-green-300" />
              <select
                value={comparePaymentId}
                onChange={(e) => setComparePaymentId(e.target.value)}
                className="bg-transparent font-medium text-slate-700 focus:outline-none dark:text-[#f1f5f3]"
              >
                <option value="">Compare by LC / TT Payment...</option>
                {paymentOptionsForCompare.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            {canManage && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                <Plus className="h-4 w-4" />
                Add Freight Quote
              </button>
            )}
          </div>
        }
      />

      {/* Birat Healthcare Comparison Sheet (modeled on attached Excel sheet) */}
      {comparePaymentId && comparisonQuotes.length > 0 && (
        <div className="mb-5 rounded-xl border border-emerald-200 bg-white overflow-hidden dark:border-emerald-800/70 dark:bg-[#0f221b]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#d8e2dc] bg-[#0d2b22] px-5 py-3 text-white dark:border-[#1f4236] dark:bg-[#11352a]">
            <div>
              <p className="text-[11px] font-medium text-emerald-300">Birat Healthcare Industries Pvt. Ltd</p>
              <h3 className="text-sm font-bold">Sea Freight, Port Clearance and Transportation upto Factory</h3>
              <p className="mt-0.5 font-mono text-[11px] text-slate-300">
                {comparisonQuotes[0].supplier_name || '—'} · LC No.: {comparisonQuotes[0].lc_number || comparisonQuotes[0].payment_number} ·{' '}
                {comparisonQuotes[0].container_info || 'Standard Container'} · ETD: {formatDate(comparisonQuotes[0].etd_date)} · Date:{' '}
                {formatDate(comparisonQuotes[0].quotation_date)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={exportComparisonExcel}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" /> Excel Sheet
              </button>
              <button
                type="button"
                onClick={exportComparisonPdf}
                className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
              >
                <FileText className="h-3.5 w-3.5" /> PDF Sheet
              </button>
              <button
                type="button"
                onClick={() => setComparePaymentId('')}
                className="rounded-lg border border-white/20 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10"
              >
                Close
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#d8e2dc] bg-slate-100 text-[11px] font-semibold text-slate-700 dark:border-[#1f4236] dark:bg-[#19382d] dark:text-[#f1f5f3]">
                  <th rowSpan={2} className="border-r border-[#d8e2dc] px-2 py-2 text-center dark:border-[#1f4236]">S.N.</th>
                  <th rowSpan={2} className="border-r border-[#d8e2dc] px-3 py-2 text-left dark:border-[#1f4236]">Service Provider Name</th>
                  <th rowSpan={2} className="border-r border-[#d8e2dc] px-2 py-2 text-left dark:border-[#1f4236]">Contact Person</th>
                  <th rowSpan={2} className="border-r border-[#d8e2dc] px-2 py-2 text-left dark:border-[#1f4236]">Contact No.</th>
                  <th className="border-r border-[#d8e2dc] px-2 py-1 text-center dark:border-[#1f4236]">Sea Freight</th>
                  <th className="border-r border-[#d8e2dc] px-2 py-1 text-center dark:border-[#1f4236]">Lorry Freight</th>
                  <th colSpan={2} className="border-r border-[#d8e2dc] px-2 py-1 text-center dark:border-[#1f4236]">Exchange Rate</th>
                  <th colSpan={3} className="border-r border-[#d8e2dc] px-2 py-1 text-center dark:border-[#1f4236]">Amount (NRS)</th>
                  <th rowSpan={2} className="border-r border-[#d8e2dc] px-2 py-2 text-center dark:border-[#1f4236]">Free Time (Days)</th>
                  <th rowSpan={2} className="px-3 py-2 text-left">Other Charges / Remarks</th>
                </tr>
                <tr className="border-b border-[#d8e2dc] bg-slate-50 text-[10px] font-semibold text-slate-600 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-[#e2ebe6]">
                  <th className="border-r border-[#d8e2dc] px-2 py-1 text-right dark:border-[#1f4236]">{comparisonQuotes[0].origin_label || 'Origin to Kol'} (USD)</th>
                  <th className="border-r border-[#d8e2dc] px-2 py-1 text-right dark:border-[#1f4236]">Kol to Brt (INR)</th>
                  <th className="border-r border-[#d8e2dc] px-2 py-1 text-right dark:border-[#1f4236]">USD</th>
                  <th className="border-r border-[#d8e2dc] px-2 py-1 text-right dark:border-[#1f4236]">INR</th>
                  <th className="border-r border-[#d8e2dc] px-2 py-1 text-right dark:border-[#1f4236]">NRS Sea</th>
                  <th className="border-r border-[#d8e2dc] px-2 py-1 text-right dark:border-[#1f4236]">NRS Lorry</th>
                  <th className="border-r border-[#d8e2dc] px-2 py-1 text-right dark:border-[#1f4236]">Total NRS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f0] dark:divide-[#1a382d]">
                {comparisonQuotes.map((cq, idx) => (
                  <tr key={cq.id} className={idx === 0 ? 'bg-emerald-50/50' : ''}>
                    <td className="border-r border-[#e9efeb] px-2 py-2 text-center font-mono dark:border-[#1b3a30]">{idx + 1}</td>
                    <td className="border-r border-[#e9efeb] px-3 py-2 font-medium text-slate-900 dark:border-[#1b3a30] dark:text-white">
                      {cq.forwarder_name}
                      {idx === 0 && <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950/70 dark:text-green-300">L1 Best</span>}
                    </td>
                    <td className="border-r border-[#e9efeb] px-2 py-2 text-slate-700 dark:border-[#1b3a30] dark:text-[#f1f5f3]">{cq.dealing_person_name}</td>
                    <td className="border-r border-[#e9efeb] px-2 py-2 font-mono text-slate-600 dark:border-[#1b3a30] dark:text-[#e2ebe6]">{cq.contact_number}</td>
                    <td className="border-r border-[#e9efeb] px-2 py-2 text-right font-mono dark:border-[#1b3a30]">{formatNumber(cq.sea_freight_usd, 2)}</td>
                    <td className="border-r border-[#e9efeb] px-2 py-2 text-right font-mono dark:border-[#1b3a30]">{cq.lorry_freight_inr > 0 ? formatNumber(cq.lorry_freight_inr, 2) : '—'}</td>
                    <td className="border-r border-[#e9efeb] px-2 py-2 text-right font-mono text-slate-500 dark:border-[#1b3a30] dark:text-[#e2ebe6]">{formatNumber(cq.usd_rate_npr, 2)}</td>
                    <td className="border-r border-[#e9efeb] px-2 py-2 text-right font-mono text-slate-500 dark:border-[#1b3a30] dark:text-[#e2ebe6]">{formatNumber(cq.inr_rate_npr, 4)}</td>
                    <td className="border-r border-[#e9efeb] px-2 py-2 text-right font-mono dark:border-[#1b3a30]">{formatNumber(cq.sea_freight_npr, 2)}</td>
                    <td className="border-r border-[#e9efeb] px-2 py-2 text-right font-mono dark:border-[#1b3a30]">{cq.lorry_freight_npr > 0 ? formatNumber(cq.lorry_freight_npr, 2) : '—'}</td>
                    <td className="border-r border-[#e9efeb] px-2 py-2 text-right font-mono font-bold text-slate-900 dark:border-[#1b3a30] dark:text-white">{formatNumber(cq.total_cost_npr, 2)}</td>
                    <td className="border-r border-[#e9efeb] px-2 py-2 text-center font-mono dark:border-[#1b3a30]">{cq.free_time_days}</td>
                    <td className="px-3 py-2 text-slate-600 dark:text-[#e2ebe6]">
                      {cq.shipping_line ? `${cq.shipping_line} · ` : ''}
                      {cq.remarks || '—'}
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
        searchPlaceholder="Search Frieght-#, LC #, forwarder, contact, line..."
        dateFilter={{ getDate: (q) => q.quotation_date, label: 'Quote Date' }}
        exportConfig={{
          fileName: 'freight_forwarder_quotations',
          title: 'Freight Forwarder Quotations',
          sheetName: 'FreightQuotes',
          mapRow: (q) => ({
            'Freight Quotation No.': q.quotation_number,
            'Quotation Date': formatDate(q.quotation_date),
            'ETD Date': formatDate(q.etd_date),
            'LC / Payment Ref': q.lc_number || q.payment_number,
            'Freight Forwarder Code': q.forwarder_code,
            'Freight Forwarder Name': q.forwarder_name,
            'Dealing Person Name': q.dealing_person_name,
            'Contact Number': q.contact_number,
            'Supplier to Kolkata (USD)': q.sea_freight_usd,
            'Kolkata to Biratnagar (INR)': q.lorry_freight_inr,
            'USD Rate': q.usd_rate_npr,
            'INR Rate': q.inr_rate_npr,
            'Sea Freight (NPR)': q.sea_freight_npr,
            'Lorry Freight (NPR)': q.lorry_freight_npr,
            'Total Cost (NPR)': q.total_cost_npr,
            'Shipping Line': q.shipping_line || '',
            'Free Time (Days)': q.free_time_days,
            Remarks: q.remarks || '',
            Approval: q.approval_status,
          }),
        }}
      />

      {/* Add Freight Quotation Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Add Freight Forwarder Quotation"
        subtitle={`Auto-generated voucher number: ${nextCode}`}
        maxWidthClass="max-w-3xl"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Voucher Number (Auto)</label>
              <input
                type="text"
                readOnly
                value={nextCode}
                className="w-full rounded-lg border border-[#d8e2dc] bg-slate-100 px-3 py-2 font-mono text-sm font-semibold text-slate-700 dark:border-[#1f4236] dark:bg-[#19382d] dark:text-[#f1f5f3]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Date of Quotation</label>
              <input
                type="date"
                required
                value={form.quotationDate}
                onChange={(e) => setForm({ ...form, quotationDate: e.target.value })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">ETD Date</label>
              <input
                type="date"
                value={form.etdDate}
                onChange={(e) => setForm({ ...form, etdDate: e.target.value })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">LC / TT Payment Reference</label>
              <select
                required
                value={form.paymentId}
                onChange={(e) => setForm({ ...form, paymentId: e.target.value })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              >
                <option value="">Select LC / TT Payment...</option>
                {payments.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.payment_number} · {p.lc_number ? `LC ${p.lc_number}` : p.payment_type}
                    {p.supplier_name ? ` — ${p.supplier_name}` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Freight Forwarder</label>
              <select
                required
                value={form.freightForwarderId}
                onChange={(e) => handleForwarderChange(e.target.value)}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              >
                <option value="">Select Freight Forwarder...</option>
                {master?.freightForwarders.map((ff) => (
                  <option key={ff.id} value={ff.id}>
                    {ff.code} — {ff.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Dealing Person Name</label>
              <input
                type="text"
                required
                value={form.dealingPersonName}
                onChange={(e) => setForm({ ...form, dealingPersonName: e.target.value })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
                placeholder="e.g. Bikey Sir"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Contact Number</label>
              <input
                type="text"
                required
                value={form.contactNumber}
                onChange={(e) => setForm({ ...form, contactNumber: e.target.value })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
                placeholder="e.g. +977 9801030344"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Origin Leg Label</label>
              <input
                type="text"
                value={form.originLabel}
                onChange={(e) => setForm({ ...form, originLabel: e.target.value })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
                placeholder="e.g. Xiamen to Kol"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Container / Cargo Info</label>
              <input
                type="text"
                value={form.containerInfo}
                onChange={(e) => setForm({ ...form, containerInfo: e.target.value })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
                placeholder="e.g. 1 container (27.3 MT)"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                Cost Supplier Location → Kolkata Port (USD)
              </label>
              <input
                type="number"
                min="0"
                step="any"
                required
                value={form.seaFreightUsd}
                onChange={(e) => setForm({ ...form, seaFreightUsd: Number(e.target.value) })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]"
              />
              <span className="mt-0.5 block font-mono text-[11px] text-slate-500 dark:text-[#e2ebe6]">
                Rate {usdRate} → NPR {formatNumber(previewSeaNpr, 2)}
              </span>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                Cost Kolkata Port → Biratnagar (INR)
              </label>
              <input
                type="number"
                min="0"
                step="any"
                required
                value={form.lorryFreightInr}
                onChange={(e) => setForm({ ...form, lorryFreightInr: Number(e.target.value) })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]"
              />
              <span className="mt-0.5 block font-mono text-[11px] text-slate-500 dark:text-[#e2ebe6]">
                Rate {inrRate} → NPR {formatNumber(previewLorryNpr, 2)}
              </span>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Shipping Line</label>
              <input
                type="text"
                value={form.shippingLine}
                onChange={(e) => setForm({ ...form, shippingLine: e.target.value })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
                placeholder="e.g. PIL Direct, MSC"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Free Time (Days)</label>
              <input
                type="number"
                min="0"
                required
                value={form.freeTimeDays}
                onChange={(e) => setForm({ ...form, freeTimeDays: Number(e.target.value) })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]"
              />
            </div>
          </div>

          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 flex items-center justify-between text-sm dark:border-emerald-800/70 dark:bg-emerald-950/45">
            <span className="font-medium text-emerald-900 dark:text-green-200">Estimated Total Freight Cost (NPR)</span>
            <span className="font-mono text-base font-bold text-emerald-800 dark:text-green-300">{formatCurrency(previewTotalNpr)}</span>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Remarks / Other Charges</label>
            <input
              type="text"
              value={form.remarks}
              onChange={(e) => setForm({ ...form, remarks: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              placeholder="e.g. No Hidden cost, Validity 25th Aug 2026, DO Charge NPR 2260/BL"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600"
            >
              Save Quotation
            </button>
          </div>
        </form>
      </Modal>

      {/* PDF / Attachment Preview Modal */}
      <Modal
        open={Boolean(previewAttachment)}
        onClose={() => setPreviewAttachment(null)}
        title={previewAttachment ? `Freight Document Preview — ${previewAttachment.name}` : ''}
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
