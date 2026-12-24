import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Eye,
  FileSpreadsheet,
  FileText,
  Paperclip,
  Pencil,
  Upload,
} from 'lucide-react';
import { apiClient, apiGet, apiPatch } from '../../services/api';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import {
  AttachmentPreviewModal,
  type PreviewAttachmentTarget,
} from '../../components/ui/AttachmentPreviewModal';
import {
  exportVoucherToExcel,
  exportVoucherToPdf,
  formatCurrency,
  formatDate,
  formatNumber,
} from '../../utils/formatters';
import { TENDER_ITEM_CATEGORIES, type TenderItemCategory } from './tenderTypes';

type AttachmentMilestone = 'loi' | 'loa' | 'pg' | 'sample' | 'dispatch';

type FlowStageKey =
  | 'all'
  | 'loi_process'
  | 'loa_process'
  | 'pg_process'
  | 'sample_process'
  | 'production_process'
  | 'dispatch_process';

interface TrackingRow {
  id: string;
  tender_number: string;
  tender_name: string;
  item_category?: string;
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
  loi_attachment_name?: string | null;
  loi_attachment_mime?: string | null;
  loa_status: string;
  loa_date?: string;
  loa_attachment_name?: string | null;
  loa_attachment_mime?: string | null;
  pg_status: string;
  pg_date?: string;
  pg_attachment_name?: string | null;
  pg_attachment_mime?: string | null;
  sample_submission_status: string;
  sample_submission_date?: string;
  sample_attachment_name?: string | null;
  sample_attachment_mime?: string | null;
  production_status: string;
  dispatch_status: string;
  dispatch_date?: string;
  dispatch_attachment_name?: string | null;
  dispatch_attachment_mime?: string | null;
  remarks?: string;
}

const ALLOWED_ATTACHMENT_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const ALLOWED_ATTACHMENT_EXT = /\.(pdf|jpe?g|png)$/i;

function resolveCategory(raw?: string): TenderItemCategory {
  if (raw && (TENDER_ITEM_CATEGORIES as readonly string[]).includes(raw)) {
    return raw as TenderItemCategory;
  }
  return 'Others';
}

function getAttachmentMeta(row: TrackingRow, milestone: AttachmentMilestone) {
  switch (milestone) {
    case 'loi':
      return { name: row.loi_attachment_name, mime: row.loi_attachment_mime };
    case 'loa':
      return { name: row.loa_attachment_name, mime: row.loa_attachment_mime };
    case 'pg':
      return { name: row.pg_attachment_name, mime: row.pg_attachment_mime };
    case 'sample':
      return { name: row.sample_attachment_name, mime: row.sample_attachment_mime };
    case 'dispatch':
      return { name: row.dispatch_attachment_name, mime: row.dispatch_attachment_mime };
  }
}

interface MilestoneAttachmentControlProps {
  row: TrackingRow;
  milestone: AttachmentMilestone;
  label: string;
  uploading: boolean;
  onUpload: (row: TrackingRow, milestone: AttachmentMilestone, file: File) => void;
  onPreview: (target: PreviewAttachmentTarget) => void;
}

const MilestoneAttachmentControl: React.FC<MilestoneAttachmentControlProps> = ({
  row,
  milestone,
  label,
  uploading,
  onUpload,
  onPreview,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const meta = getAttachmentMeta(row, milestone);

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-lg border border-dashed border-[#c7d6ce] bg-slate-50/70 px-2.5 py-1.5 text-[11px] dark:border-[#244c3d] dark:bg-[#0b1c16]">
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            onUpload(row, milestone, file);
          }
          e.target.value = '';
        }}
      />
      <Paperclip className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-green-300" />
      <span className="min-w-0 flex-1 truncate text-slate-700 dark:text-[#e2ebe6]" title={meta.name || `No ${label} file attached`}>
        {meta.name ? meta.name : `No ${label} file (PDF/JPG/PNG)`}
      </span>
      {meta.name && (
        <button
          type="button"
          onClick={() =>
            onPreview({
              apiPath: `/tender-tracking/${row.id}/attachments/${milestone}`,
              fileName: meta.name!,
              mimeType: meta.mime,
            })
          }
          className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-700/70 dark:bg-emerald-950/60 dark:text-green-300"
        >
          <Eye className="h-3 w-3" /> View
        </button>
      )}
      <button
        type="button"
        disabled={uploading}
        onClick={() => inputRef.current?.click()}
        className="inline-flex items-center gap-1 rounded border border-[#c7d6ce] bg-white px-2 py-0.5 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-[#244c3d] dark:bg-[#142d24] dark:text-white dark:hover:bg-[#1b3a2f]"
      >
        <Upload className="h-3 w-3" /> {uploading ? 'Uploading...' : meta.name ? 'Replace' : 'Attach'}
      </button>
    </div>
  );
};

