import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  Upload,
  XCircle,
} from 'lucide-react';
import { apiClient, apiPost } from '../../services/api';
import { useNotification } from '../../contexts/NotificationContext';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { formatCurrency } from '../../utils/formatters';

interface AnalyzedRow {
  sheetName: string;
  rowNumber: number;
  entityType: 'TENDER' | 'BIDDER_QUOTE';
  classification: 'NEW' | 'UPDATED' | 'UNCHANGED' | 'DUPLICATE' | 'INVALID' | 'MANUAL_REVIEW';
  referenceKey: string;
  matchedTenderNumber?: string | null;
  changes: string[];
  issues: string[];
  data: Record<string, any>;
}

interface AnalysisResult {
  jobId: string;
  jobCode: string;
  fileName: string;
  detectedFormat: 'BHI_6SHEET' | 'SIMPLE_16COL';
  recognizedSheets: string[];
  totalRows: number;
  newCount: number;
  updatedCount: number;
  unchangedCount: number;
  duplicateCount: number;
  invalidCount: number;
  manualReviewCount: number;
  quoteNewCount: number;
  quoteUpdatedCount: number;
  warnings: string[];
  tenders: AnalyzedRow[];
  quotes: AnalyzedRow[];
}

interface Props {
  open: boolean;
  onClose: () => void;
  onCommitted: () => void;
  onDownloadTemplate: (format: 'bhi6' | 'simple16') => void;
}

type FilterKey = 'ALL' | 'NEW' | 'UPDATED' | 'UNCHANGED' | 'DUPLICATE' | 'INVALID' | 'MANUAL_REVIEW';

