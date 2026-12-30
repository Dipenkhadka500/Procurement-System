import React, { useCallback, useEffect, useState } from 'react';
import { FileSpreadsheet, FileText, History, RefreshCw } from 'lucide-react';
import { apiGet } from '../../services/api';
import { useNotification } from '../../contexts/NotificationContext';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { StatusBadge } from '../../components/ui/StatusBadge';
import {
  exportRowsToExcel,
  exportRowsToPdf,
  formatNumber,
  todayIso,
} from '../../utils/formatters';
import { TENDER_ITEM_CATEGORIES } from './tenderTypes';

const REPORT_LIST = [
  { key: 'complete-register', label: 'Complete Tender Register' },
  { key: 'monthly-publication', label: 'Monthly Tender Publication' },
  { key: 'procurement-entity', label: 'Procurement Entity' },
  { key: 'category-wise', label: 'Category-wise' },
  { key: 'province-district', label: 'Province / District' },
  { key: 'deadline-report', label: 'Deadline Report' },
  { key: 'amendment-report', label: 'Amendment Report' },
  { key: 'estimated-budget', label: 'Estimated Budget' },
  { key: 'data-import-report', label: 'Data Import Report' },
] as const;

interface ExportHistoryRow {
  id: string;
  export_format: string;
  fiscal_year: string | null;
  status: string;
  records_exported: number;
  quotes_exported: number;
  file_name: string | null;
  error_message: string | null;
  exported_by_name: string | null;
  created_at: string;
}

interface ImportBatchRow {
  id: string;
  job_code: string;
  file_name: string;
  detected_format: string;
  status: string;
  total_rows: number;
  new_count: number;
  updated_count: number;
  unchanged_count: number;
  duplicate_count: number;
  invalid_count: number;
  manual_review_count: number;
  imported_by_name: string | null;
  created_at: string;
  committed_at: string | null;
}