export const TenderTrackingPage: React.FC = () => {
  const { notifySuccess, notifyError } = useNotification();
  const [rows, setRows] = useState<TrackingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<TrackingRow | null>(null);
  const [uploadingMilestone, setUploadingMilestone] = useState<AttachmentMilestone | null>(null);
  const [previewTarget, setPreviewTarget] = useState<PreviewAttachmentTarget | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [flowFilter, setFlowFilter] = useState<FlowStageKey>('all');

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
      setEditing((prev) => (prev ? data.find((r) => r.id === prev.id) || null : null));
    } catch (err) {
      notifyError('Failed to load tender tracking', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const categoryCounts = useMemo(() => {
    const counts: Record<TenderItemCategory, number> = {
      'Sanitary Pads': 0,
      Diapers: 0,
      'Gloves and Surgical': 0,
      Others: 0,
    };
    for (const r of rows) {
      counts[resolveCategory(r.item_category)] += 1;
    }
    return counts;
  }, [rows]);

  const flowMetrics = useMemo(() => {
    const totalWon = rows.length;
    const loiProcess = rows.filter((r) => r.loi_status === 'Pending').length;
    const loaProcess = rows.filter((r) => r.loa_status === 'Pending').length;
    const pgProcess = rows.filter((r) => r.pg_status === 'Pending').length;
    const sampleProcess = rows.filter((r) => r.sample_submission_status === 'Pending').length;
    const productionProcess = rows.filter((r) => r.production_status !== 'Completed').length;
    const dispatchProcess = rows.filter(
      (r) => r.dispatch_status !== 'Dispatched' && r.dispatch_status !== 'Delivered'
    ).length;

    return [
      {
        key: 'all' as FlowStageKey,
        label: 'Total Won',
        count: totalWon,
        subLabel: 'Active awarded tenders',
        accent: 'border-emerald-500/70 bg-emerald-50/70 dark:border-emerald-500/60 dark:bg-emerald-950/35',
        countClass: 'text-emerald-800 dark:text-green-300',
      },
      {
        key: 'loi_process' as FlowStageKey,
        label: 'Total LOI in Process',
        count: loiProcess,
        subLabel: `${totalWon - loiProcess} received`,
        accent: 'border-amber-400/80 bg-amber-50/60 dark:border-orange-500/60 dark:bg-orange-950/25',
        countClass: 'text-amber-800 dark:text-orange-300',
      },
      {
        key: 'loa_process' as FlowStageKey,
        label: 'Total LOA in Process',
        count: loaProcess,
        subLabel: `${totalWon - loaProcess} signed`,
        accent: 'border-amber-400/80 bg-amber-50/60 dark:border-orange-500/60 dark:bg-orange-950/25',
        countClass: 'text-amber-800 dark:text-orange-300',
      },
      {
        key: 'pg_process' as FlowStageKey,
        label: 'Total PG in Process',
        count: pgProcess,
        subLabel: `${totalWon - pgProcess} submitted/released`,
        accent: 'border-amber-400/80 bg-amber-50/60 dark:border-orange-500/60 dark:bg-orange-950/25',
        countClass: 'text-amber-800 dark:text-orange-300',
      },
      {
        key: 'sample_process' as FlowStageKey,
        label: 'Total Sample Submission in Process',
        count: sampleProcess,
        subLabel: `${totalWon - sampleProcess} submitted/approved`,
        accent: 'border-sky-400/70 bg-sky-50/60 dark:border-emerald-500/50 dark:bg-[#10261e]',
        countClass: 'text-sky-800 dark:text-green-300',
      },
      {
        key: 'production_process' as FlowStageKey,
        label: 'Total Production Tender Wise in Process',
        count: productionProcess,
        subLabel: `${totalWon - productionProcess} completed`,
        accent: 'border-emerald-400/70 bg-emerald-50/50 dark:border-orange-400/60 dark:bg-orange-950/20',
        countClass: 'text-emerald-800 dark:text-orange-300',
      },
      {
        key: 'dispatch_process' as FlowStageKey,
        label: 'Total Dispatch Tender Wise in Process',
        count: dispatchProcess,
        subLabel: `${totalWon - dispatchProcess} dispatched/delivered`,
        accent: 'border-emerald-600/70 bg-emerald-50/80 dark:border-red-400/55 dark:bg-red-950/20',
        countClass: 'text-emerald-900 dark:text-red-300',
      },
    ];
  }, [rows]);

  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      if (categoryFilter !== 'ALL' && resolveCategory(r.item_category) !== categoryFilter) {
        return false;
      }
      switch (flowFilter) {
        case 'loi_process':
          return r.loi_status === 'Pending';
        case 'loa_process':
          return r.loa_status === 'Pending';
        case 'pg_process':
          return r.pg_status === 'Pending';
        case 'sample_process':
          return r.sample_submission_status === 'Pending';
        case 'production_process':
          return r.production_status !== 'Completed';
        case 'dispatch_process':
          return r.dispatch_status !== 'Dispatched' && r.dispatch_status !== 'Delivered';
        default:
          return true;
      }
    });
  }, [rows, categoryFilter, flowFilter]);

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

  const handleMilestoneUpload = async (
    row: TrackingRow,
    milestone: AttachmentMilestone,
    file: File
  ) => {
    if (!ALLOWED_ATTACHMENT_MIMES.has(file.type) && !ALLOWED_ATTACHMENT_EXT.test(file.name)) {
      notifyError('Invalid file format', 'Please attach a PDF, JPEG, or PNG file.');
      return;
    }

    setUploadingMilestone(milestone);
    try {
      const fd = new FormData();
      fd.append('file', file);
      await apiClient.post(`/tender-tracking/${row.id}/attachments/${milestone}`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      notifySuccess('Attachment Uploaded', `${milestone.toUpperCase()} document saved for ${row.tender_number}`);
      await loadData();
    } catch (err) {
      notifyError('Upload failed', err instanceof Error ? err.message : 'Unable to upload attachment');
    } finally {
      setUploadingMilestone(null);
    }
  };

  const exportTrackingVoucher = (r: TrackingRow, format: 'excel' | 'pdf') => {
    const category = resolveCategory(r.item_category);
    const headerFields = [
      { label: 'Tender Voucher #', value: r.tender_number },
      { label: 'Tender Name', value: r.tender_name },
      { label: 'Item Category', value: category },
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
      { milestone: 'Muchulka', status: r.muchulka_status, date: formatDate(r.muchulka_date), attachment: '—' },
      { milestone: 'LOI (Letter of Intent)', status: r.loi_status, date: formatDate(r.loi_date), attachment: r.loi_attachment_name || '—' },
      { milestone: 'LOA (Letter of Award)', status: r.loa_status, date: formatDate(r.loa_date), attachment: r.loa_attachment_name || '—' },
      { milestone: 'Performance Guarantee (PG)', status: r.pg_status, date: formatDate(r.pg_date), attachment: r.pg_attachment_name || '—' },
      { milestone: 'Sample Submission', status: r.sample_submission_status, date: formatDate(r.sample_submission_date), attachment: r.sample_attachment_name || '—' },
      { milestone: 'Production', status: r.production_status, date: '—', attachment: '—' },
      { milestone: 'Dispatch', status: r.dispatch_status, date: formatDate(r.dispatch_date), attachment: r.dispatch_attachment_name || '—' },
    ];
    const safeFile = `tender_tracking_${r.tender_number.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    if (format === 'excel') {
      exportVoucherToExcel(`Tender Tracking — ${r.tender_number}`, headerFields, lineItems, safeFile);
    } else {
      exportVoucherToPdf(`Tender Tracking — ${r.tender_number}`, headerFields, lineItems, safeFile);
    }
  };

  const renderInlineDocChip = (row: TrackingRow, milestone: AttachmentMilestone, shortLabel: string) => {
    const meta = getAttachmentMeta(row, milestone);
    if (!meta.name) return null;
    return (
      <button
        type="button"
        onClick={() =>
          setPreviewTarget({
            apiPath: `/tender-tracking/${row.id}/attachments/${milestone}`,
            fileName: meta.name!,
            mimeType: meta.mime,
          })
        }
        title={`View ${shortLabel}: ${meta.name}`}
        className="ml-1 inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1 py-0.5 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-green-300"
      >
        <Paperclip className="h-2.5 w-2.5" />
      </button>
    );
  };

  const columns: ColumnDef<TrackingRow>[] = [
    {
      key: 'tender',
      header: 'Tender & Authority',
      sortable: true,
      sortValue: (r) => r.tender_number,
      render: (r) => (
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{r.tender_number}</span>
            <StatusBadge status={resolveCategory(r.item_category)} />
          </div>
          <span className="block text-xs font-medium text-slate-800 dark:text-white">{r.tender_name}</span>
          <span className="block text-[11px] text-slate-500 dark:text-[#e2ebe6]">
            {r.address} · {r.contact_info}
          </span>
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
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-slate-700 dark:text-[#e2ebe6]">
          <span>
            Muchulka: <strong className="text-slate-900 dark:text-white">{r.muchulka_status}</strong>
          </span>
          <span className="inline-flex items-center">
            LOI: <strong className="ml-1 text-slate-900 dark:text-white">{r.loi_status}</strong>
            {renderInlineDocChip(r, 'loi', 'LOI')}
          </span>
          <span className="inline-flex items-center">
            LOA: <strong className="ml-1 text-slate-900 dark:text-white">{r.loa_status}</strong>
            {renderInlineDocChip(r, 'loa', 'LOA')}
          </span>
          <span className="inline-flex items-center">
            PG: <strong className="ml-1 text-slate-900 dark:text-white">{r.pg_status}</strong>
            {renderInlineDocChip(r, 'pg', 'PG')}
          </span>
          <span className="col-span-2 inline-flex items-center">
            Sample: <strong className="ml-1 text-slate-900 dark:text-white">{r.sample_submission_status}</strong>{' '}
            <span className="ml-1">({formatDate(r.sample_submission_date)})</span>
            {renderInlineDocChip(r, 'sample', 'Sample')}
          </span>
        </div>
      ),
    },
    {
      key: 'fulfillment',
      header: 'Production & Dispatch',
      render: (r) => (
        <div className="space-y-1 text-xs">
          <div>
            Prod: <StatusBadge status={r.production_status} />
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <span>Disp:</span>
            <StatusBadge status={r.dispatch_status} />
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#e2ebe6]">{formatDate(r.dispatch_date)}</span>
            {renderInlineDocChip(r, 'dispatch', 'Dispatch')}
          </div>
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

  const categoryCards: Array<{ key: string; label: string; count: number; colorClass: string }> = [
    { key: 'ALL', label: 'Total Won Tenders', count: rows.length, colorClass: 'text-emerald-800 dark:text-green-300' },
    { key: 'Sanitary Pads', label: 'Sanitary Pads Won', count: categoryCounts['Sanitary Pads'], colorClass: 'text-emerald-700 dark:text-green-300' },
    { key: 'Diapers', label: 'Diapers Won', count: categoryCounts.Diapers, colorClass: 'text-amber-700 dark:text-orange-300' },
    { key: 'Gloves and Surgical', label: 'Gloves & Surgical Won', count: categoryCounts['Gloves and Surgical'], colorClass: 'text-sky-700 dark:text-white' },
    { key: 'Others', label: 'Others Won', count: categoryCounts.Others, colorClass: 'text-slate-800 dark:text-red-300' },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Won Tender Execution Tracking"
        description="Track won tenders by category and execution stages across LOI, LOA, PG, Sample Submission, Production, and Dispatch with document attachments."
      />

      {/* Category-wise Won Tender KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {categoryCards.map((card) => {
          const active = categoryFilter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => setCategoryFilter((prev) => (prev === card.key ? 'ALL' : card.key))}
              className={`rounded-xl border p-3.5 text-left transition-all ${
                active
                  ? 'border-emerald-600 bg-emerald-50/90 ring-2 ring-emerald-500/30 dark:border-green-400 dark:bg-[#133326]'
                  : 'border-[#d8e2dc] bg-white hover:border-emerald-400 dark:border-[#1f4236] dark:bg-[#0f221b] dark:hover:border-emerald-600'
              }`}
            >
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-[#e2ebe6]">
                {card.label}
              </span>
              <span className={`mt-1 block font-mono text-2xl font-bold ${card.colorClass}`}>
                {card.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Horizontal Arrow Process Flow */}
      <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-white">
            Won Tender Execution Flow (Click a stage to filter)
          </h2>
          {(flowFilter !== 'all' || categoryFilter !== 'ALL') && (
            <button
              type="button"
              onClick={() => {
                setFlowFilter('all');
                setCategoryFilter('ALL');
              }}
              className="text-[11px] font-semibold text-emerald-700 hover:underline dark:text-green-300"
            >
              Clear filters
            </button>
          )}
        </div>

        <div className="overflow-x-auto pb-2">
          <div className="flex min-w-max items-stretch gap-2">
            {flowMetrics.map((stage, idx) => {
              const active = flowFilter === stage.key;
              return (
                <React.Fragment key={stage.key}>
                  <button
                    type="button"
                    onClick={() => setFlowFilter((prev) => (prev === stage.key ? 'all' : stage.key))}
                    className={`flex w-44 shrink-0 flex-col justify-between rounded-lg border-2 p-3 text-left transition-all ${stage.accent} ${
                      active
                        ? 'ring-2 ring-emerald-500/60 shadow-sm dark:ring-green-400/70'
                        : 'hover:brightness-95 dark:hover:brightness-110'
                    }`}
                  >
                    <span className="text-[11px] font-semibold leading-snug text-slate-800 dark:text-white">
                      {stage.label}
                    </span>
                    <div className="mt-2">
                      <span className={`block font-mono text-2xl font-bold leading-none ${stage.countClass}`}>
                        {stage.count}
                      </span>
                      <span className="mt-1 block text-[10px] font-medium text-slate-600 dark:text-[#e2ebe6]">
                        {stage.subLabel}
                      </span>
                    </div>
                  </button>
                  {idx < flowMetrics.length - 1 && (
                    <div className="flex shrink-0 items-center justify-center text-emerald-700 dark:text-green-300">
                      <ArrowRight className="h-5 w-5" />
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>
      </div>

      <DataTable
        data={filteredRows}
        columns={columns}
        rowKey={(r) => r.id}
        loading={loading}
        searchPlaceholder="Search tender #, name, category, item..."
        dateFilter={{ getDate: (r) => r.last_submission_date, label: 'Submission' }}
        exportConfig={{
          fileName: 'won_tender_tracking',
          title: 'Won Tender Execution Tracking',
          sheetName: 'Tender Tracking',
          mapRow: (r) => ({
            'Tender #': r.tender_number,
            Category: resolveCategory(r.item_category),
            Name: r.tender_name,
            Item: r.item_name,
            Qty: r.quantity,
            Unit: r.unit,
            'Rate (incl VAT)': r.rate_incl_vat,
            Amount: r.amount,
            Muchulka: r.muchulka_status,
            LOI: r.loi_status,
            'LOI File': r.loi_attachment_name || '',
            LOA: r.loa_status,
            'LOA File': r.loa_attachment_name || '',
            PG: r.pg_status,
            'PG File': r.pg_attachment_name || '',
            Sample: r.sample_submission_status,
            'Sample File': r.sample_attachment_name || '',
            Production: r.production_status,
            Dispatch: r.dispatch_status,
            'Dispatch File': r.dispatch_attachment_name || '',
          }),
        }}
      />

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing ? `Update Milestones — ${editing.tender_number}` : ''}
        subtitle={editing ? `${resolveCategory(editing.item_category)} · ${editing.tender_name}` : undefined}
        maxWidthClass="max-w-3xl"
      >
        {editing && (
          <form onSubmit={handleSave} className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                Muchulka Status & Date
              </label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={form.muchulkaStatus}
                  onChange={(e) => setForm({ ...form, muchulkaStatus: e.target.value })}
                  className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]"
                >
                  <option value="Pending">Pending</option>
                  <option value="Completed">Completed</option>
                </select>
                <input
                  type="date"
                  value={form.muchulkaDate}
                  onChange={(e) => setForm({ ...form, muchulkaDate: e.target.value })}
                  className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                Production Status
              </label>
              <select
                value={form.productionStatus}
                onChange={(e) => setForm({ ...form, productionStatus: e.target.value })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              >
                <option value="Not Started">Not Started</option>
                <option value="In Progress">In Progress</option>
                <option value="Completed">Completed</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                LOI Status & Date
              </label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={form.loiStatus}
                  onChange={(e) => setForm({ ...form, loiStatus: e.target.value })}
                  className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]"
                >
                  <option value="Pending">Pending</option>
                  <option value="Received">Received</option>
                </select>
                <input
                  type="date"
                  value={form.loiDate}
                  onChange={(e) => setForm({ ...form, loiDate: e.target.value })}
                  className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]"
                />
              </div>
              <MilestoneAttachmentControl
                row={editing}
                milestone="loi"
                label="LOI"
                uploading={uploadingMilestone === 'loi'}
                onUpload={handleMilestoneUpload}
                onPreview={setPreviewTarget}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                LOA Status & Date
              </label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={form.loaStatus}
                  onChange={(e) => setForm({ ...form, loaStatus: e.target.value })}
                  className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]"
                >
                  <option value="Pending">Pending</option>
                  <option value="Signed">Signed</option>
                </select>
                <input
                  type="date"
                  value={form.loaDate}
                  onChange={(e) => setForm({ ...form, loaDate: e.target.value })}
                  className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]"
                />
              </div>
              <MilestoneAttachmentControl
                row={editing}
                milestone="loa"
                label="LOA"
                uploading={uploadingMilestone === 'loa'}
                onUpload={handleMilestoneUpload}
                onPreview={setPreviewTarget}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                Performance Guarantee (PG)
              </label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={form.pgStatus}
                  onChange={(e) => setForm({ ...form, pgStatus: e.target.value })}
                  className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]"
                >
                  <option value="Pending">Pending</option>
                  <option value="Submitted">Submitted</option>
                  <option value="Released">Released</option>
                </select>
                <input
                  type="date"
                  value={form.pgDate}
                  onChange={(e) => setForm({ ...form, pgDate: e.target.value })}
                  className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]"
                />
              </div>
              <MilestoneAttachmentControl
                row={editing}
                milestone="pg"
                label="PG"
                uploading={uploadingMilestone === 'pg'}
                onUpload={handleMilestoneUpload}
                onPreview={setPreviewTarget}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                Sample Submission
              </label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={form.sampleSubmissionStatus}
                  onChange={(e) => setForm({ ...form, sampleSubmissionStatus: e.target.value })}
                  className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]"
                >
                  <option value="Pending">Pending</option>
                  <option value="Submitted">Submitted</option>
                  <option value="Approved">Approved</option>
                </select>
                <input
                  type="date"
                  value={form.sampleSubmissionDate}
                  onChange={(e) => setForm({ ...form, sampleSubmissionDate: e.target.value })}
                  className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]"
                />
              </div>
              <MilestoneAttachmentControl
                row={editing}
                milestone="sample"
                label="Sample"
                uploading={uploadingMilestone === 'sample'}
                onUpload={handleMilestoneUpload}
                onPreview={setPreviewTarget}
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                Dispatch Status & Date
              </label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={form.dispatchStatus}
                  onChange={(e) => setForm({ ...form, dispatchStatus: e.target.value })}
                  className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]"
                >
                  <option value="Pending">Pending</option>
                  <option value="Scheduled">Scheduled</option>
                  <option value="Dispatched">Dispatched</option>
                  <option value="Delivered">Delivered</option>
                </select>
                <input
                  type="date"
                  value={form.dispatchDate}
                  onChange={(e) => setForm({ ...form, dispatchDate: e.target.value })}
                  className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]"
                />
              </div>
              <MilestoneAttachmentControl
                row={editing}
                milestone="dispatch"
                label="Dispatch"
                uploading={uploadingMilestone === 'dispatch'}
                onUpload={handleMilestoneUpload}
                onPreview={setPreviewTarget}
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Remarks</label>
              <textarea
                rows={2}
                value={form.remarks}
                onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              />
            </div>

            <div className="sm:col-span-2 flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600"
              >
                Save Tracking
              </button>
            </div>
          </form>
        )}
      </Modal>

      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
};
