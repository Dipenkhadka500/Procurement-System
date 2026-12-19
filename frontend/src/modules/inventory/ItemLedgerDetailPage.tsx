import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  FileSpreadsheet,
  FileText,
  SlidersHorizontal,
  Layers,
  X,
} from 'lucide-react';
import { apiGet, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { Modal } from '../../components/ui/Modal';
import {
  exportRowsToExcel,
  exportRowsToPdf,
  exportVoucherToExcel,
  exportVoucherToPdf,
  formatCurrency,
  formatDate,
  formatNumber,
  todayIso,
} from '../../utils/formatters';

interface ItemLedgerResponse {
  item: {
    id: string;
    item_code: string;
    item_name: string;
    hsn_code?: string;
    category_type: string;
    unit_symbol: string;
    unit_name: string;
    uom_rule: string;
  };
  summary: {
    openingQty: number;
    openingValue: number;
    totalInQty: number;
    totalOutQty: number;
    closingQty: number;
    closingUomDisplay: string;
    latestGrnRate: number;
    fifoLayers: Array<{
      layer_date: string;
      source_type: string;
      batch_number?: string;
      original_qty: number;
      remaining_qty: number;
      unit_cost_npr: number;
    }>;
  };
  transactions: Array<{
    id: string;
    txn_number: string;
    txn_date: string;
    txn_type: string;
    cost_basis?: string;
    overhead_details?: string;
    warehouse_name: string;
    reference_number: string;
    batch_number?: string;
    in_qty: number;
    out_qty: number;
    in_uom_display: string;
    out_uom_display: string;
    unit_rate: number;
    total_value_npr: number;
    running_balance: number;
    uom_balance_display: string;
    remarks?: string;
  }>;
}

const COST_BASIS_LABELS: Record<string, string> = {
  OPENING: 'Opening Rate',
  GRN_LANDED: 'GRN Landed Rate',
  FIFO: 'FIFO (Open + GRN)',
  ISSUE_PLUS_OVERHEAD: 'Issue + Direct Overhead',
  BILLING_RATE: 'Billing Rate',
  ADJUSTMENT: 'Adjustment Rate',
};

const TXN_LABELS: Record<string, string> = {
  OPENING: 'Opening Balance',
  GRN_RECEIPT: 'GRN Receipt',
  PROD_ISSUE: 'Production Issue',
  PROD_RECEIPT: 'Production Receipt',
  DISPATCH: 'Goods Dispatch',
  ADJUSTMENT: 'Adjustment',
};

export const ItemLedgerDetailPage: React.FC = () => {
  const { itemId } = useParams<{ itemId: string }>();
  const { master } = useAuth();
  const { notifySuccess, notifyError } = useNotification();

  const [data, setData] = useState<ItemLedgerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [warehouseId, setWarehouseId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showFifo, setShowFifo] = useState(true);

  const [adjModal, setAdjModal] = useState(false);
  const [adjForm, setAdjForm] = useState({
    adjustmentDate: todayIso(),
    warehouseId: '',
    direction: 'IN' as 'IN' | 'OUT',
    quantity: 1,
    unitRate: 0,
    batchNumber: '',
    remarks: '',
  });
  const [savingAdj, setSavingAdj] = useState(false);

  const loadLedger = useCallback(async () => {
    if (!itemId) return;
    setLoading(true);
    try {
      const res = await apiGet<ItemLedgerResponse>(`/inventory/item/${itemId}`, {
        warehouseId: warehouseId || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
      setData(res);
    } catch (err) {
      notifyError('Failed to load item ledger', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [itemId, warehouseId, dateFrom, dateTo, notifyError]);

  useEffect(() => {
    loadLedger();
  }, [loadLedger]);

  const openAdjustment = () => {
    setAdjForm({
      adjustmentDate: todayIso(),
      warehouseId: warehouseId || master?.warehouses[0]?.id || '',
      direction: 'IN',
      quantity: 1,
      unitRate: Number(data?.summary.latestGrnRate || 0),
      batchNumber: '',
      remarks: '',
    });
    setAdjModal(true);
  };

  const handleSaveAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemId) return;
    setSavingAdj(true);
    try {
      await apiPost('/inventory/adjustment', {
        adjustmentDate: adjForm.adjustmentDate,
        itemId,
        warehouseId: adjForm.warehouseId,
        direction: adjForm.direction,
        quantity: Number(adjForm.quantity),
        unitRate: Number(adjForm.unitRate),
        batchNumber: adjForm.batchNumber || undefined,
        remarks: adjForm.remarks.trim(),
      });
      notifySuccess('Adjustment Posted', 'Item ledger and stock balance updated.');
      setAdjModal(false);
      await loadLedger();
    } catch (err) {
      notifyError('Adjustment failed', err instanceof Error ? err.message : '');
    } finally {
      setSavingAdj(false);
    }
  };

  const buildExportRows = () => {
    if (!data) return [];
    return data.transactions.map((t) => ({
      Date: formatDate(t.txn_date),
      'Txn #': t.txn_number,
      Type: TXN_LABELS[t.txn_type] || t.txn_type,
      Reference: t.reference_number,
      Batch: t.batch_number || '',
      Warehouse: t.warehouse_name,
      'Cost Basis': COST_BASIS_LABELS[t.cost_basis || t.txn_type] || t.txn_type,
      'Rate (NPR)': t.unit_rate,
      'In Qty': t.in_qty,
      'In (UOM)': t.in_uom_display,
      'Out Qty': t.out_qty,
      'Out (UOM)': t.out_uom_display,
      'Running Balance': t.running_balance,
      'Balance (UOM)': t.uom_balance_display,
      'Value (NPR)': t.total_value_npr,
      Details: [t.overhead_details, t.remarks].filter(Boolean).join(' | '),
    }));
  };

  const handleExportExcel = () => {
    if (!data) return;
    exportRowsToExcel(
      buildExportRows(),
      `item_ledger_${data.item.item_code}`,
      data.item.item_code
    );
  };

  const handleExportPdf = () => {
    if (!data) return;
    const range = dateFrom || dateTo ? ` (${dateFrom || 'Start'} to ${dateTo || 'Today'})` : '';
    exportRowsToPdf(
      `Item Ledger: ${data.item.item_code} — ${data.item.item_name}${range}`,
      buildExportRows(),
      `item_ledger_${data.item.item_code}`
    );
  };

  const exportRowVoucher = (t: ItemLedgerResponse['transactions'][number], format: 'excel' | 'pdf') => {
    if (!data) return;
    const refLabel = t.reference_number || t.txn_number;
    const headerFields = [
      { label: 'Voucher / Ref #', value: refLabel },
      { label: 'Transaction #', value: t.txn_number },
      { label: 'Date', value: formatDate(t.txn_date) },
      { label: 'Module / Source', value: TXN_LABELS[t.txn_type] || t.txn_type },
      { label: 'Item', value: `${data.item.item_code} — ${data.item.item_name}` },
      { label: 'Warehouse', value: t.warehouse_name },
      { label: 'Batch #', value: t.batch_number || '—' },
      { label: 'Cost Basis', value: COST_BASIS_LABELS[t.cost_basis || t.txn_type] || t.txn_type },
      { label: 'Unit Rate (NPR)', value: formatCurrency(t.unit_rate) },
      { label: 'Total Value (NPR)', value: formatCurrency(t.total_value_npr) },
      { label: 'Running Balance', value: `${formatNumber(t.running_balance)} ${data.item.unit_symbol} (${t.uom_balance_display})` },
      { label: 'Details', value: [t.overhead_details, t.remarks].filter(Boolean).join(' | ') || '—' },
    ];
    const lineItems = [
      {
        item_code: data.item.item_code,
        in_qty: t.in_qty,
        out_qty: t.out_qty,
        unit: data.item.unit_symbol,
        rate_npr: t.unit_rate,
        total_npr: t.total_value_npr,
        balance: t.running_balance,
      },
    ];
    const safeFile = `voucher_${refLabel.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    if (format === 'excel') {
      exportVoucherToExcel(`Inventory Voucher — ${refLabel}`, headerFields, lineItems, safeFile);
    } else {
      exportVoucherToPdf(`Inventory Voucher — ${refLabel}`, headerFields, lineItems, safeFile);
    }
  };

  return (
    <div>
      <div className="mb-3">
        <Link
          to="/inventory"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-cyan-700"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Inventory Ledger
        </Link>
      </div>

      <PageHeader
        title={
          data
            ? `${data.item.item_name} (${data.item.item_code})`
            : 'Individual Item Ledger'
        }
        description={
          data
            ? `HSN: ${data.item.hsn_code || '—'} · Category: ${data.item.category_type} · Base Unit: ${data.item.unit_symbol} · ${data.item.uom_rule}`
            : 'Loading interconnected transactions across Opening, GRN, Production Issue/Receipt, Dispatch, and Adjustments.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openAdjustment}
              disabled={!data}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-cyan-600" />
              Post Adjustment
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={!data || data.transactions.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-40"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Excel
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={!data || data.transactions.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-40"
            >
              <FileText className="h-3.5 w-3.5" />
              PDF
            </button>
          </div>
        }
      />

      {/* Filter Bar */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span className="font-semibold text-slate-600">Date Range:</span>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs focus:border-cyan-600 focus:bg-white focus:outline-none"
          />
          <span className="text-slate-400">to</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs focus:border-cyan-600 focus:bg-white focus:outline-none"
          />
          {(dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
              }}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              title="Clear dates"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <select
          value={warehouseId}
          onChange={(e) => setWarehouseId(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
        >
          <option value="">All Warehouses</option>
          {master?.warehouses.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </div>

      {/* Summary Strip */}
      {data && (
        <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <span className="text-xs font-medium text-slate-500">Opening Balance</span>
            <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
              {formatNumber(data.summary.openingQty)} {data.item.unit_symbol}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <span className="text-xs font-medium text-slate-500">Total In</span>
            <p className="mt-1 font-mono text-lg font-bold text-emerald-700 tabular-nums">
              +{formatNumber(data.summary.totalInQty)} {data.item.unit_symbol}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <span className="text-xs font-medium text-slate-500">Total Out</span>
            <p className="mt-1 font-mono text-lg font-bold text-amber-700 tabular-nums">
              -{formatNumber(data.summary.totalOutQty)} {data.item.unit_symbol}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <span className="text-xs font-medium text-slate-500">Closing Stock</span>
            <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
              {formatNumber(data.summary.closingQty)} {data.item.unit_symbol}
            </p>
            <span className="block text-[11px] font-medium text-cyan-700">
              {data.summary.closingUomDisplay}
            </span>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <span className="text-xs font-medium text-slate-500">Latest GRN Landed Rate</span>
            <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
              {formatCurrency(data.summary.latestGrnRate)}
            </p>
          </div>
        </div>
      )}

      {/* FIFO Layers Panel */}
      {data && data.summary.fifoLayers.length > 0 && (
        <div className="mb-5 rounded-xl border border-slate-200 bg-white">
          <button
            type="button"
            onClick={() => setShowFifo((v) => !v)}
            className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <span className="inline-flex items-center gap-2">
              <Layers className="h-4 w-4 text-cyan-600" />
              Active FIFO Cost Layers (Opening &amp; GRN Receipts — {data.summary.fifoLayers.length} layer(s))
            </span>
            <span className="text-slate-500">{showFifo ? 'Hide' : 'Show'}</span>
          </button>
          {showFifo && (
            <div className="overflow-x-auto border-t border-slate-100">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-2">Layer Date</th>
                    <th className="px-4 py-2">Source</th>
                    <th className="px-4 py-2">Batch</th>
                    <th className="px-4 py-2 text-right">Original Qty</th>
                    <th className="px-4 py-2 text-right">Remaining Qty</th>
                    <th className="px-4 py-2 text-right">Unit Cost (NPR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.summary.fifoLayers.map((l, idx) => (
                    <tr key={idx}>
                      <td className="px-4 py-2 font-mono">{formatDate(l.layer_date)}</td>
                      <td className="px-4 py-2 font-medium text-slate-800">{TXN_LABELS[l.source_type] || l.source_type}</td>
                      <td className="px-4 py-2 font-mono text-slate-500">{l.batch_number || '—'}</td>
                      <td className="px-4 py-2 text-right font-mono">{formatNumber(l.original_qty)}</td>
                      <td className="px-4 py-2 text-right font-mono font-semibold text-emerald-700">{formatNumber(l.remaining_qty)}</td>
                      <td className="px-4 py-2 text-right font-mono font-semibold">{formatCurrency(l.unit_cost_npr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Individual Ledger Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="px-3 py-3 whitespace-nowrap">Date / Txn #</th>
                <th className="px-3 py-3 whitespace-nowrap">Module / Source</th>
                <th className="px-3 py-3 whitespace-nowrap">Warehouse / Batch</th>
                <th className="px-3 py-3 whitespace-nowrap">Cost Basis &amp; Rate</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">In Qty (UOM)</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">Out Qty (UOM)</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">Balance (UOM)</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">Value (NPR)</th>
                <th className="px-3 py-3">Overhead / Remarks</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">Voucher</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={10} className="px-4 py-3">
                      <div className="h-4 w-full rounded bg-slate-100" />
                    </td>
                  </tr>
                ))
              ) : !data || data.transactions.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-6 py-12 text-center text-slate-500">
                    No movements recorded for this item in the selected range.
                  </td>
                </tr>
              ) : (
                data.transactions.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/75 align-top">
                    <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                      <span className="block font-semibold text-slate-900">{formatDate(t.txn_date)}</span>
                      <span className="block text-[11px] text-slate-500">{t.txn_number}</span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="block font-semibold text-slate-900">
                        {TXN_LABELS[t.txn_type] || t.txn_type}
                      </span>
                      <span className="block font-mono text-[11px] text-slate-500">{t.reference_number}</span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="block text-slate-800">{t.warehouse_name}</span>
                      <span className="block font-mono text-[11px] text-slate-500">{t.batch_number || '—'}</span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="block font-medium text-slate-800">
                        {COST_BASIS_LABELS[t.cost_basis || t.txn_type] || t.txn_type}
                      </span>
                      <span className="block font-mono text-[11px] text-slate-600">
                        NPR {formatNumber(t.unit_rate, 2)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                      {t.in_qty > 0 ? (
                        <>
                          <span className="block font-semibold text-emerald-700">+{formatNumber(t.in_qty)}</span>
                          <span className="block text-[11px] text-slate-500">{t.in_uom_display}</span>
                        </>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                      {t.out_qty > 0 ? (
                        <>
                          <span className="block font-semibold text-amber-700">-{formatNumber(t.out_qty)}</span>
                          <span className="block text-[11px] text-slate-500">{t.out_uom_display}</span>
                        </>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                      <span className="block font-bold text-slate-900">
                        {formatNumber(t.running_balance)} {data.item.unit_symbol}
                      </span>
                      <span className="block text-[11px] text-cyan-700">{t.uom_balance_display}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {formatCurrency(t.total_value_npr)}
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-slate-600 max-w-xs">
                      {t.overhead_details && (
                        <span className="block font-medium text-slate-800">{t.overhead_details}</span>
                      )}
                      {t.remarks && <span className="block text-slate-500">{t.remarks}</span>}
                      {!t.overhead_details && !t.remarks && '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => exportRowVoucher(t, 'excel')}
                          title={`Export ${t.reference_number} (Excel)`}
                          className="rounded border border-emerald-200 bg-emerald-50 p-1 text-emerald-700 hover:bg-emerald-100"
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => exportRowVoucher(t, 'pdf')}
                          title={`Export ${t.reference_number} (PDF)`}
                          className="rounded border border-red-200 bg-red-50 p-1 text-red-700 hover:bg-red-100"
                        >
                          <FileText className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Item Adjustment Modal */}
      <Modal
        open={adjModal}
        onClose={() => setAdjModal(false)}
        title={data ? `Post Adjustment — ${data.item.item_name}` : 'Post Adjustment'}
      >
        <form onSubmit={handleSaveAdjustment} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Adjustment Date</label>
            <input
              type="date"
              required
              value={adjForm.adjustmentDate}
              onChange={(e) => setAdjForm({ ...adjForm, adjustmentDate: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Direction</label>
            <select
              value={adjForm.direction}
              onChange={(e) => setAdjForm({ ...adjForm, direction: e.target.value as 'IN' | 'OUT' })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            >
              <option value="IN">Increment (+ Stock In)</option>
              <option value="OUT">Decrement (- Stock Out)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Warehouse</label>
            <select
              required
              value={adjForm.warehouseId}
              onChange={(e) => setAdjForm({ ...adjForm, warehouseId: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            >
              {master?.warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Quantity</label>
            <input
              type="number"
              min="0.01"
              step="any"
              required
              value={adjForm.quantity}
              onChange={(e) => setAdjForm({ ...adjForm, quantity: Number(e.target.value) })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Unit Rate (NPR)</label>
            <input
              type="number"
              min="0"
              step="any"
              required
              value={adjForm.unitRate}
              onChange={(e) => setAdjForm({ ...adjForm, unitRate: Number(e.target.value) })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm tabular-nums"
            />
            <span className="mt-0.5 block text-[11px] text-slate-500">
              Defaults to latest GRN landed rate (editable)
            </span>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Batch Number (Optional)</label>
            <input
              type="text"
              value={adjForm.batchNumber}
              onChange={(e) => setAdjForm({ ...adjForm, batchNumber: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700">Reason / Remarks</label>
            <input
              type="text"
              required
              value={adjForm.remarks}
              onChange={(e) => setAdjForm({ ...adjForm, remarks: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              placeholder="e.g., Physical verification variance"
            />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setAdjModal(false)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingAdj}
              className="rounded-lg bg-[#0B192C] px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {savingAdj ? 'Posting...' : 'Post Adjustment'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