export const TenderReportsHistoryTab: React.FC = () => {
  const { notifyError, notifySuccess } = useNotification();
  const [subView, setSubView] = useState<'reports' | 'history'>('reports');
  const [reportKey, setReportKey] = useState<string>('complete-register');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [category, setCategory] = useState('');
  const [province, setProvince] = useState('');
  const [verificationStatus, setVerificationStatus] = useState('');

  const [reportTitle, setReportTitle] = useState('Complete Tender Register');
  const [reportRows, setReportRows] = useState<Array<Record<string, unknown>>>([]);
  const [loadingReport, setLoadingReport] = useState(false);

  const [exports, setExports] = useState<ExportHistoryRow[]>([]);
  const [imports, setImports] = useState<ImportBatchRow[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const loadReport = useCallback(async () => {
    setLoadingReport(true);
    try {
      const res = await apiGet<{ key: string; title: string; rows: Array<Record<string, unknown>> }>(
        `/tenders/excel/reports/${reportKey}`,
        {
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          category: category || undefined,
          province: province || undefined,
          verificationStatus: verificationStatus || undefined,
        }
      );
      setReportTitle(res.title);
      setReportRows(
        (res.rows || []).map((row, idx) => ({
          ...row,
          _rowKey: `${String(row.id || row.tender_number || row.batch_code || row.month || row.category || row.public_entity || row.province_district || idx)}-${idx}`,
        }))
      );
    } catch (err) {
      notifyError('Failed to load report', err instanceof Error ? err.message : '');
    } finally {
      setLoadingReport(false);
    }
  }, [reportKey, dateFrom, dateTo, category, province, verificationStatus, notifyError]);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await apiGet<{ exports: ExportHistoryRow[]; imports: ImportBatchRow[] }>(
        '/tenders/excel/history',
        { limit: 50 }
      );
      setExports(res.exports || []);
      setImports(res.imports || []);
    } catch (err) {
      notifyError('Failed to load exchange history', err instanceof Error ? err.message : '');
    } finally {
      setLoadingHistory(false);
    }
  }, [notifyError]);

  useEffect(() => {
    if (subView === 'reports') {
      loadReport();
    } else {
      loadHistory();
    }
  }, [subView, loadReport, loadHistory]);

  const exportableRows = reportRows.map(({ _rowKey: _ignore, ...rest }) => rest);
  const keys = reportRows.length > 0 ? Object.keys(reportRows[0]).filter((k) => k !== 'id' && k !== '_rowKey') : [];
  const columns: ColumnDef<Record<string, unknown>>[] = keys.map((k) => ({
    key: k,
    header: k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    align: typeof reportRows[0]?.[k] === 'number' ? 'right' : 'left',
    render: (r) => {
      const v = r[k];
      if (v === null || v === undefined || v === '') return '—';
      if (typeof v === 'number') return <span className="font-mono text-xs">{formatNumber(v, 2)}</span>;
      if (k === 'status' || k === 'verification_status' || k === 'urgency') {
        return <StatusBadge status={String(v)} />;
      }
      return <span className="text-xs">{String(v)}</span>;
    },
  }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-[#d8e2dc] bg-white p-1 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <button
            type="button"
            onClick={() => setSubView('reports')}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
              subView === 'reports'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-700 hover:bg-slate-100 dark:text-[#e2ebe6] dark:hover:bg-[#142d24]'
            }`}
          >
            Tender Reports (9)
          </button>
          <button
            type="button"
            onClick={() => setSubView('history')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
              subView === 'history'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-700 hover:bg-slate-100 dark:text-[#e2ebe6] dark:hover:bg-[#142d24]'
            }`}
          >
            <History className="h-3.5 w-3.5" /> Export & Import History
          </button>
        </div>

        {subView === 'reports' && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={reportRows.length === 0}
              onClick={() => {
                exportRowsToExcel(exportableRows, `yantra_${reportKey}_${todayIso()}`, reportTitle);
                notifySuccess('Excel Exported', `${exportableRows.length} rows exported.`);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Export Excel
            </button>
            <button
              type="button"
              disabled={reportRows.length === 0}
              onClick={() => {
                exportRowsToPdf(reportTitle, exportableRows, `yantra_${reportKey}_${todayIso()}`);
                notifySuccess('PDF Exported', `${reportTitle} saved as PDF.`);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0d2b22] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#143c30] disabled:opacity-50 dark:bg-emerald-700"
            >
              <FileText className="h-3.5 w-3.5 text-emerald-300" /> Export PDF
            </button>
          </div>
        )}
      </div>

      {subView === 'reports' ? (
        <div className="space-y-3">
          {/* Quick Report Switcher */}
          <div className="flex flex-wrap gap-1.5">
            {REPORT_LIST.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setReportKey(r.key)}
                className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  reportKey === r.key
                    ? 'border-emerald-700 bg-emerald-700 text-white dark:border-green-500 dark:bg-emerald-600'
                    : 'border-[#d8e2dc] bg-white text-slate-700 hover:bg-emerald-50 dark:border-[#1f4236] dark:bg-[#0f221b] dark:text-[#e2ebe6]'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          {/* Filters */}
          <div className="grid gap-2.5 rounded-xl border border-[#d8e2dc] bg-white p-3.5 sm:grid-cols-2 lg:grid-cols-6 dark:border-[#1f4236] dark:bg-[#0f221b]">
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase text-slate-500 dark:text-[#c7d6ce]">From</label>
              <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-xs dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase text-slate-500 dark:text-[#c7d6ce]">To</label>
              <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-xs dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase text-slate-500 dark:text-[#c7d6ce]">Category</label>
              <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-xs dark:border-[#1f4236]">
                <option value="">All Categories</option>
                {TENDER_ITEM_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase text-slate-500 dark:text-[#c7d6ce]">Province</label>
              <input type="text" placeholder="e.g. Bagmati" value={province} onChange={(e) => setProvince(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-xs dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase text-slate-500 dark:text-[#c7d6ce]">Verification</label>
              <select value={verificationStatus} onChange={(e) => setVerificationStatus(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-xs dark:border-[#1f4236]">
                <option value="">All Status</option>
                <option value="Verified">Verified</option>
                <option value="Unverified">Unverified</option>
                <option value="Needs Review">Needs Review</option>
              </select>
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={loadReport}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingReport ? 'animate-spin' : ''}`} /> Refresh
              </button>
            </div>
          </div>

          <DataTable
            data={reportRows}
            columns={columns}
            rowKey={(r) => String(r._rowKey || '')}
            loading={loadingReport}
            searchPlaceholder={`Search ${reportTitle}...`}
          />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-white">
                Export History (Excel Workbooks)
              </h3>
              <button
                type="button"
                onClick={loadHistory}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline dark:text-green-300"
              >
                <RefreshCw className={`h-3 w-3 ${loadingHistory ? 'animate-spin' : ''}`} /> Refresh
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#e6eee9] text-xs dark:divide-[#173529]">
                <thead className="text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">
                  <tr>
                    <th className="py-2 pr-3 text-left">Date</th>
                    <th className="py-2 pr-3 text-left">Format</th>
                    <th className="py-2 pr-3 text-left">FY</th>
                    <th className="py-2 pr-3 text-left">Status</th>
                    <th className="py-2 pr-3 text-right">Records</th>
                    <th className="py-2 pr-3 text-left">File / Message</th>
                    <th className="py-2 text-left">User</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0f5f2] dark:divide-[#142e24]">
                  {exports.map((ex) => (
                    <tr key={ex.id}>
                      <td className="whitespace-nowrap py-2 pr-3 font-mono text-[11px] text-slate-700 dark:text-[#e2ebe6]">
                        {ex.created_at.replace('T', ' ').slice(0, 19)}
                      </td>
                      <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-white">{ex.export_format}</td>
                      <td className="py-2 pr-3 text-slate-700 dark:text-[#e2ebe6]">{ex.fiscal_year || '—'}</td>
                      <td className="py-2 pr-3">
                        <StatusBadge status={ex.status} />
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-slate-900 dark:text-white">
                        {ex.records_exported}
                      </td>
                      <td className="max-w-xs truncate py-2 pr-3 text-[11px] text-slate-600 dark:text-[#c7d6ce]" title={ex.error_message || ex.file_name || ''}>
                        {ex.file_name || ex.error_message || '—'}
                      </td>
                      <td className="py-2 text-slate-700 dark:text-[#e2ebe6]">{ex.exported_by_name || '—'}</td>
                    </tr>
                  ))}
                  {exports.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-xs text-slate-500 dark:text-[#c7d6ce]">
                        No export attempts recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-white">
              Import Batch History (Upload & Analyze Runs)
            </h3>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#e6eee9] text-xs dark:divide-[#173529]">
                <thead className="text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">
                  <tr>
                    <th className="py-2 pr-3 text-left">Job Code</th>
                    <th className="py-2 pr-3 text-left">File Name</th>
                    <th className="py-2 pr-3 text-left">Status</th>
                    <th className="py-2 pr-3 text-right">Total</th>
                    <th className="py-2 pr-3 text-right">New</th>
                    <th className="py-2 pr-3 text-right">Updated</th>
                    <th className="py-2 pr-3 text-right">Unchanged</th>
                    <th className="py-2 pr-3 text-right">Dup</th>
                    <th className="py-2 pr-3 text-right">Invalid</th>
                    <th className="py-2 text-left">User / Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0f5f2] dark:divide-[#142e24]">
                  {imports.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2 pr-3 font-mono text-[11px] font-semibold text-slate-900 dark:text-white">
                        {b.job_code}
                      </td>
                      <td className="max-w-xs truncate py-2 pr-3 text-slate-700 dark:text-[#e2ebe6]">{b.file_name}</td>
                      <td className="py-2 pr-3">
                        <StatusBadge status={b.status} />
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">{b.total_rows}</td>
                      <td className="py-2 pr-3 text-right font-mono text-emerald-700 dark:text-green-300">{b.new_count}</td>
                      <td className="py-2 pr-3 text-right font-mono text-sky-700 dark:text-white">{b.updated_count}</td>
                      <td className="py-2 pr-3 text-right font-mono text-slate-500 dark:text-[#b4c7bd]">{b.unchanged_count}</td>
                      <td className="py-2 pr-3 text-right font-mono text-amber-700 dark:text-orange-300">{b.duplicate_count}</td>
                      <td className="py-2 pr-3 text-right font-mono text-red-700 dark:text-red-300">{b.invalid_count}</td>
                      <td className="whitespace-nowrap py-2 text-[11px] text-slate-600 dark:text-[#c7d6ce]">
                        {b.imported_by_name || '—'} · {(b.committed_at || b.created_at).replace('T', ' ').slice(0, 16)}
                      </td>
                    </tr>
                  ))}
                  {imports.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-6 text-center text-xs text-slate-500 dark:text-[#c7d6ce]">
                        No Excel import batches recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
