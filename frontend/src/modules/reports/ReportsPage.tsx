import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileSpreadsheet, FileText, Printer, RefreshCw } from 'lucide-react';
import { apiGet } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import {
  daysAgoIso,
  exportRowsToExcel,
  exportRowsToPdf,
  formatNumber,
  todayIso,
} from '../../utils/formatters';

const CORE_REPORT_TYPES = [
  { id: 'purchase-orders', label: 'Purchase Orders Report' },
  { id: 'supplier-comparisons', label: 'Supplier Comparisons Report' },
  { id: 'import-shipments', label: 'Import Shipments Report' },
  { id: 'lc-tt-payments', label: 'LC / TT Payments Report' },
  { id: 'stock-balances', label: 'Stock Balances & Valuation' },
  { id: 'inventory-ledger', label: 'Inventory Transaction Ledger' },
  { id: 'production-reports', label: 'Production Efficiency & Output' },
  { id: 'dispatch-reports', label: 'Dispatch & Delivery Report' },
  { id: 'tender-tracking', label: 'Tender Tracking Report' },
  { id: 'monthly-procurement', label: 'Monthly Procurement Analysis' },
];

const TENDER_MANAGEMENT_REPORT_TYPES = [
  { id: 'tender-gov-publications', label: 'A. Government Tender Publication Report' },
  { id: 'tender-eligibility-analysis', label: 'B. Eligibility Analysis Report' },
  { id: 'tender-bid-participation', label: 'C. Company Bid Participation Report' },
  { id: 'tender-win-loss', label: 'D. Tender Winning & Losing Report' },
  { id: 'tender-performance', label: 'E. Tender Performance Report' },
  { id: 'tender-competitor-analysis', label: 'F. Competitor Analysis Report' },
];

const ALL_REPORTS = [...CORE_REPORT_TYPES, ...TENDER_MANAGEMENT_REPORT_TYPES];
const TENDER_REPORT_IDS = new Set(TENDER_MANAGEMENT_REPORT_TYPES.map((r) => r.id));

interface TenderFilterMeta {
  fiscalYears: string[];
  productCategories: string[];
  tenderTypes?: string[];
  provinces: string[];
  districts: string[];
  municipalities: string[];
  organizations: string[];
  tenderStatuses: string[];
  eligibilityStatuses: string[];
  bidResults: string[];
}

interface TenderReportSuiteResponse {
  reportType: string;
  title: string;
  summary: Array<{ label: string; value: string | number }>;
  breakdowns: Array<{ title: string; rows: Array<Record<string, string | number>> }>;
  rows: Array<Record<string, unknown>>;
}

