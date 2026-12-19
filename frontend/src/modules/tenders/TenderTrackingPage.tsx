import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, FileSpreadsheet, FileText } from 'lucide-react';
import { apiGet, apiPatch } from '../../services/api';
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
} from '../../utils/formatters';

interface TrackingRow {
  id: string;
  tender_number: string;
  tender_name: string;
  address: string;
  contact_info: string;
  last_submission_date: string;
  item_name: string;
  unit: string;
  quantity: number;
  rate_incl_vat: number;
  amount: number;
  muchulka_status: string;
  muchulka_date?: string;
  loi_status: string;
  loi_date?: string;
  loa_status: string;
  loa_date?: string;
  pg_status: string;
  pg_date?: string;
  sample_submission_status: string;
  sample_submission_date?: string;
  production_status: string;
  dispatch_status: string;
  dispatch_date?: string;
  remarks?: string;
}

export const TenderTrackingPage: React.FC = () => {
  const { notifySuccess, notifyError } = useNotification();
  const [rows, setRows] = useState<TrackingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<TrackingRow | null>(null);

  const [form, setForm] = useState({
    muchulkaStatus: 'Pending',
    muchulkaDate: '',
    loiStatus: 'Pending',
    loiDate: '',
    loaStatus: 'Pending',
    loaDate: '',
    pgStatus: 'Pending',
    pgDate: '',
    sampleSubmissionStatus: 'Pending',
    sampleSubmissionDate: '',
    productionStatus: 'Not Started',
    dispatchStatus: 'Pending',
    dispatchDate: '',
    remarks: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiGet<TrackingRow[]>('/tender-tracking');
      setRows(data);
    } catch (err) {
      notifyError('Failed to load tender tracking', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openEdit = (r: TrackingRow) => {
    setEditing(r);
    setForm({
      muchulkaStatus: r.muchulka_status,
      muchulkaDate: r.muchulka_date || '',
      loiStatus: r.loi_status,
      loiDate: r.loi_date || '',
      loaStatus: r.loa_status,
      loaDate: r.loa_date || '',
      pgStatus: r.pg_status,
      pgDate: r.pg_date || '',
      sampleSubmissionStatus: r.sample_submission_status,
      sampleSubmissionDate: r.sample_submission_date || '',
      productionStatus: r.production_status,
      dispatchStatus: r.dispatch_status,
      dispatchDate: r.dispatch_date || '',
      remarks: r.remarks || '',
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    try {
      await apiPatch(`/tender-tracking/${editing.id}`, form);
      notifySuccess('Tender Tracking Updated', `${editing.tender_number} milestones saved`);
      setEditing(null);
      loadData();
    } catch (err) {
      notifyError('Update failed', err instanceof Error ? err.message : '');
    }
  };

  const exportTrackingVoucher = (r: TrackingRow, format: 'excel' | 'pdf') => {
    const headerFields = [
      { label: 'Tender Voucher #', value: r.tender_number },
      { label: 'Tender Name', value: r.tender_name },
      { label: 'Authority Address', value: r.address },
      { label: 'Contact Info', value: r.contact_info },
      { label: 'Submission Date', value: formatDate(r.last_submission_date) },
      { label: 'Contracted Item', value: `${r.item_name} (${formatNumber(r.quantity)} ${r.unit})` },
      { label: 'Rate (incl. VAT)', value: formatCurrency(r.rate_incl_vat) },
      { label: 'Total Amount', value: formatCurrency(r.amount) },
      { label: 'Production Status', value: r.production_status },
      { label: 'Dispatch Status', value: `${r.dispatch_status} (${formatDate(r.dispatch_date)})` },
      { label: 'Remarks', value: r.remarks || '—' },
    ];
    const lineItems = [
      { milestone: 'Muchulka', status: r.muchulka_status, date: formatDate(r.muchulka_date) },
      { milestone: 'LOI (Letter of Intent)', status: r.loi_status, date: formatDate(r.loi_date) },
      { milestone: 'LOA (Letter of Award)', status: r.loa_status, date: formatDate(r.loa_date) },
      { milestone: 'Performance Guarantee (PG)', status: r.pg_status, date: formatDate(r.pg_date) },
      { milestone: 'Sample Submission', status: r.sample_submission_status, date: formatDate(r.sample_submission_date) },
      { milestone: 'Production', status: r.production_status, date: '—' },
      { milestone: 'Dispatch', status: r.dispatch_status, date: formatDate(r.dispatch_date) },
    ];
    const safeFile = `tender_tracking_${r.tender_number.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    if (format === 'excel') {
      exportVoucherToExcel(`Tender Tracking — ${r.tender_number}`, headerFields, lineItems, safeFile);
    } else {
      exportVoucherToPdf(`Tender Tracking — ${r.tender_number}`, headerFields, lineItems, safeFile);
    }
  };

  const columns: ColumnDef<TrackingRow>[] = [
    {
      key: 'tender',
      header: 'Tender & Authority',
      sortable: true,
      sortValue: (r) => r.tender_number,
      render: (r) => (
        <div>
          <span className="block font-mono text-xs font-semibold text-slate-900 dark:text-white">{r.tender_number}</span>
          <span className="block text-xs font-medium text-slate-800 dark:text-white">{r.tender_name}</span>
          <span className="block text-[11px] text-slate-500 dark:text-[#e2ebe6]">{r.address} · {r.contact_info}</span>
        </div>
      ),
    },
    {
      key: 'item',
      header: 'Contracted Item & VAT Value',
      render: (r) => (
        <div className="text-xs">
          <span className="block font-medium text-slate-900 dark:text-white">{r.item_name}</span>
          <span className="block font-mono text-slate-600 dark:text-[#e2ebe6]">
            {formatNumber(r.quantity)} {r.unit} @ {formatCurrency(r.rate_incl_vat)} (incl. VAT) ={' '}
            <strong className="text-slate-900 dark:text-white">{formatCurrency(r.amount)}</strong>
          </span>
        </div>
      ),
    },
    {
      key: 'milestones',
      header: 'Legal & Sample Milestones',
      render: (r) => (
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
          <span>Muchulka: <strong>{r.muchulka_status}</strong></span>
          <span>LOI: <strong>{r.loi_status}</strong></span>
          <span>LOA: <strong>{r.loa_status}</strong></span>
          <span>PG: <strong>{r.pg_status}</strong></span>
          <span className="col-span-2">Sample: <strong>{r.sample_submission_status}</strong> ({formatDate(r.sample_submission_date)})</span>
        </div>
      ),
    },
    {
      key: 'fulfillment',
      header: 'Production & Dispatch',
      render: (r) => (
        <div className="space-y-1 text-xs">
          <div>Prod: <StatusBadge status={r.production_status} /></div>
          <div>Disp: <StatusBadge status={r.dispatch_status} /> <span className="font-mono text-[11px] text-slate-500 dark:text-[#e2ebe6]">{formatDate(r.dispatch_date)}</span></div>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Voucher / Update',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => exportTrackingVoucher(r, 'excel')}
            title="Export Tracking Voucher (Excel)"
            className="rounded border border-emerald-200 bg-emerald-50 p-1.5 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => exportTrackingVoucher(r, 'pdf')}
            title="Export Tracking Voucher (PDF)"
            className="rounded border border-red-200 bg-red-50 p-1.5 text-red-700 hover:bg-red-100 dark:border-red-800/70 dark:bg-red-950/40 dark:text-red-300"
          >
            <FileText className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => openEdit(r)}
            className="inline-flex items-center gap-1 rounded border border-[#d8e2dc] px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]"
          >
            <Pencil className="h-3.5 w-3.5" /> Milestones
          </button>
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Won Tender Execution Tracking"
        description="Track Muchulka, LOI, LOA, Performance Guarantee (PG), Sample Submission, Production, and Dispatch milestones."
      />

      <DataTable
        data={rows}
        columns={columns}
        rowKey={(r) => r.id}
        loading={loading}
        searchPlaceholder="Search tender #, name, item..."
        dateFilter={{ getDate: (r) => r.last_submission_date, label: 'Submission' }}
        exportConfig={{
          fileName: 'won_tender_tracking',
          title: 'Won Tender Execution Tracking',
          sheetName: 'Tender Tracking',
          mapRow: (r) => ({
            'Tender #': r.tender_number,
            Name: r.tender_name,
            Item: r.item_name,
            Qty: r.quantity,
            Unit: r.unit,
            'Rate (incl VAT)': r.rate_incl_vat,
            Amount: r.amount,
            Muchulka: r.muchulka_status,
            LOI: r.loi_status,
            LOA: r.loa_status,
            PG: r.pg_status,
            Sample: r.sample_submission_status,
            Production: r.production_status,
            Dispatch: r.dispatch_status,
          }),
        }}
      />

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing ? `Update Milestones — ${editing.tender_number}` : ''}
        subtitle={editing?.tender_name}
      >
        <form onSubmit={handleSave} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Muchulka Status & Date</label>
            <div className="grid grid-cols-2 gap-2">
              <select value={form.muchulkaStatus} onChange={(e) => setForm({ ...form, muchulkaStatus: e.target.value })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]">
                <option value="Pending">Pending</option>
                <option value="Completed">Completed</option>
              </select>
              <input type="date" value={form.muchulkaDate} onChange={(e) => setForm({ ...form, muchulkaDate: e.target.value })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]" />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">LOI Status & Date</label>
            <div className="grid grid-cols-2 gap-2">
              <select value={form.loiStatus} onChange={(e) => setForm({ ...form, loiStatus: e.target.value })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]">
                <option value="Pending">Pending</option>
                <option value="Received">Received</option>
              </select>
              <input type="date" value={form.loiDate} onChange={(e) => setForm({ ...form, loiDate: e.target.value })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]" />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">LOA Status & Date</label>
            <div className="grid grid-cols-2 gap-2">
              <select value={form.loaStatus} onChange={(e) => setForm({ ...form, loaStatus: e.target.value })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]">
                <option value="Pending">Pending</option>
                <option value="Signed">Signed</option>
              </select>
              <input type="date" value={form.loaDate} onChange={(e) => setForm({ ...form, loaDate: e.target.value })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]" />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Performance Guarantee (PG)</label>
            <div className="grid grid-cols-2 gap-2">
              <select value={form.pgStatus} onChange={(e) => setForm({ ...form, pgStatus: e.target.value })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]">
                <option value="Pending">Pending</option>
                <option value="Submitted">Submitted</option>
                <option value="Released">Released</option>
              </select>
              <input type="date" value={form.pgDate} onChange={(e) => setForm({ ...form, pgDate: e.target.value })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]" />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Sample Submission</label>
            <div className="grid grid-cols-2 gap-2">
              <select value={form.sampleSubmissionStatus} onChange={(e) => setForm({ ...form, sampleSubmissionStatus: e.target.value })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]">
                <option value="Pending">Pending</option>
                <option value="Submitted">Submitted</option>
                <option value="Approved">Approved</option>
              </select>
              <input type="date" value={form.sampleSubmissionDate} onChange={(e) => setForm({ ...form, sampleSubmissionDate: e.target.value })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]" />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Production Status</label>
            <select value={form.productionStatus} onChange={(e) => setForm({ ...form, productionStatus: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]">
              <option value="Not Started">Not Started</option>
              <option value="In Progress">In Progress</option>
              <option value="Completed">Completed</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Dispatch Status & Date</label>
            <div className="grid grid-cols-2 gap-2">
              <select value={form.dispatchStatus} onChange={(e) => setForm({ ...form, dispatchStatus: e.target.value })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]">
                <option value="Pending">Pending</option>
                <option value="Scheduled">Scheduled</option>
                <option value="Dispatched">Dispatched</option>
                <option value="Delivered">Delivered</option>
              </select>
              <input type="date" value={form.dispatchDate} onChange={(e) => setForm({ ...form, dispatchDate: e.target.value })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]" />
            </div>
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Remarks</label>
            <textarea rows={2} value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
          </div>

          <div className="sm:col-span-2 flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={() => setEditing(null)} className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]">Cancel</button>
            <button type="submit" className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600">Save Tracking</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
