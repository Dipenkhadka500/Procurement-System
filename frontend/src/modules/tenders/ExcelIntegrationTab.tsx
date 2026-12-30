import React, { useCallback, useEffect, useState } from 'react';
import {
  Calculator,
  Download,
  FileSpreadsheet,
  History,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiClient, apiDelete, apiGet, apiPatch, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { Modal } from '../../components/ui/Modal';
import { formatCurrency } from '../../utils/formatters';
import type { TenderRow } from './tenderTypes';

interface Props {
  tenders: TenderRow[];
  onOpenImport: () => void;
  onOpenExport: () => void;
  onDownloadTemplate: (format: 'bhi6' | 'simple16') => void;
  onDataChanged: () => void;
}

type SubTab = 'dashboard' | 'quotes' | 'mapping' | 'imports' | 'exports' | 'sync' | 'templates';

export const ExcelIntegrationTab: React.FC<Props> = ({
  tenders,
  onOpenImport,
  onOpenExport,
  onDownloadTemplate,
  onDataChanged,
}) => {
  const { hasPermission } = useAuth();
  const isAdmin = hasPermission('USER_ADMIN');
  const canManage = hasPermission('TENDER_MANAGE');
  const { notifyError, notifySuccess } = useNotification();

  const [subTab, setSubTab] = useState<SubTab>('dashboard');
  const [summary, setSummary] = useState<any>(null);
  const [quotes, setQuotes] = useState<any[]>([]);
  const [mappings, setMappings] = useState<any[]>([]);
  const [importJobs, setImportJobs] = useState<any[]>([]);
  const [exportJobs, setExportJobs] = useState<any[]>([]);
  const [syncLogs, setSyncLogs] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  // Settings edit state
  const [settingsForm, setSettingsForm] = useState({
    companyHeading: 'Birat Healthcare Industries Pvt. Ltd.',
    activeFiscalYear: 'FY 2083-84',
    defaultVatRate: 13,
    defaultEvaluationMethod: 'lowest_price' as 'lowest_price' | 'average_rate',
  });

  // Add/Edit Competitor Quote Modal
  const [quoteModalOpen, setQuoteModalOpen] = useState(false);
  const [quoteTenderId, setQuoteTenderId] = useState('');
  const [quoteForm, setQuoteForm] = useState({
    bidderName: '',
    unitName: 'PCS',
    vatIncluded: false,
    supplierRate: '',
    billingAmt: '',
    groupLabel: '',
    officialResult: '',
    loiLoaStatus: '',
    pgStatus: '',
    quoteStatus: 'Submitted',
    includeInCalc: true,
  });
  const [quoteItems, setQuoteItems] = useState<Array<{ itemName: string; unitName: string; qty: number; rate: number }>>([
    { itemName: '', unitName: 'PCS', qty: 1, rate: 0 },
  ]);

  // Template upload
  const [tplFile, setTplFile] = useState<File | null>(null);
  const [tplName, setTplName] = useState('');
  const [tplKind, setTplKind] = useState<'BHI_6SHEET' | 'SIMPLE_16COL'>('BHI_6SHEET');
  const [uploadingTpl, setUploadingTpl] = useState(false);

  // Mapping edit state
  const [mappingFilter, setMappingFilter] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sum, qs, maps, imps, exps, logs, tpls] = await Promise.all([
        apiGet<any>('/tenders/excel/summary').catch(() => null),
        apiGet<any[]>('/tenders/quotes/all').catch(() => []),
        apiGet<any[]>('/tenders/excel/mappings').catch(() => []),
        apiGet<any[]>('/tenders/excel/import/jobs').catch(() => []),
        apiGet<any[]>('/tenders/excel/export/jobs').catch(() => []),
        apiGet<any[]>('/tenders/excel/sync-logs').catch(() => []),
        apiGet<any[]>('/tenders/excel/templates').catch(() => []),
      ]);
      if (sum) {
        setSummary(sum);
        setSettingsForm({
          companyHeading: sum.settings?.company_heading || 'Birat Healthcare Industries Pvt. Ltd.',
          activeFiscalYear: sum.settings?.active_fiscal_year || 'FY 2083-84',
          defaultVatRate: Number(sum.settings?.default_vat_rate ?? 13),
          defaultEvaluationMethod:
            sum.settings?.default_evaluation_method === 'average_rate' ? 'average_rate' : 'lowest_price',
        });
      }
      setQuotes(qs || []);
      setMappings(maps || []);
      setImportJobs(imps || []);
      setExportJobs(exps || []);
      setSyncLogs(logs || []);
      setTemplates(tpls || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPatch('/tenders/excel/settings', settingsForm);
      notifySuccess('Settings Saved', 'Default VAT rate, FY, and evaluation method updated.');
      loadAll();
    } catch (err) {
      notifyError('Save failed', err instanceof Error ? err.message : '');
    }
  };

  const handleSaveQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quoteTenderId) {
      notifyError('Select a tender', 'Choose a tender before saving a bidder quote.');
      return;
    }
    try {
      await apiPost(`/tenders/${quoteTenderId}/quotes`, {
        ...quoteForm,
        supplierRate: quoteForm.supplierRate.trim() ? Number(quoteForm.supplierRate) : null,
        billingAmt: quoteForm.billingAmt.trim() ? Number(quoteForm.billingAmt) : null,
        items: quoteItems.filter((i) => i.itemName.trim()),
      });
      notifySuccess('Bidder Quote Saved', 'VAT, total, and bidder rankings recalculated.');
      setQuoteModalOpen(false);
      setQuoteItems([{ itemName: '', unitName: 'PCS', qty: 1, rate: 0 }]);
      loadAll();
      onDataChanged();
    } catch (err) {
      notifyError('Save quote failed', err instanceof Error ? err.message : '');
    }
  };

  const handleDeleteQuote = async (tenderId: string, quoteId: string) => {
    try {
      await apiDelete(`/tenders/${tenderId}/quotes/${quoteId}`);
      notifySuccess('Quote Removed', 'Rankings recalculated.');
      loadAll();
    } catch (err) {
      notifyError('Delete failed', err instanceof Error ? err.message : '');
    }
  };

  const handleRecalc = async (tenderId: string, method: 'lowest_price' | 'average_rate') => {
    try {
      await apiPost(`/tenders/${tenderId}/quotes/recalculate`, { evaluationMethod: method });
      notifySuccess('Rankings Recalculated', `Method: ${method === 'average_rate' ? 'Average Rate' : 'Lowest Price'}`);
      loadAll();
    } catch (err) {
      notifyError('Recalculate failed', err instanceof Error ? err.message : '');
    }
  };

  const handleRollback = async (jobId: string, jobCode: string) => {
    try {
      const res = await apiPost<{ revertedCount: number }>(`/tenders/excel/import/${jobId}/rollback`, {});
      notifySuccess('Import Rolled Back', `${jobCode} reverted (${res.data.revertedCount} record(s) restored).`);
      loadAll();
      onDataChanged();
    } catch (err) {
      notifyError('Rollback Failed', err instanceof Error ? err.message : '');
    }
  };

  const handleUploadTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplFile) return;
    setUploadingTpl(true);
    try {
      const fd = new FormData();
      fd.append('file', tplFile);
      fd.append('templateName', tplName || tplFile.name);
      fd.append('templateKind', tplKind);
      await apiClient.post('/tenders/excel/templates', fd);
      notifySuccess('Template Saved', `${tplFile.name} stored and activated.`);
      setTplFile(null);
      setTplName('');
      loadAll();
    } catch (err) {
      notifyError('Template upload failed', err instanceof Error ? err.message : '');
    } finally {
      setUploadingTpl(false);
    }
  };

  const handleActivateTemplate = async (id: string) => {
    try {
      await apiPatch(`/tenders/excel/templates/${id}/activate`, {});
      notifySuccess('Template Activated', 'Active version updated.');
      loadAll();
    } catch (err) {
      notifyError('Activation failed', err instanceof Error ? err.message : '');
    }
  };

  const handleUpdateMapping = async (id: string, erpField: string) => {
    try {
      await apiPatch('/tenders/excel/mappings', { id, erpField });
      notifySuccess('Mapping Updated', `Mapped to "${erpField}".`);
      loadAll();
    } catch (err) {
      notifyError('Mapping update failed', err instanceof Error ? err.message : '');
    }
  };

  const mappingSheets = Array.from(new Set(mappings.map((m) => m.sheet_name)));
  const visibleMappings = mappings.filter((m) => !mappingFilter || m.sheet_name === mappingFilter);

  return (
    <div className="space-y-4 text-xs">
      {/* Top KPI Summary Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-7">
        {[
          {
            label: 'Last Import',
            value: summary?.lastSuccessfulImport?.committed_at
              ? String(summary.lastSuccessfulImport.committed_at).slice(0, 10)
              : 'Never',
            cls: 'text-slate-900 dark:text-white text-sm',
          },
          {
            label: 'Last Export',
            value: summary?.lastSuccessfulExport?.created_at
              ? String(summary.lastSuccessfulExport.created_at).slice(0, 10)
              : 'Never',
            cls: 'text-slate-900 dark:text-white text-sm',
          },
          {
            label: 'Total Imported',
            value: String(summary?.totalRecordsImported ?? 0),
            cls: 'text-emerald-700 dark:text-green-300 text-xl',
          },
          {
            label: 'Total Updated',
            value: String(summary?.totalRecordsUpdated ?? 0),
            cls: 'text-sky-700 dark:text-white text-xl',
          },
          {
            label: 'Total Exported',
            value: String(summary?.totalRecordsExported ?? 0),
            cls: 'text-emerald-700 dark:text-green-300 text-xl',
          },
          {
            label: 'Failed Imports',
            value: String(summary?.failedImportCount ?? 0),
            cls: 'text-red-700 dark:text-red-300 text-xl',
          },
          {
            label: 'Pending Review',
            value: String(summary?.pendingReviewCount ?? 0),
            cls: 'text-amber-700 dark:text-orange-300 text-xl',
          },
        ].map((k) => (
          <div
            key={k.label}
            className="rounded-xl border border-[#d8e2dc] bg-white p-3 dark:border-[#1f4236] dark:bg-[#0f221b]"
          >
            <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-[#b4c7bd]">
              {k.label}
            </span>
            <span className={`mt-1 block font-mono font-bold tabular-nums ${k.cls}`}>{k.value}</span>
          </div>
        ))}
      </div>

      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1 rounded-lg border border-[#d8e2dc] bg-white p-1 dark:border-[#1f4236] dark:bg-[#0f221b]">
          {[
            { id: 'dashboard' as SubTab, label: 'Overview & Settings' },
            { id: 'quotes' as SubTab, label: `Competitor Bids (${quotes.length})` },
            { id: 'mapping' as SubTab, label: 'Column Mapping' },
            { id: 'imports' as SubTab, label: `Import History (${importJobs.length})` },
            { id: 'exports' as SubTab, label: `Export History (${exportJobs.length})` },
            { id: 'sync' as SubTab, label: `Sync History (${syncLogs.length})` },
            { id: 'templates' as SubTab, label: 'Templates' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`rounded-md px-3 py-1.5 font-semibold transition ${
                subTab === t.id
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-700 hover:bg-slate-100 dark:text-[#e2ebe6] dark:hover:bg-[#142d24]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            loadAll();
            onDataChanged();
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#d8e2dc] bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-green-300"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh Excel Data
        </button>
      </div>

      {/* OVERVIEW & SETTINGS */}
      {subTab === 'dashboard' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3 rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <FileSpreadsheet className="h-4 w-4 text-emerald-600 dark:text-green-400" />
              Direct Excel Actions
            </h3>
            <p className="text-slate-600 dark:text-[#c7d6ce]">
              Yantra ERP is the single source of truth. Export the latest <strong>BHI 6-Sheet Workbook</strong> or the <strong>16-Column Standard Sheet</strong>, edit externally, and re-import with full validation and preview. Downloaded files are point-in-time snapshots.
            </p>
            {canManage && (
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={onOpenImport}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 font-semibold text-white hover:bg-emerald-700"
                >
                  <Upload className="h-4 w-4" /> Import Excel
                </button>
                <button
                  type="button"
                  onClick={onOpenExport}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0d2b22] px-3.5 py-2 font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700"
                >
                  <Download className="h-4 w-4" /> Export Excel
                </button>
                <button
                  type="button"
                  onClick={() => onDownloadTemplate('simple16')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#d8e2dc] px-3 py-2 font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:text-green-300"
                >
                  Blank 16-Col Template
                </button>
                <button
                  type="button"
                  onClick={() => onDownloadTemplate('bhi6')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#d8e2dc] px-3 py-2 font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:text-green-300"
                >
                  Blank 6-Sheet Template
                </button>
              </div>
            )}
            <div className="rounded-lg border border-[#e6eee9] bg-[#f8fbf9] p-3 text-[11px] dark:border-[#1c3d31] dark:bg-[#0c1d17]">
              <p className="font-semibold text-slate-800 dark:text-white">Preserved 6 Worksheets in BHI Tender Tracking Workbook:</p>
              <p className="mt-1 text-slate-600 dark:text-[#c7d6ce]">
                1. <strong>Open Tender Status</strong> · 2. <strong>Sanitary Pads Summary</strong> · 3. <strong>Tracking Working</strong> · 4. <strong>Bid Rates</strong> · 5. <strong>Sheet1 (2)</strong> · 6. <strong>Sheet1</strong>
              </p>
            </div>
          </div>

          <form
            onSubmit={handleSaveSettings}
            className="space-y-3 rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]"
          >
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <Calculator className="h-4 w-4 text-emerald-600 dark:text-green-400" />
              Calculation & Workbook Settings
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Company Heading</label>
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={settingsForm.companyHeading}
                  onChange={(e) => setSettingsForm({ ...settingsForm, companyHeading: e.target.value })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Active Fiscal Year</label>
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={settingsForm.activeFiscalYear}
                  onChange={(e) => setSettingsForm({ ...settingsForm, activeFiscalYear: e.target.value })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Default VAT Rate (%)</label>
                <input
                  type="number"
                  min="0"
                  max="50"
                  step="0.5"
                  disabled={!isAdmin}
                  value={settingsForm.defaultVatRate}
                  onChange={(e) => setSettingsForm({ ...settingsForm, defaultVatRate: Number(e.target.value) })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 font-mono dark:border-[#1f4236]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Default Evaluation Method</label>
                <select
                  disabled={!isAdmin}
                  value={settingsForm.defaultEvaluationMethod}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      defaultEvaluationMethod: e.target.value as 'lowest_price' | 'average_rate',
                    })
                  }
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]"
                >
                  <option value="lowest_price">Lowest Price (Total incl. VAT)</option>
                  <option value="average_rate">Average Rate (Closest to average valid rate)</option>
                </select>
              </div>
            </div>
            {isAdmin && (
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0d2b22] px-4 py-2 font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700"
                >
                  <Save className="h-3.5 w-3.5" /> Save Settings
                </button>
              </div>
            )}
          </form>
        </div>
      )}

      {/* COMPETITOR BIDS (TRACKING WORKING) */}
      {subTab === 'quotes' && (
        <div className="space-y-3 rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Competitor Bidding Analysis (Tracking Working)</h3>
              <p className="text-[11px] text-slate-500 dark:text-[#b4c7bd]">
                Supports unlimited items per tender (beyond 4 columns in Excel). Official results are stored separately from calculated rankings.
              </p>
            </div>
            {canManage && (
              <button
                type="button"
                onClick={() => {
                  setQuoteTenderId(tenders[0]?.id || '');
                  setQuoteModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 font-semibold text-white hover:bg-emerald-700"
              >
                <Plus className="h-3.5 w-3.5" /> Add Bidder Quote
              </button>
            )}
          </div>

          <div className="overflow-x-auto rounded-lg border border-[#d8e2dc] dark:border-[#1f4236]">
            <table className="min-w-full divide-y divide-[#e6eee9] text-left dark:divide-[#173529]">
              <thead className="bg-slate-50 text-[11px] font-semibold text-slate-700 dark:bg-[#142d24] dark:text-[#e2ebe6]">
                <tr>
                  <th className="px-3 py-2">Tender</th>
                  <th className="px-3 py-2">Bidder</th>
                  <th className="px-3 py-2">Items</th>
                  <th className="px-3 py-2 text-right">Amount (Excl. VAT)</th>
                  <th className="px-3 py-2 text-right">VAT</th>
                  <th className="px-3 py-2 text-right">Total (Incl. VAT)</th>
                  <th className="px-3 py-2 text-center">Calc Rank</th>
                  <th className="px-3 py-2">Official Result</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f5f2] dark:divide-[#142e24]">
                {quotes.map((q) => (
                  <tr key={q.id}>
                    <td className="px-3 py-2">
                      <span className="block font-mono font-semibold text-slate-900 dark:text-white">{q.ifb_number || q.tender_number}</span>
                      <span className="block max-w-[180px] truncate text-[10px] text-slate-500 dark:text-[#b4c7bd]">{q.tender_name}</span>
                    </td>
                    <td className="px-3 py-2 font-medium text-slate-900 dark:text-white">{q.bidder_name}</td>
                    <td className="px-3 py-2 font-mono text-[11px]">{q.items?.length || 1} item(s)</td>
                    <td className="px-3 py-2 text-right font-mono">{formatCurrency(q.amount_excl_vat || 0)}</td>
                    <td className="px-3 py-2 text-right font-mono text-slate-600 dark:text-[#c7d6ce]">{formatCurrency(q.vat_amount || 0)}</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold text-emerald-700 dark:text-green-300">
                      {formatCurrency(q.total_incl_vat || 0)}
                    </td>
                    <td className="px-3 py-2 text-center font-mono font-bold">
                      {q.calculated_rank ? `L${q.calculated_rank}` : '—'}
                    </td>
                    <td className="px-3 py-2">{q.official_result || '—'}</td>
                    <td className="px-3 py-2"><StatusBadge status={q.quote_status || 'Pending'} /></td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {canManage && (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            title="Recalculate Lowest Price"
                            onClick={() => handleRecalc(q.tender_id, 'lowest_price')}
                            className="rounded border border-[#d8e2dc] px-1.5 py-0.5 text-[10px] font-semibold hover:bg-slate-50 dark:border-[#1f4236]"
                          >
                            Lowest
                          </button>
                          <button
                            type="button"
                            title="Recalculate Average Rate"
                            onClick={() => handleRecalc(q.tender_id, 'average_rate')}
                            className="rounded border border-[#d8e2dc] px-1.5 py-0.5 text-[10px] font-semibold hover:bg-slate-50 dark:border-[#1f4236]"
                          >
                            Avg
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteQuote(q.tender_id, q.id)}
                            className="rounded p-1 text-red-600 hover:bg-red-50 dark:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
                {quotes.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-slate-500 dark:text-[#b4c7bd]">
                      No competitor quotes recorded yet. Add one manually or import a 6-sheet BHI workbook containing Tracking Working.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* COLUMN MAPPING */}
      {subTab === 'mapping' && (
        <div className="space-y-3 rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Persistent Excel ↔ ERP Column Mapping</h3>
            <select
              value={mappingFilter}
              onChange={(e) => setMappingFilter(e.target.value)}
              className="rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-xs dark:border-[#1f4236]"
            >
              <option value="">All Worksheets</option>
              {mappingSheets.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div className="max-h-96 overflow-auto rounded-lg border border-[#d8e2dc] dark:border-[#1f4236]">
            <table className="min-w-full divide-y divide-[#e6eee9] text-left dark:divide-[#173529]">
              <thead className="sticky top-0 bg-slate-50 text-[11px] font-semibold text-slate-700 dark:bg-[#142d24] dark:text-[#e2ebe6]">
                <tr>
                  <th className="px-3 py-2">Worksheet</th>
                  <th className="px-3 py-2">Excel Column</th>
                  <th className="px-3 py-2">ERP Field</th>
                  <th className="px-3 py-2">Required</th>
                  <th className="px-3 py-2">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f5f2] dark:divide-[#142e24]">
                {visibleMappings.map((m) => (
                  <tr key={m.id}>
                    <td className="px-3 py-2 font-medium text-slate-800 dark:text-[#e2ebe6]">{m.sheet_name}</td>
                    <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white">{m.excel_column}</td>
                    <td className="px-3 py-2">
                      {isAdmin ? (
                        <input
                          type="text"
                          defaultValue={m.erp_field}
                          onBlur={(e) => {
                            if (e.target.value.trim() && e.target.value.trim() !== m.erp_field) {
                              handleUpdateMapping(m.id, e.target.value.trim());
                            }
                          }}
                          className="rounded border border-[#d8e2dc] px-2 py-0.5 font-mono text-[11px] dark:border-[#1f4236]"
                        />
                      ) : (
                        <span className="font-mono text-emerald-700 dark:text-green-300">{m.erp_field}</span>
                      )}
                    </td>
                    <td className="px-3 py-2">{m.is_required ? 'Yes' : 'Optional'}</td>
                    <td className="px-3 py-2 text-[11px] text-slate-500 dark:text-[#b4c7bd]">{m.notes || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* IMPORT HISTORY */}
      {subTab === 'imports' && (
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <History className="h-4 w-4 text-emerald-600 dark:text-green-400" /> Import Jobs & Rollback
          </h3>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#e6eee9] text-left dark:divide-[#173529]">
              <thead className="text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">
                <tr>
                  <th className="py-2 pr-3">Job Code</th>
                  <th className="py-2 pr-3">File / Format</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3 text-right">New / Upd / Unchg / Dup / Inv</th>
                  <th className="py-2 pr-3">Quotes (+/~)</th>
                  <th className="py-2 pr-3">By / Date</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f5f2] dark:divide-[#142e24]">
                {importJobs.map((j) => (
                  <tr key={j.id}>
                    <td className="py-2 pr-3 font-mono font-semibold text-slate-900 dark:text-white">{j.job_code}</td>
                    <td className="py-2 pr-3">
                      <span className="block max-w-[200px] truncate">{j.file_name}</span>
                      <span className="text-[10px] text-slate-500 dark:text-[#b4c7bd]">{j.detected_format}</span>
                    </td>
                    <td className="py-2 pr-3"><StatusBadge status={j.status} /></td>
                    <td className="py-2 pr-3 text-right font-mono">
                      <span className="text-emerald-700 dark:text-green-300">{j.new_count}</span> / {j.updated_count} / {j.unchanged_count} / {j.duplicate_count} / <span className="text-red-600 dark:text-red-300">{j.invalid_count}</span>
                    </td>
                    <td className="py-2 pr-3 font-mono">+{j.quote_new_count} / ~{j.quote_updated_count}</td>
                    <td className="py-2 pr-3 whitespace-nowrap text-[11px] text-slate-600 dark:text-[#c7d6ce]">
                      {j.imported_by_name || '—'} · {(j.committed_at || j.created_at).slice(0, 16).replace('T', ' ')}
                    </td>
                    <td className="py-2 text-right">
                      {isAdmin && j.status === 'COMMITTED' && Boolean(j.can_rollback) && (
                        <button
                          type="button"
                          onClick={() => handleRollback(j.id, j.job_code)}
                          className="inline-flex items-center gap-1 rounded border border-red-300 bg-red-50 px-2 py-1 text-[10px] font-semibold text-red-700 hover:bg-red-100 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300"
                        >
                          <RotateCcw className="h-3 w-3" /> Rollback
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {importJobs.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-slate-500 dark:text-[#b4c7bd]">No Excel import jobs yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* EXPORT HISTORY */}
      {subTab === 'exports' && (
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-white">Export History</h3>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#e6eee9] text-left dark:divide-[#173529]">
              <thead className="text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">
                <tr>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Format</th>
                  <th className="py-2 pr-3">FY</th>
                  <th className="py-2 pr-3">File Name</th>
                  <th className="py-2 pr-3 text-right">Tenders / Quotes</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">User</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f5f2] dark:divide-[#142e24]">
                {exportJobs.map((ex) => (
                  <tr key={ex.id}>
                    <td className="py-2 pr-3 font-mono text-[11px] whitespace-nowrap">{String(ex.created_at).slice(0, 16).replace('T', ' ')}</td>
                    <td className="py-2 pr-3 font-semibold">{ex.export_format}</td>
                    <td className="py-2 pr-3">{ex.fiscal_year || '—'}</td>
                    <td className="py-2 pr-3 max-w-xs truncate">{ex.file_name}</td>
                    <td className="py-2 pr-3 text-right font-mono">{ex.records_exported} / {ex.quotes_exported || 0}</td>
                    <td className="py-2 pr-3"><StatusBadge status={ex.status} /></td>
                    <td className="py-2">{ex.exported_by_name || '—'}</td>
                  </tr>
                ))}
                {exportJobs.length === 0 && (
                  <tr><td colSpan={7} className="py-6 text-center text-slate-500 dark:text-[#b4c7bd]">No Excel exports yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SYNC LOGS */}
      {subTab === 'sync' && (
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-white">Synchronization History</h3>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#e6eee9] text-left dark:divide-[#173529]">
              <thead className="text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">
                <tr>
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Direction</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3 text-right">Records</th>
                  <th className="py-2 pr-3">By</th>
                  <th className="py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f5f2] dark:divide-[#142e24]">
                {syncLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2 pr-3 font-mono text-[11px] whitespace-nowrap">{String(l.created_at).slice(0, 16).replace('T', ' ')}</td>
                    <td className="py-2 pr-3 font-mono text-[10px] font-semibold">{l.direction}</td>
                    <td className="py-2 pr-3">{l.action_label}</td>
                    <td className="py-2 pr-3"><StatusBadge status={l.status} /></td>
                    <td className="py-2 pr-3 text-right font-mono">{l.records_affected}</td>
                    <td className="py-2 pr-3">{l.performed_by_name || '—'}</td>
                    <td className="py-2 text-[11px] text-slate-500 dark:text-[#b4c7bd]">{l.details || '—'}</td>
                  </tr>
                ))}
                {syncLogs.length === 0 && (
                  <tr><td colSpan={7} className="py-6 text-center text-slate-500 dark:text-[#b4c7bd]">No sync logs recorded yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TEMPLATES */}
      {subTab === 'templates' && (
        <div className="space-y-4">
          {isAdmin && (
            <form
              onSubmit={handleUploadTemplate}
              className="grid gap-3 rounded-xl border border-[#d8e2dc] bg-white p-4 sm:grid-cols-4 dark:border-[#1f4236] dark:bg-[#0f221b]"
            >
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Template Name</label>
                <input
                  type="text"
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  placeholder="BHI Tender Tracking FY 2083-84"
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-1.5 dark:border-[#1f4236]"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Template Type</label>
                <select
                  value={tplKind}
                  onChange={(e) => setTplKind(e.target.value as 'BHI_6SHEET' | 'SIMPLE_16COL')}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-1.5 dark:border-[#1f4236]"
                >
                  <option value="BHI_6SHEET">6-Sheet BHI Workbook</option>
                  <option value="SIMPLE_16COL">16-Column Standard Sheet</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Excel File (.xlsx / .xls)</label>
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  onChange={(e) => setTplFile(e.target.files?.[0] || null)}
                  className="w-full text-[11px]"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={!tplFile || uploadingTpl}
                  className="w-full rounded-lg bg-emerald-600 px-3 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {uploadingTpl ? 'Uploading...' : 'Upload New Version'}
                </button>
              </div>
            </form>
          )}

          <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
            <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <Layers className="h-4 w-4 text-emerald-600 dark:text-green-400" /> Stored Template Versions
            </h3>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#e6eee9] text-left dark:divide-[#173529]">
                <thead className="text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">
                  <tr>
                    <th className="py-2 pr-3">Version</th>
                    <th className="py-2 pr-3">Name</th>
                    <th className="py-2 pr-3">Kind</th>
                    <th className="py-2 pr-3">Sheets</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0f5f2] dark:divide-[#142e24]">
                  {templates.map((t) => (
                    <tr key={t.id}>
                      <td className="py-2 pr-3 font-mono font-bold">v{t.version_number}</td>
                      <td className="py-2 pr-3">{t.template_name}</td>
                      <td className="py-2 pr-3 font-mono text-[11px]">{t.template_kind}</td>
                      <td className="py-2 pr-3 text-[11px] text-slate-600 dark:text-[#c7d6ce]">{(t.sheets || []).join(', ')}</td>
                      <td className="py-2 pr-3">
                        <StatusBadge status={t.is_active ? 'Active' : 'Archived'} />
                      </td>
                      <td className="py-2 text-right">
                        {isAdmin && !t.is_active && (
                          <button
                            type="button"
                            onClick={() => handleActivateTemplate(t.id)}
                            className="rounded border border-emerald-300 px-2 py-1 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-50 dark:border-green-700 dark:text-green-300"
                          >
                            Activate
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {templates.length === 0 && (
                    <tr><td colSpan={6} className="py-6 text-center text-slate-500 dark:text-[#b4c7bd]">Using built-in Yantra ERP ExcelJS master templates (6-sheet BHI & 16-column sample).</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Add Competitor Quote Modal */}
      <Modal open={quoteModalOpen} onClose={() => setQuoteModalOpen(false)} title="Add / Update Competitor Bidder Quote" maxWidthClass="max-w-3xl">
        <form onSubmit={handleSaveQuote} className="space-y-3 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-semibold">Tender</label>
              <select
                required
                value={quoteTenderId}
                onChange={(e) => setQuoteTenderId(e.target.value)}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]"
              >
                <option value="">Select tender...</option>
                {tenders.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.ifb_number || t.tender_number} — {t.tender_name.slice(0, 48)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold">Bidder Name</label>
              <input
                type="text"
                required
                value={quoteForm.bidderName}
                onChange={(e) => setQuoteForm({ ...quoteForm, bidderName: e.target.value })}
                placeholder="e.g. Birat Healthcare Industries Pvt. Ltd."
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Official Result (kept separate from Rank)</label>
              <input
                type="text"
                value={quoteForm.officialResult}
                onChange={(e) => setQuoteForm({ ...quoteForm, officialResult: e.target.value })}
                placeholder="Pending / Won / Lost"
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Status / LOI-LOA / PG</label>
              <div className="grid grid-cols-3 gap-1.5">
                <input
                  type="text"
                  value={quoteForm.quoteStatus}
                  onChange={(e) => setQuoteForm({ ...quoteForm, quoteStatus: e.target.value })}
                  placeholder="Status"
                  className="rounded border border-[#d8e2dc] px-2 py-1.5 dark:border-[#1f4236]"
                />
                <input
                  type="text"
                  value={quoteForm.loiLoaStatus}
                  onChange={(e) => setQuoteForm({ ...quoteForm, loiLoaStatus: e.target.value })}
                  placeholder="LOI/LOA"
                  className="rounded border border-[#d8e2dc] px-2 py-1.5 dark:border-[#1f4236]"
                />
                <input
                  type="text"
                  value={quoteForm.pgStatus}
                  onChange={(e) => setQuoteForm({ ...quoteForm, pgStatus: e.target.value })}
                  placeholder="PG"
                  className="rounded border border-[#d8e2dc] px-2 py-1.5 dark:border-[#1f4236]"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={quoteForm.vatIncluded}
                onChange={(e) => setQuoteForm({ ...quoteForm, vatIncluded: e.target.checked })}
              />
              Entered rates already include VAT
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={quoteForm.includeInCalc}
                onChange={(e) => setQuoteForm({ ...quoteForm, includeInCalc: e.target.checked })}
              />
              Include in average & ranking calculations
            </label>
          </div>

          <div className="rounded-lg border border-[#d8e2dc] p-3 dark:border-[#1f4236]">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold">Quoted Items (unlimited lines)</span>
              <button
                type="button"
                onClick={() => setQuoteItems([...quoteItems, { itemName: '', unitName: 'PCS', qty: 1, rate: 0 }])}
                className="font-semibold text-emerald-700 dark:text-green-300"
              >
                + Add Line Item
              </button>
            </div>
            <div className="space-y-2">
              {quoteItems.map((it, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2">
                  <input
                    type="text"
                    required
                    placeholder="Item Name"
                    value={it.itemName}
                    onChange={(e) => {
                      const c = [...quoteItems];
                      c[idx].itemName = e.target.value;
                      setQuoteItems(c);
                    }}
                    className="col-span-5 rounded border border-[#d8e2dc] px-2 py-1.5 dark:border-[#1f4236]"
                  />
                  <input
                    type="text"
                    placeholder="Unit"
                    value={it.unitName}
                    onChange={(e) => {
                      const c = [...quoteItems];
                      c[idx].unitName = e.target.value;
                      setQuoteItems(c);
                    }}
                    className="col-span-2 rounded border border-[#d8e2dc] px-2 py-1.5 dark:border-[#1f4236]"
                  />
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="Qty"
                    value={it.qty}
                    onChange={(e) => {
                      const c = [...quoteItems];
                      c[idx].qty = Number(e.target.value);
                      setQuoteItems(c);
                    }}
                    className="col-span-2 rounded border border-[#d8e2dc] px-2 py-1.5 font-mono dark:border-[#1f4236]"
                  />
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="Rate"
                    value={it.rate}
                    onChange={(e) => {
                      const c = [...quoteItems];
                      c[idx].rate = Number(e.target.value);
                      setQuoteItems(c);
                    }}
                    className="col-span-2 rounded border border-[#d8e2dc] px-2 py-1.5 font-mono dark:border-[#1f4236]"
                  />
                  <button
                    type="button"
                    disabled={quoteItems.length === 1}
                    onClick={() => setQuoteItems(quoteItems.filter((_, i) => i !== idx))}
                    className="col-span-1 text-red-600 disabled:opacity-30"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setQuoteModalOpen(false)} className="rounded-lg border border-[#d8e2dc] px-4 py-2 dark:border-[#1f4236]">Cancel</button>
            <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-700">Save Quote</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