export const ExcelImportModal: React.FC<Props> = ({
  open,
  onClose,
  onCommitted,
  onDownloadTemplate,
}) => {
  const { notifyError, notifySuccess } = useNotification();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [filter, setFilter] = useState<FilterKey>('ALL');
  const [viewType, setViewType] = useState<'TENDER' | 'QUOTE'>('TENDER');

  const reset = () => {
    setSelectedFile(null);
    setAnalysis(null);
    setFilter('ALL');
    setViewType('TENDER');
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleAnalyze = async (fileToAnalyze?: File) => {
    const file = fileToAnalyze || selectedFile;
    if (!file) {
      notifyError('No file selected', 'Please choose an .xlsx, .xls, or .csv workbook.');
      return;
    }
    setAnalyzing(true);
    setAnalysis(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiClient.post('/tenders/excel/import/analyze', fd);
      const data = res.data?.data as AnalysisResult;
      setAnalysis(data);
      setViewType(data.tenders.length > 0 ? 'TENDER' : 'QUOTE');
      notifySuccess(
        'Workbook Analyzed',
        `${data.detectedFormat === 'BHI_6SHEET' ? '6-Sheet BHI Workbook' : '16-Column Standard Sheet'} — ${data.totalRows} row(s) scanned.`
      );
    } catch (err) {
      notifyError(
        'Analysis Failed',
        err instanceof Error ? err.message : 'Unable to parse the selected Excel workbook.'
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const handleCommit = async () => {
    if (!analysis) return;
    setCommitting(true);
    try {
      const res = await apiPost<{
        jobCode: string;
        tendersInserted: number;
        tendersUpdated: number;
        quotesInserted: number;
        quotesUpdated: number;
        skipped: number;
      }>(`/tenders/excel/import/${analysis.jobId}/commit`, {});
      const d = res.data;
      notifySuccess(
        `Import Committed (${d.jobCode})`,
        `Tenders: +${d.tendersInserted} new, ${d.tendersUpdated} updated · Quotes: +${d.quotesInserted} new, ${d.quotesUpdated} updated · Skipped: ${d.skipped}`
      );
      onCommitted();
      handleClose();
    } catch (err) {
      notifyError('Commit Failed', err instanceof Error ? err.message : '');
    } finally {
      setCommitting(false);
    }
  };

  const activeRows = analysis
    ? (viewType === 'TENDER' ? analysis.tenders : analysis.quotes).filter(
        (r) => filter === 'ALL' || r.classification === filter
      )
    : [];

  const actionableCount = analysis
    ? analysis.newCount + analysis.updatedCount + analysis.quoteNewCount + analysis.quoteUpdatedCount
    : 0;

  return (
    <Modal open={open} onClose={handleClose} title="Import Excel Workbook (Direct ERP Sync)" maxWidthClass="max-w-6xl">
      <div className="space-y-4 text-xs">
        {/* Drop Zone */}
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f) {
              setSelectedFile(f);
              handleAnalyze(f);
            }
          }}
          className="rounded-xl border-2 border-dashed border-[#c7d6ce] bg-[#f8fbf9] p-5 text-center dark:border-[#1f4236] dark:bg-[#0c1d17]"
        >
          <FileSpreadsheet className="mx-auto mb-2 h-8 w-8 text-emerald-700 dark:text-green-400" />
          <p className="font-semibold text-slate-900 dark:text-white">
            {selectedFile ? selectedFile.name : 'Upload the 16-Column Sample Excel (.xlsx/.xls/.csv) OR the 6-Sheet BHI Tender Tracking Workbook'}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-[#b4c7bd]">
            The system automatically detects worksheet names, validates every field, previews changes before saving, and creates a rollback backup.
          </p>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <input
              ref={inputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0] || null;
                setSelectedFile(f);
                if (f) handleAnalyze(f);
              }}
            />
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={analyzing}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {analyzing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              {analyzing ? 'Analyzing Workbook...' : 'Select Excel File'}
            </button>
            <button
              type="button"
              onClick={() => onDownloadTemplate('simple16')}
              className="rounded-lg border border-[#d8e2dc] bg-white px-3 py-2 font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-green-300"
            >
              16-Col Sample Template
            </button>
            <button
              type="button"
              onClick={() => onDownloadTemplate('bhi6')}
              className="rounded-lg border border-[#d8e2dc] bg-white px-3 py-2 font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-green-300"
            >
              6-Sheet BHI Template
            </button>
          </div>
        </div>

        {/* Analysis Preview */}
        {analysis && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#d8e2dc] bg-white px-3.5 py-2.5 dark:border-[#1f4236] dark:bg-[#0f221b]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-bold text-slate-900 dark:text-white">{analysis.jobCode}</span>
                <StatusBadge
                  status={analysis.detectedFormat === 'BHI_6SHEET' ? '6-Sheet BHI Workbook' : '16-Col Standard Sheet'}
                />
                <span className="text-[11px] text-slate-600 dark:text-[#c7d6ce]">
                  Sheets recognized: <strong>{analysis.recognizedSheets.join(', ')}</strong>
                </span>
              </div>
              <span className="font-mono text-[11px] text-slate-600 dark:text-[#c7d6ce]">
                {analysis.totalRows} total rows scanned
              </span>
            </div>

            {analysis.warnings.length > 0 && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-orange-700/60 dark:bg-orange-950/35 dark:text-orange-200">
                <div className="mb-1 flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4" /> Validation Notices ({analysis.warnings.length})
                </div>
                <ul className="list-disc pl-5 text-[11px] space-y-0.5">
                  {analysis.warnings.slice(0, 6).map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Filterable KPI Pills */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              {[
                { key: 'ALL' as FilterKey, label: 'All Rows', count: analysis.totalRows, cls: 'text-slate-900 dark:text-white' },
                { key: 'NEW' as FilterKey, label: 'New', count: analysis.newCount + analysis.quoteNewCount, cls: 'text-emerald-700 dark:text-green-300' },
                { key: 'UPDATED' as FilterKey, label: 'Updated', count: analysis.updatedCount + analysis.quoteUpdatedCount, cls: 'text-sky-700 dark:text-white' },
                { key: 'UNCHANGED' as FilterKey, label: 'Unchanged', count: analysis.unchangedCount, cls: 'text-slate-500 dark:text-[#b4c7bd]' },
                { key: 'DUPLICATE' as FilterKey, label: 'Duplicates', count: analysis.duplicateCount, cls: 'text-amber-700 dark:text-orange-300' },
                { key: 'MANUAL_REVIEW' as FilterKey, label: 'Manual Review', count: analysis.manualReviewCount, cls: 'text-amber-700 dark:text-orange-300' },
                { key: 'INVALID' as FilterKey, label: 'Invalid', count: analysis.invalidCount, cls: 'text-red-700 dark:text-red-300' },
              ].map((k) => (
                <button
                  key={k.key}
                  type="button"
                  onClick={() => setFilter(k.key)}
                  className={`rounded-lg border p-2 text-left transition ${
                    filter === k.key
                      ? 'border-emerald-600 bg-emerald-50 dark:border-green-400 dark:bg-[#143528]'
                      : 'border-[#d8e2dc] bg-white hover:bg-slate-50 dark:border-[#1f4236] dark:bg-[#0f221b]'
                  }`}
                >
                  <span className="block text-[10px] font-semibold uppercase text-slate-500 dark:text-[#b4c7bd]">{k.label}</span>
                  <span className={`font-mono text-lg font-bold ${k.cls}`}>{k.count}</span>
                </button>
              ))}
            </div>

            {/* Switch between Tenders & Competitor Quotes if both exist */}
            {analysis.quotes.length > 0 && (
              <div className="inline-flex rounded-lg border border-[#d8e2dc] bg-white p-1 dark:border-[#1f4236] dark:bg-[#0f221b]">
                <button
                  type="button"
                  onClick={() => setViewType('TENDER')}
                  className={`rounded-md px-3 py-1 text-xs font-semibold ${
                    viewType === 'TENDER' ? 'bg-emerald-600 text-white' : 'text-slate-700 dark:text-[#e2ebe6]'
                  }`}
                >
                  Tenders ({analysis.tenders.length})
                </button>
                <button
                  type="button"
                  onClick={() => setViewType('QUOTE')}
                  className={`rounded-md px-3 py-1 text-xs font-semibold ${
                    viewType === 'QUOTE' ? 'bg-emerald-600 text-white' : 'text-slate-700 dark:text-[#e2ebe6]'
                  }`}
                >
                  Competitor Quotes ({analysis.quotes.length})
                </button>
              </div>
            )}

            {/* Preview Table */}
            <div className="max-h-80 overflow-auto rounded-lg border border-[#d8e2dc] dark:border-[#1f4236]">
              <table className="min-w-full divide-y divide-[#e6eee9] text-left text-[11px] dark:divide-[#173529]">
                <thead className="sticky top-0 bg-slate-50 font-semibold text-slate-700 dark:bg-[#142d24] dark:text-[#e2ebe6]">
                  {viewType === 'TENDER' ? (
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">IFB / Ref No.</th>
                      <th className="px-3 py-2">Title & Entity</th>
                      <th className="px-3 py-2">Category / Qty</th>
                      <th className="px-3 py-2">Deadline / Budget</th>
                      <th className="px-3 py-2">Diff / Validation Notes</th>
                    </tr>
                  ) : (
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Tender Ref</th>
                      <th className="px-3 py-2">Bidder</th>
                      <th className="px-3 py-2 text-right">Excl. VAT</th>
                      <th className="px-3 py-2 text-right">Total (incl. VAT)</th>
                      <th className="px-3 py-2">Diff / Validation Notes</th>
                    </tr>
                  )}
                </thead>
                <tbody className="divide-y divide-[#f0f5f2] bg-white dark:divide-[#142e24] dark:bg-[#0f221b]">
                  {activeRows.map((r, i) => (
                    <tr key={`${r.sheetName}-${r.rowNumber}-${i}`}>
                      <td className="px-3 py-2 font-mono text-slate-500 dark:text-[#b4c7bd]">#{r.rowNumber}</td>
                      <td className="px-3 py-2">
                        <StatusBadge status={r.classification} />
                      </td>
                      {viewType === 'TENDER' ? (
                        <>
                          <td className="px-3 py-2 font-mono font-semibold text-slate-900 dark:text-white">
                            {r.data.ifbNo || <span className="text-amber-700 dark:text-orange-300">Missing</span>}
                          </td>
                          <td className="max-w-[220px] px-3 py-2">
                            <span className="block truncate font-medium text-slate-900 dark:text-white">{r.data.projectTitle || '—'}</span>
                            <span className="block truncate text-slate-500 dark:text-[#c7d6ce]">{r.data.publicEntityName || '—'}</span>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <span className="block text-emerald-700 dark:text-green-300">{r.data.detectedCategory}</span>
                            <span className="font-mono text-slate-600 dark:text-[#c7d6ce]">
                              {r.data.quantity ? `${r.data.quantity} ${r.data.units}` : '—'}
                            </span>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap font-mono">
                            <span className="block">{r.data.deadline || '—'}</span>
                            <span className="text-slate-600 dark:text-[#c7d6ce]">
                              {r.data.estimatedBudget ? formatCurrency(r.data.estimatedBudget) : '—'}
                            </span>
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="px-3 py-2 font-mono font-semibold">{r.data.tenderRef}</td>
                          <td className="px-3 py-2 font-medium text-slate-900 dark:text-white">{r.data.bidderName}</td>
                          <td className="px-3 py-2 text-right font-mono">{formatCurrency(r.data.amountExclVat || 0)}</td>
                          <td className="px-3 py-2 text-right font-mono font-semibold">{formatCurrency(r.data.totalInclVat || 0)}</td>
                        </>
                      )}
                      <td className="max-w-[260px] px-3 py-2 text-[10px]">
                        {r.issues.length > 0 && (
                          <div className="flex items-start gap-1 text-red-700 dark:text-red-300">
                            <XCircle className="mt-0.5 h-3 w-3 shrink-0" />
                            <span>{r.issues.join(' ')}</span>
                          </div>
                        )}
                        {r.changes.length > 0 && (
                          <div className="flex items-start gap-1 text-emerald-700 dark:text-green-300">
                            <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />
                            <span>{r.changes.join(' · ')}</span>
                          </div>
                        )}
                        {r.issues.length === 0 && r.changes.length === 0 && (
                          <span className="text-slate-400">{r.classification === 'NEW' ? 'Ready to insert' : 'No changes'}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {activeRows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-3 py-8 text-center text-slate-500 dark:text-[#b4c7bd]">
                        No rows match the selected filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#d8e2dc] pt-3 dark:border-[#1f4236]">
              <p className="text-[11px] text-slate-600 dark:text-[#c7d6ce]">
                Invalid, Duplicate, and Manual Review rows are <strong>skipped automatically</strong>. Only valid NEW and UPDATED rows are committed. A rollback snapshot is stored before saving.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleClose}
                  className="rounded-lg border border-[#d8e2dc] px-4 py-2 font-medium text-slate-700 dark:border-[#1f4236] dark:text-white"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={committing || actionableCount === 0}
                  onClick={handleCommit}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {committing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Confirm & Import ({actionableCount})
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
