import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileSpreadsheet, FileText, RefreshCw } from 'lucide-react';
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

const REPORT_TYPES = [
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
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const t = searchParams.get('type');
    if (t && REPORT_TYPES.some((r) => r.id === t)) {
      setReportType(t);
    }
  }, [searchParams]);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiGet<Array<Record<string, unknown>>>(`/reports/${reportType}`, {
        dateFrom,
        dateTo,
        itemId: itemId || undefined,
        supplierId: supplierId || undefined,
        categoryType: categoryType || undefined,
        warehouseId: warehouseId || undefined,
      });
      setRows(data);
    } catch (err) {
      notifyError('Failed to generate report', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [reportType, dateFrom, dateTo, itemId, supplierId, categoryType, warehouseId, notifyError]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const currentLabel = REPORT_TYPES.find((r) => r.id === reportType)?.label || 'ERP Report';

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

  return (
    <div>
      <PageHeader
        title="Enterprise Reports & Exports"
        description="Real-time filtered analytical reports across procurement, inventory, production, dispatch, and tenders."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                exportRowsToExcel(rows, `dipen_${reportType}_${todayIso()}`, currentLabel);
                notifySuccess('Excel Exported', `${rows.length} rows saved as .xlsx`);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
            >
              <FileSpreadsheet className="h-4 w-4" /> Export Excel
            </button>
            <button
              type="button"
              onClick={() => {
                exportRowsToPdf(currentLabel, rows, `dipen_${reportType}_${todayIso()}`);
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
      <div className="mb-5 grid gap-3 rounded-xl border border-[#d8e2dc] bg-white p-4 sm:grid-cols-2 lg:grid-cols-6 dark:border-[#1f4236] dark:bg-[#0f221b]">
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
            {REPORT_TYPES.map((r) => (
              <option key={r.id} value={r.id}>{r.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Date From</label>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]" />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">Date To</label>
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]" />
        </div>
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