export const ReportsPage: React.FC = () => {
  const { master } = useAuth();
  const { notifyError, notifySuccess } = useNotification();
  const [searchParams, setSearchParams] = useSearchParams();

  const [reportType, setReportType] = useState(searchParams.get('type') || 'purchase-orders');
  const [dateFrom, setDateFrom] = useState(daysAgoIso(90));
  const [dateTo, setDateTo] = useState(todayIso());
  const [itemId, setItemId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [categoryType, setCategoryType] = useState('');
  const [warehouseId, setWarehouseId] = useState('');

  // Tender Management Reports filter state
  const [tenderMeta, setTenderMeta] = useState<TenderFilterMeta | null>(null);
  const [fiscalYear, setFiscalYear] = useState('');
  const [month, setMonth] = useState('');
  const [productCategory, setProductCategory] = useState('');
  const [tenderType, setTenderType] = useState('');
  const [province, setProvince] = useState('');
  const [district, setDistrict] = useState('');
  const [municipality, setMunicipality] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [tenderStatus, setTenderStatus] = useState('');
  const [eligibilityStatus, setEligibilityStatus] = useState('');
  const [bidResult, setBidResult] = useState('');

  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [tenderSummary, setTenderSummary] = useState<Array<{ label: string; value: string | number }>>([]);
  const [tenderBreakdowns, setTenderBreakdowns] = useState<
    Array<{ title: string; rows: Array<Record<string, string | number>> }>
  >([]);
  const [loading, setLoading] = useState(true);

  const isTenderReport = TENDER_REPORT_IDS.has(reportType);

  useEffect(() => {
    const t = searchParams.get('type');
    if (t && ALL_REPORTS.some((r) => r.id === t)) {
      setReportType(t);
    }
  }, [searchParams]);

  useEffect(() => {
    if (!isTenderReport) return;
    apiGet<TenderFilterMeta>('/reports/tender-meta')
      .then((meta) => setTenderMeta(meta))
      .catch(() => undefined);
  }, [isTenderReport]);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      if (TENDER_REPORT_IDS.has(reportType)) {
        const res = await apiGet<TenderReportSuiteResponse>(`/reports/tender-suite/${reportType}`, {
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          fiscalYear: fiscalYear || undefined,
          month: month || undefined,
          productCategory: productCategory || undefined,
          tenderType: tenderType || undefined,
          province: province || undefined,
          district: district || undefined,
          municipality: municipality || undefined,
          organizationName: organizationName || undefined,
          tenderStatus: tenderStatus || undefined,
          eligibilityStatus: eligibilityStatus || undefined,
          bidResult: bidResult || undefined,
        });
        setRows(res.rows || []);
        setTenderSummary(res.summary || []);
        setTenderBreakdowns(res.breakdowns || []);
      } else {
        const data = await apiGet<Array<Record<string, unknown>>>(`/reports/${reportType}`, {
          dateFrom,
          dateTo,
          itemId: itemId || undefined,
          supplierId: supplierId || undefined,
          categoryType: categoryType || undefined,
          warehouseId: warehouseId || undefined,
        });
        setRows(data);
        setTenderSummary([]);
        setTenderBreakdowns([]);
      }
    } catch (err) {
      notifyError('Failed to generate report', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [
    reportType,
    dateFrom,
    dateTo,
    itemId,
    supplierId,
    categoryType,
    warehouseId,
    fiscalYear,
    month,
    productCategory,
    tenderType,
    province,
    district,
    municipality,
    organizationName,
    tenderStatus,
    eligibilityStatus,
    bidResult,
    notifyError,
  ]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const currentLabel = ALL_REPORTS.find((r) => r.id === reportType)?.label || 'ERP Report';

  const keys = rows.length > 0 ? Object.keys(rows[0]).filter((k) => k !== 'id') : [];
  const columns: ColumnDef<Record<string, unknown>>[] = keys.map((k) => ({
    key: k,
    header: k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    align: typeof rows[0]?.[k] === 'number' ? 'right' : 'left',
    render: (r) => {
      const v = r[k];
      if (v === null || v === undefined) return '—';
      if (typeof v === 'number') return <span className="font-mono text-xs">{formatNumber(v, 2)}</span>;
      return <span className="text-xs">{String(v)}</span>;
    },
  }));

  const clearTenderFilters = () => {
    setFiscalYear('');
    setMonth('');
    setProductCategory('');
    setTenderType('');
    setProvince('');
    setDistrict('');
    setMunicipality('');
    setOrganizationName('');
    setTenderStatus('');
    setEligibilityStatus('');
    setBidResult('');
  };

  return (
    <div>
      <PageHeader
        title="Enterprise Reports & Exports"
        description={
          isTenderReport
            ? `Tender Management Reports — ${currentLabel} (real database records, Birat Healthcare Industries Pvt. Ltd.)`
            : 'Real-time filtered analytical reports across procurement, inventory, production, dispatch, and tenders.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#d8e2dc] bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-white dark:hover:bg-[#1b3a2f]"
            >
              <Printer className="h-4 w-4" /> Print View
            </button>
            <button
              type="button"
              onClick={() => {
                exportRowsToExcel(rows, `yantra_${reportType}_${todayIso()}`, currentLabel);
                notifySuccess('Excel Exported', `${rows.length} rows saved as .xlsx`);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
            >
              <FileSpreadsheet className="h-4 w-4" /> Export Excel
            </button>
            <button
              type="button"
              onClick={() => {
                exportRowsToPdf(currentLabel, rows, `yantra_${reportType}_${todayIso()}`);
                notifySuccess('PDF Exported', `${currentLabel} saved as .pdf`);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0d2b22] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600"
            >
              <FileText className="h-4 w-4 text-emerald-400" /> Export PDF
            </button>
          </div>
        }
      />

      {/* Filter Bar */}
      <div className="mb-5 space-y-3 rounded-xl border border-[#d8e2dc] bg-white p-4 print:hidden dark:border-[#1f4236] dark:bg-[#0f221b]">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Report Module</label>
            <select
              value={reportType}
              onChange={(e) => {
                setReportType(e.target.value);
                setSearchParams({ type: e.target.value });
              }}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs font-semibold text-slate-900 dark:border-[#1f4236] dark:text-white"
            >
              <optgroup label="Core ERP Reports">
                {CORE_REPORT_TYPES.map((r) => (
                  <option key={r.id} value={r.id}>{r.label}</option>
                ))}
              </optgroup>
              <optgroup label="Tender Management Reports">
                {TENDER_MANAGEMENT_REPORT_TYPES.map((r) => (
                  <option key={r.id} value={r.id}>{r.label}</option>
                ))}
              </optgroup>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">From Date</label>
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]" />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">To Date</label>
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]" />
          </div>

          {!isTenderReport ? (
            <>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Supplier Filter</label>
                <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
                  <option value="">All Suppliers</option>
                  {master?.suppliers.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Warehouse Filter</label>
                <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
                  <option value="">All Warehouses</option>
                  {master?.warehouses.map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
              <div className="lg:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Item Filter</label>
                <select value={itemId} onChange={(e) => setItemId(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
                  <option value="">All Items</option>
                  {master?.items.map((it) => (
                    <option key={it.id} value={it.id}>{it.item_code} — {it.item_name}</option>
                  ))}
                </select>
              </div>
              <div className="lg:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Category Filter</label>
                <select value={categoryType} onChange={(e) => setCategoryType(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
                  <option value="">All Categories</option>
                  {master?.categories.map((c) => (
                    <option key={c.id} value={c.category_type}>{c.category_type}</option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Fiscal Year</label>
                <select value={fiscalYear} onChange={(e) => setFiscalYear(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
                  <option value="">All FY</option>
                  {tenderMeta?.fiscalYears.map((fy) => (
                    <option key={fy} value={fy}>{fy}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Month</label>
                <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]" />
              </div>
            </>
          )}

          {!isTenderReport && (
            <div className="flex items-end">
              <button
                type="button"
                onClick={loadReport}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Refresh Report
              </button>
            </div>
          )}
        </div>

        {/* Dedicated Tender Management Reports Filter Row */}
        {isTenderReport && (
          <div className="grid gap-3 border-t border-[#d8e2dc] pt-3 sm:grid-cols-2 lg:grid-cols-5 dark:border-[#1f4236]">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Product / Category</label>
              <select value={productCategory} onChange={(e) => setProductCategory(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
                <option value="">All Categories</option>
                {tenderMeta?.productCategories.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Tender Type (BOQ/SOR)</label>
              <select value={tenderType} onChange={(e) => setTenderType(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
                <option value="">All Types</option>
                {(tenderMeta?.tenderTypes || ['BOQ', 'SOR']).map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Province</label>
              <select value={province} onChange={(e) => setProvince(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
                <option value="">All Provinces</option>
                {tenderMeta?.provinces.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">District</label>
              <select value={district} onChange={(e) => setDistrict(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
                <option value="">All Districts</option>
                {tenderMeta?.districts.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Municipality</label>
              <select value={municipality} onChange={(e) => setMunicipality(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
                <option value="">All Municipalities</option>
                {tenderMeta?.municipalities.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Procuring Entity</label>
              <select value={organizationName} onChange={(e) => setOrganizationName(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
                <option value="">All Entities</option>
                {tenderMeta?.organizations.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Tender Status</label>
              <select value={tenderStatus} onChange={(e) => setTenderStatus(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
                <option value="">All Statuses</option>
                {tenderMeta?.tenderStatuses.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Eligibility Status</label>
              <select value={eligibilityStatus} onChange={(e) => setEligibilityStatus(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
                <option value="">All Eligibility</option>
                {tenderMeta?.eligibilityStatuses.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Bid Result</label>
              <select value={bidResult} onChange={(e) => setBidResult(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
                <option value="">All Results</option>
                {tenderMeta?.bidResults.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div className="flex items-end">
              <button type="button" onClick={clearTenderFilters} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:text-[#e2ebe6] dark:hover:bg-[#142d24]">
                Clear Tender Filters
              </button>
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={loadReport}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Refresh Report
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Tender Report Quick Switcher inside existing Reports section */}
      {isTenderReport && (
        <div className="mb-4 flex flex-wrap gap-1.5 print:hidden">
          {TENDER_MANAGEMENT_REPORT_TYPES.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => {
                setReportType(r.id);
                setSearchParams({ type: r.id });
              }}
              className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                reportType === r.id
                  ? 'border-emerald-700 bg-emerald-700 text-white dark:border-emerald-500 dark:bg-emerald-600'
                  : 'border-[#d8e2dc] bg-white text-slate-700 hover:bg-emerald-50 dark:border-[#1f4236] dark:bg-[#0f221b] dark:text-[#e2ebe6] dark:hover:bg-[#142d24]'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      )}

      {/* Summary KPI Cards for Tender Management Reports */}
      {isTenderReport && tenderSummary.length > 0 && (
        <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {tenderSummary.map((card) => (
            <div
              key={card.label}
              className="rounded-xl border border-[#d8e2dc] bg-white p-3.5 dark:border-[#1f4236] dark:bg-[#0f221b]"
            >
              <span className="block text-[11px] font-medium text-slate-500 dark:text-[#b4c7bd]">{card.label}</span>
              <span className="mt-1 block font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-green-300">
                {typeof card.value === 'number' ? formatNumber(card.value, 2) : card.value}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Analytical Breakdown Tables for Tender Management Reports */}
      {isTenderReport && tenderBreakdowns.length > 0 && (
        <div className="mb-5 grid gap-4 md:grid-cols-2">
          {tenderBreakdowns.map((bd) => (
            <div
              key={bd.title}
              className="overflow-hidden rounded-xl border border-[#d8e2dc] bg-white dark:border-[#1f4236] dark:bg-[#0f221b]"
            >
              <div className="border-b border-[#d8e2dc] bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-white">
                {bd.title}
              </div>
              {bd.rows.length === 0 ? (
                <div className="p-3 text-xs text-slate-500 dark:text-[#b4c7bd]">No matching data.</div>
              ) : (
                <div className="max-h-56 overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50/95 text-[11px] text-slate-600 dark:bg-[#0f221b] dark:text-[#b4c7bd]">
                      <tr>
                        {Object.keys(bd.rows[0]).map((col) => (
                          <th key={col} className="px-3 py-1.5 font-semibold uppercase">
                            {col.replace(/_/g, ' ')}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#d8e2dc] dark:divide-[#1f4236]">
                      {bd.rows.map((r, idx) => (
                        <tr key={idx}>
                          {Object.keys(bd.rows[0]).map((col) => {
                            const val = r[col];
                            return (
                              <td
                                key={col}
                                className={`px-3 py-1.5 ${typeof val === 'number' ? 'font-mono tabular-nums text-emerald-800 dark:text-green-300' : 'text-slate-800 dark:text-white'}`}
                              >
                                {typeof val === 'number' ? formatNumber(val, 2) : String(val)}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <DataTable
        data={rows}
        columns={columns}
        rowKey={(r, idx = rows.indexOf(r)) => String(r.id || idx)}
        loading={loading}
        emptyTitle="No report records matched"
        emptyDescription="Adjust date range or module filters above."
      />
    </div>
  );
};
