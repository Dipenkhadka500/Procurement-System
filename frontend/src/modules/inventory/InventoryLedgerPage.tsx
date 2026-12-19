import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, SlidersHorizontal, ArrowUpRight, FileSpreadsheet, FileText } from 'lucide-react';
import { apiGet, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { Modal } from '../../components/ui/Modal';
import {
  exportVoucherToExcel,
  exportVoucherToPdf,
  formatCurrency,
  formatDate,
  formatNumber,
  todayIso,
} from '../../utils/formatters';

interface BalanceRow {
  id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  hsn_code?: string;
  category_type: string;
  unit_symbol: string;
  warehouse_id: string;
  warehouse_name: string;
  opening_qty: number;
  received_qty: number;
  issued_qty: number;
  closing_qty: number;
  rate: number;
  latest_grn_rate: number;
  stock_value_npr: number;
  reorder_level: number;
  is_low_stock: number;
  uom_conversion_display: string;
  uom_rule: string;
}

interface LedgerTxnRow {
  id: string;
  item_id: string;
  txn_number: string;
  txn_date: string;
  txn_type: string;
  cost_basis?: string;
  overhead_details?: string;
  item_code: string;
  item_name: string;
  unit_symbol?: string;
  warehouse_name: string;
  reference_number: string;
  batch_number?: string;
  in_qty: number;
  out_qty: number;
  unit_rate: number;
  total_value_npr: number;
  balance_after: number;
  remarks?: string;
}

const CATEGORIES = [
  '',
  'Raw Materials',
  'Packing Materials',
  'Semi-finished Goods',
  'Finished Goods',
  'Store and Spares',
  'Wastage',
];

const COST_BASIS_LABELS: Record<string, string> = {
  OPENING: 'Opening Rate',
  GRN_LANDED: 'GRN Landed Rate',
  FIFO: 'FIFO (Open + GRN)',
  ISSUE_PLUS_OVERHEAD: 'Issue + Direct Overhead',
  BILLING_RATE: 'Billing Rate',
  ADJUSTMENT: 'Adjustment Rate',
};

export const InventoryLedgerPage: React.FC = () => {
  const { master } = useAuth();
  const { notifySuccess, notifyError } = useNotification();
  const [searchParams, setSearchParams] = useSearchParams();

  const [tab, setTab] = useState<'balances' | 'ledger'>('balances');
  const [warehouseId, setWarehouseId] = useState('');
  const [categoryType, setCategoryType] = useState('');
  const [uomFilter, setUomFilter] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(searchParams.get('lowStock') === 'true');
  const [balances, setBalances] = useState<BalanceRow[]>([]);
  const [ledger, setLedger] = useState<LedgerTxnRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [adjModal, setAdjModal] = useState(false);
  const [adjForm, setAdjForm] = useState({
    adjustmentDate: todayIso(),
    itemId: '',
    warehouseId: '',
    direction: 'IN' as 'IN' | 'OUT',
    quantity: 1,
    unitRate: 0,
    batchNumber: '',
    remarks: '',
  });
  const [loadingRate, setLoadingRate] = useState(false);
  const [savingAdj, setSavingAdj] = useState(false);
  const [lastAdjVoucher, setLastAdjVoucher] = useState<{
    referenceNumber: string;
    txnNumber: string;
    adjustmentDate: string;
    itemLabel: string;
    warehouseName: string;
    direction: 'IN' | 'OUT';
    quantity: number;
    unitRateUsed: number;
    balanceAfter: number;
    remarks: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [bData, lData] = await Promise.all([
        apiGet<BalanceRow[]>('/inventory/balances', {
          warehouseId: warehouseId || undefined,
          categoryType: categoryType || undefined,
          uomFilter: uomFilter || undefined,
          lowStockOnly: lowStockOnly ? 'true' : undefined,
        }),
        apiGet<LedgerTxnRow[]>('/inventory/ledger', {
          warehouseId: warehouseId || undefined,
        }),
      ]);
      setBalances(bData);
      setLedger(lData);
    } catch (err) {
      notifyError('Failed to load inventory', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [warehouseId, categoryType, uomFilter, lowStockOnly, notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const fetchDefaultRate = async (itemId: string, whId: string) => {
    if (!itemId) return;
    setLoadingRate(true);
    try {
      const data = await apiGet<{ defaultRate: number }>(`/inventory/default-rate/${itemId}`, {
        warehouseId: whId || undefined,
      });
      setAdjForm((prev) => ({ ...prev, unitRate: Number(data.defaultRate || 0) }));
    } catch {
      // keep existing value
    } finally {
      setLoadingRate(false);
    }
  };

  const openAdjustment = () => {
    const defaultItem = master?.items[0]?.id || '';
    const defaultWh = warehouseId || master?.warehouses[0]?.id || '';
    setAdjForm({
      adjustmentDate: todayIso(),
      itemId: defaultItem,
      warehouseId: defaultWh,
      direction: 'IN',
      quantity: 1,
      unitRate: 0,
      batchNumber: '',
      remarks: '',
    });
    setAdjModal(true);
    if (defaultItem) fetchDefaultRate(defaultItem, defaultWh);
  };

  const exportAdjustmentBannerVoucher = (format: 'excel' | 'pdf') => {
    if (!lastAdjVoucher) return;
    const headerFields = [
      { label: 'Adjustment Voucher #', value: lastAdjVoucher.referenceNumber },
      { label: 'Transaction #', value: lastAdjVoucher.txnNumber },
      { label: 'Adjustment Date', value: formatDate(lastAdjVoucher.adjustmentDate) },
      { label: 'Direction', value: lastAdjVoucher.direction === 'IN' ? 'Increment (+)' : 'Decrement (-)' },
      { label: 'Item', value: lastAdjVoucher.itemLabel },
      { label: 'Warehouse', value: lastAdjVoucher.warehouseName },
      { label: 'Quantity', value: formatNumber(lastAdjVoucher.quantity) },
      { label: 'Unit Rate (NPR)', value: formatCurrency(lastAdjVoucher.unitRateUsed) },
      { label: 'Total Value (NPR)', value: formatCurrency(lastAdjVoucher.quantity * lastAdjVoucher.unitRateUsed) },
      { label: 'Balance After', value: formatNumber(lastAdjVoucher.balanceAfter) },
      { label: 'Remarks', value: lastAdjVoucher.remarks },
    ];
    const lineItems = [
      {
        item: lastAdjVoucher.itemLabel,
        direction: lastAdjVoucher.direction,
        qty: lastAdjVoucher.quantity,
        rate_npr: lastAdjVoucher.unitRateUsed,
        total_npr: Number((lastAdjVoucher.quantity * lastAdjVoucher.unitRateUsed).toFixed(2)),
        balance_after: lastAdjVoucher.balanceAfter,
      },
    ];
    const safeFile = `adjustment_${lastAdjVoucher.referenceNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    if (format === 'excel') {
      exportVoucherToExcel(`Inventory Adjustment — ${lastAdjVoucher.referenceNumber}`, headerFields, lineItems, safeFile);
    } else {
      exportVoucherToPdf(`Inventory Adjustment — ${lastAdjVoucher.referenceNumber}`, headerFields, lineItems, safeFile);
    }
  };

  const exportTxnVoucher = (l: LedgerTxnRow, format: 'excel' | 'pdf') => {
    const refLabel = l.reference_number || l.txn_number;
    const headerFields = [
      { label: 'Voucher / Ref #', value: refLabel },
      { label: 'Transaction #', value: l.txn_number },
      { label: 'Date', value: formatDate(l.txn_date) },
      { label: 'Transaction Type', value: l.txn_type },
      { label: 'Item', value: `${l.item_code} — ${l.item_name}` },
      { label: 'Warehouse', value: l.warehouse_name },
      { label: 'Batch #', value: l.batch_number || '—' },
      { label: 'Cost Basis', value: COST_BASIS_LABELS[l.cost_basis || l.txn_type] || l.txn_type },
      { label: 'Unit Rate (NPR)', value: formatCurrency(l.unit_rate) },
      { label: 'Total Value (NPR)', value: formatCurrency(l.total_value_npr) },
      { label: 'Balance After', value: `${formatNumber(l.balance_after)} ${l.unit_symbol || ''}` },
      { label: 'Remarks', value: [l.overhead_details, l.remarks].filter(Boolean).join(' | ') || '—' },
    ];
    const lineItems = [
      {
        item_code: l.item_code,
        item_name: l.item_name,
        in_qty: l.in_qty,
        out_qty: l.out_qty,
        unit: l.unit_symbol || '',
        rate_npr: l.unit_rate,
        total_npr: l.total_value_npr,
        balance_after: l.balance_after,
      },
    ];
    const safeFile = `voucher_${refLabel.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    if (format === 'excel') {
      exportVoucherToExcel(`Inventory Voucher — ${refLabel}`, headerFields, lineItems, safeFile);
    } else {
      exportVoucherToPdf(`Inventory Voucher — ${refLabel}`, headerFields, lineItems, safeFile);
    }
  };

  const handleSaveAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAdj(true);
    try {
      const res = await apiPost<{
        txnNumber: string;
        referenceNumber: string;
        unitRateUsed: number;
        balanceAfter: number;
      }>('/inventory/adjustment', {
        adjustmentDate: adjForm.adjustmentDate,
        itemId: adjForm.itemId,
        warehouseId: adjForm.warehouseId,
        direction: adjForm.direction,
        quantity: Number(adjForm.quantity),
        unitRate: Number(adjForm.unitRate),
        batchNumber: adjForm.batchNumber || undefined,
        remarks: adjForm.remarks.trim(),
      });
      const itemObj = master?.items.find((i) => i.id === adjForm.itemId);
      const whObj = master?.warehouses.find((w) => w.id === adjForm.warehouseId);
      setLastAdjVoucher({
        referenceNumber: res.data.referenceNumber,
        txnNumber: res.data.txnNumber,
        adjustmentDate: adjForm.adjustmentDate,
        itemLabel: itemObj ? `${itemObj.item_code} — ${itemObj.item_name}` : adjForm.itemId,
        warehouseName: whObj?.name || adjForm.warehouseId,
        direction: adjForm.direction,
        quantity: Number(adjForm.quantity),
        unitRateUsed: Number(res.data.unitRateUsed || adjForm.unitRate),
        balanceAfter: Number(res.data.balanceAfter || 0),
        remarks: adjForm.remarks.trim(),
      });
      notifySuccess('Adjustment Posted', `${res.data.referenceNumber} updated stock balance and item ledger.`);
      setAdjModal(false);
      await loadData();
    } catch (err) {
      notifyError('Adjustment failed', err instanceof Error ? err.message : '');
    } finally {
      setSavingAdj(false);
    }
  };

  const totalStockValue = balances.reduce((a, b) => a + b.stock_value_npr, 0);
  const lowCount = balances.filter((b) => b.is_low_stock === 1).length;

  const balanceCols: ColumnDef<BalanceRow>[] = [
    {
      key: 'item',
      header: 'Item & Category',
      sortable: true,
      sortValue: (b) => b.item_name,
      render: (b) => (
        <div>
          <Link
            to={`/inventory/item/${b.item_id}`}
            className="group inline-flex items-center gap-1 font-medium text-emerald-700 hover:text-emerald-900 hover:underline dark:text-green-300"
            title="Open individual item ledger"
          >
            <span>{b.item_name}</span>
            <ArrowUpRight className="h-3.5 w-3.5 opacity-60 group-hover:opacity-100" />
          </Link>
          <span className="block text-xs text-slate-500 dark:text-[#e2ebe6]">
            <span className="font-mono font-semibold text-slate-700 dark:text-[#f1f5f3]">{b.item_code}</span> · {b.category_type} · {b.warehouse_name}
          </span>
        </div>
      ),
    },
    {
      key: 'opening',
      header: 'Opening',
      align: 'right',
      render: (b) => <span className="font-mono text-xs">{formatNumber(b.opening_qty)}</span>,
    },
    {
      key: 'received',
      header: 'Recd / Prod',
      align: 'right',
      render: (b) => <span className="font-mono text-xs text-emerald-700 dark:text-green-300">+{formatNumber(b.received_qty)}</span>,
    },
    {
      key: 'issued',
      header: 'Disp / Consumed',
      align: 'right',
      render: (b) => <span className="font-mono text-xs text-amber-700 dark:text-orange-300">-{formatNumber(b.issued_qty)}</span>,
    },
    {
      key: 'closing',
      header: 'Closing Stock',
      align: 'right',
      sortable: true,
      sortValue: (b) => b.closing_qty,
      render: (b) => (
        <span className={`font-mono text-xs font-bold ${b.is_low_stock ? 'text-red-700 dark:text-red-300' : 'text-slate-900 dark:text-white'}`}>
          {formatNumber(b.closing_qty)} {b.unit_symbol}
        </span>
      ),
    },
    {
      key: 'uomConversion',
      header: 'UOM Conversion',
      render: (b) => (
        <div className="text-xs">
          <span className="block font-semibold text-slate-900 dark:text-white">{b.uom_conversion_display}</span>
          <span className="block text-[11px] text-slate-500 dark:text-[#e2ebe6]">{b.uom_rule}</span>
        </div>
      ),
    },
    {
      key: 'value',
      header: 'Cost Rate / Value (NPR)',
      align: 'right',
      sortable: true,
      sortValue: (b) => b.stock_value_npr,
      render: (b) => (
        <div className="text-right font-mono text-xs">
          <span className="block text-slate-600 dark:text-[#e2ebe6]">Avg: {formatNumber(b.rate)}</span>
          <span className="block text-[11px] text-slate-400 dark:text-orange-200">GRN: {formatNumber(b.latest_grn_rate)}</span>
          <span className="block font-semibold text-slate-900 dark:text-white">{formatCurrency(b.stock_value_npr)}</span>
        </div>
      ),
    },
    {
      key: 'alert',
      header: 'Alert',
      render: (b) => <StatusBadge status={b.is_low_stock ? 'Low Stock' : 'Normal'} />,
    },
  ];

  const ledgerCols: ColumnDef<LedgerTxnRow>[] = [
    {
      key: 'txn',
      header: 'Txn # / Date',
      sortable: true,
      sortValue: (l) => l.txn_date,
      render: (l) => (
        <div className="font-mono text-xs">
          <span className="block font-semibold text-slate-900 dark:text-white">{l.txn_number}</span>
          <span className="block text-slate-500 dark:text-[#e2ebe6]">{formatDate(l.txn_date)}</span>
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Type / Reference',
      render: (l) => (
        <div className="text-xs">
          <span className="font-semibold text-slate-800 dark:text-white">{l.txn_type}</span>
          <span className="block font-mono text-slate-500 dark:text-[#e2ebe6]">
            {l.reference_number} {l.batch_number ? `· ${l.batch_number}` : ''}
          </span>
        </div>
      ),
    },
    {
      key: 'item',
      header: 'Item & Warehouse',
      render: (l) => (
        <div className="text-xs">
          <Link
            to={`/inventory/item/${l.item_id}`}
            className="font-semibold text-emerald-700 hover:underline dark:text-green-300"
          >
            {l.item_name}
          </Link>
          <span className="block text-slate-500 dark:text-[#e2ebe6]">
            <span className="font-mono">{l.item_code}</span> · {l.warehouse_name}
          </span>
        </div>
      ),
    },
    {
      key: 'basis',
      header: 'Cost Basis',
      render: (l) => (
        <div className="text-xs">
          <span className="font-medium text-slate-800 dark:text-white">
            {COST_BASIS_LABELS[l.cost_basis || l.txn_type] || l.cost_basis || l.txn_type}
          </span>
          <span className="block font-mono text-[11px] text-slate-500 dark:text-[#e2ebe6]">@ NPR {formatNumber(l.unit_rate, 2)}</span>
        </div>
      ),
    },
    {
      key: 'in',
      header: 'In Qty',
      align: 'right',
      render: (l) => (
        <span className="font-mono text-xs text-emerald-700 dark:text-green-300">
          {l.in_qty > 0 ? `+${formatNumber(l.in_qty)}` : '—'}
        </span>
      ),
    },
    {
      key: 'out',
      header: 'Out Qty',
      align: 'right',
      render: (l) => (
        <span className="font-mono text-xs text-amber-700 dark:text-orange-300">
          {l.out_qty > 0 ? `-${formatNumber(l.out_qty)}` : '—'}
        </span>
      ),
    },
    {
      key: 'bal',
      header: 'Balance After',
      align: 'right',
      render: (l) => (
        <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
          {formatNumber(l.balance_after)} {l.unit_symbol || ''}
        </span>
      ),
    },
    {
      key: 'val',
      header: 'Value (NPR)',
      align: 'right',
      render: (l) => <span className="font-mono text-xs">{formatCurrency(l.total_value_npr)}</span>,
    },
    {
      key: 'voucher',
      header: 'Voucher',
      align: 'right',
      render: (l) => (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => exportTxnVoucher(l, 'excel')}
            title={`Export ${l.reference_number || l.txn_number} (Excel)`}
            className="rounded border border-emerald-200 bg-emerald-50 p-1.5 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => exportTxnVoucher(l, 'pdf')}
            title={`Export ${l.reference_number || l.txn_number} (PDF)`}
            className="rounded border border-red-200 bg-red-50 p-1.5 text-red-700 hover:bg-red-100 dark:border-red-800/70 dark:bg-red-950/40 dark:text-red-300"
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
        title="Centralized Inventory Ledger"
        description="Real-time stock, UOM conversion display, FIFO/landed/overhead cost valuation, and clickable item-wise ledgers."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openAdjustment}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#d8e2dc] bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:bg-[#0f221b] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-600 dark:text-green-300" />
              Post Adjustment
            </button>
            <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
              <button
                type="button"
                onClick={() => setTab('balances')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                  tab === 'balances' ? 'bg-white text-slate-900 shadow-sm dark:bg-[#0f221b] dark:text-white' : 'text-slate-600 dark:text-[#e2ebe6]'
                }`}
              >
                Stock Balances
              </button>
              <button
                type="button"
                onClick={() => setTab('ledger')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                  tab === 'ledger' ? 'bg-white text-slate-900 shadow-sm dark:bg-[#0f221b] dark:text-white' : 'text-slate-600 dark:text-[#e2ebe6]'
                }`}
              >
                Transaction Ledger
              </button>
            </div>
          </div>
        }
      />

      {lastAdjVoucher && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-950 dark:border-emerald-800/70 dark:bg-emerald-950/45">
          <div>
            <span className="font-semibold">Adjustment Voucher Ready: </span>
            <span className="font-mono font-bold">{lastAdjVoucher.referenceNumber}</span>
            <span className="text-emerald-800 dark:text-green-300"> — {lastAdjVoucher.itemLabel} ({lastAdjVoucher.direction === 'IN' ? '+' : '-'}{formatNumber(lastAdjVoucher.quantity)})</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => exportAdjustmentBannerVoucher('excel')}
              className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2.5 py-1 font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700/70 dark:bg-[#0f221b] dark:text-green-300"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
            </button>
            <button
              type="button"
              onClick={() => exportAdjustmentBannerVoucher('pdf')}
              className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2.5 py-1 font-semibold text-red-700 hover:bg-red-50 dark:border-red-800/70 dark:bg-[#0f221b] dark:text-red-300 dark:hover:bg-red-950/60"
            >
              <FileText className="h-3.5 w-3.5" /> PDF
            </button>
            <button
              type="button"
              onClick={() => setLastAdjVoucher(null)}
              className="ml-1 text-emerald-700 hover:underline dark:text-green-300"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {lowCount > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-orange-200">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-orange-300" />
            <span>
              {lowCount} item(s) are at or below reorder threshold. Total filtered stock value:{' '}
              {formatCurrency(totalStockValue)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              const next = !lowStockOnly;
              setLowStockOnly(next);
              setSearchParams(next ? { lowStock: 'true' } : {});
            }}
            className="font-semibold text-amber-950 underline"
          >
            {lowStockOnly ? 'Show All Stock' : 'Filter Low Stock Only'}
          </button>
        </div>
      )}

      {tab === 'balances' ? (
        <DataTable
          data={balances}
          columns={balanceCols}
          rowKey={(b) => b.id}
          loading={loading}
          searchPlaceholder="Search item code, name, warehouse..."
          exportConfig={{
            fileName: 'inventory_stock_balances',
            title: 'Inventory Stock Balances',
            sheetName: 'Stock Balances',
            mapRow: (b) => ({
              'Item Code': b.item_code,
              'Item Name': b.item_name,
              Category: b.category_type,
              Warehouse: b.warehouse_name,
              'Base Unit': b.unit_symbol,
              Opening: b.opening_qty,
              'Received / Prod': b.received_qty,
              'Issued / Disp': b.issued_qty,
              'Closing Balance': b.closing_qty,
              'UOM Conversion': b.uom_conversion_display,
              'Avg Cost Rate (NPR)': b.rate,
              'Latest GRN Rate (NPR)': b.latest_grn_rate,
              'Stock Value (NPR)': b.stock_value_npr,
              Status: b.is_low_stock ? 'Low Stock' : 'Normal',
            }),
          }}
          toolbarExtras={
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                className="rounded-lg border border-[#d8e2dc] bg-white px-2.5 py-1.5 text-xs dark:border-[#1f4236] dark:bg-[#0f221b]"
              >
                <option value="">All Warehouses</option>
                {master?.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
              <select
                value={categoryType}
                onChange={(e) => setCategoryType(e.target.value)}
                className="rounded-lg border border-[#d8e2dc] bg-white px-2.5 py-1.5 text-xs dark:border-[#1f4236] dark:bg-[#0f221b]"
              >
                {CATEGORIES.map((c) => (
                  <option key={c || 'all'} value={c}>
                    {c || 'All Categories'}
                  </option>
                ))}
              </select>
              <select
                value={uomFilter}
                onChange={(e) => setUomFilter(e.target.value)}
                className="rounded-lg border border-[#d8e2dc] bg-white px-2.5 py-1.5 text-xs dark:border-[#1f4236] dark:bg-[#0f221b]"
              >
                <option value="">All UOMs</option>
                {master?.units.map((u) => (
                  <option key={u.id} value={u.symbol}>
                    {u.symbol} — {u.name}
                  </option>
                ))}
              </select>
            </div>
          }
        />
      ) : (
        <DataTable
          data={ledger}
          columns={ledgerCols}
          rowKey={(l) => l.id}
          loading={loading}
          searchPlaceholder="Search txn #, ref, item, batch..."
          dateFilter={{ getDate: (l) => l.txn_date, label: 'Txn Date' }}
          exportConfig={{
            fileName: 'inventory_transaction_ledger',
            title: 'Inventory Transaction Ledger',
            sheetName: 'Ledger',
            mapRow: (l) => ({
              'Txn #': l.txn_number,
              Date: formatDate(l.txn_date),
              Type: l.txn_type,
              Reference: l.reference_number,
              Batch: l.batch_number || '',
              'Item Code': l.item_code,
              'Item Name': l.item_name,
              Warehouse: l.warehouse_name,
              'Cost Basis': COST_BASIS_LABELS[l.cost_basis || l.txn_type] || l.txn_type,
              'Rate (NPR)': l.unit_rate,
              'In Qty': l.in_qty,
              'Out Qty': l.out_qty,
              'Balance After': l.balance_after,
              'Value (NPR)': l.total_value_npr,
              Remarks: l.remarks || '',
            }),
          }}
        />
      )}

      {/* Stock Adjustment Modal */}
      <Modal
        open={adjModal}
        onClose={() => setAdjModal(false)}
        title="Post Inventory Adjustment"
      >
        <form onSubmit={handleSaveAdjustment} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Adjustment Date</label>
            <input
              type="date"
              required
              value={adjForm.adjustmentDate}
              onChange={(e) => setAdjForm({ ...adjForm, adjustmentDate: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Direction</label>
            <select
              value={adjForm.direction}
              onChange={(e) => setAdjForm({ ...adjForm, direction: e.target.value as 'IN' | 'OUT' })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            >
              <option value="IN">Increment (+ Stock In)</option>
              <option value="OUT">Decrement (- Stock Out)</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Item</label>
            <select
              required
              value={adjForm.itemId}
              onChange={(e) => {
                const nextId = e.target.value;
                setAdjForm({ ...adjForm, itemId: nextId });
                fetchDefaultRate(nextId, adjForm.warehouseId);
              }}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            >
              <option value="">Select item...</option>
              {master?.items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.item_code} — {i.item_name} ({i.unit_symbol})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Warehouse</label>
            <select
              required
              value={adjForm.warehouseId}
              onChange={(e) => {
                const wh = e.target.value;
                setAdjForm({ ...adjForm, warehouseId: wh });
                fetchDefaultRate(adjForm.itemId, wh);
              }}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            >
              {master?.warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Quantity</label>
            <input
              type="number"
              min="0.01"
              step="any"
              required
              value={adjForm.quantity}
              onChange={(e) => setAdjForm({ ...adjForm, quantity: Number(e.target.value) })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
              Unit Rate (NPR) {loadingRate && <span className="text-slate-400 dark:text-orange-200">loading...</span>}
            </label>
            <input
              type="number"
              min="0"
              step="any"
              required
              value={adjForm.unitRate}
              onChange={(e) => setAdjForm({ ...adjForm, unitRate: Number(e.target.value) })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]"
            />
            <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-[#e2ebe6]">
              Defaults to latest GRN landed rate (editable)
            </span>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Batch Number (Optional)</label>
            <input
              type="text"
              value={adjForm.batchNumber}
              onChange={(e) => setAdjForm({ ...adjForm, batchNumber: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              placeholder="ADJ-2026-01"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Reason / Remarks</label>
            <input
              type="text"
              required
              value={adjForm.remarks}
              onChange={(e) => setAdjForm({ ...adjForm, remarks: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              placeholder="e.g., Physical cycle count variance"
            />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setAdjModal(false)}
              className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingAdj}
              className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] disabled:opacity-50 dark:bg-emerald-700 dark:hover:bg-emerald-600"
            >
              {savingAdj ? 'Posting...' : 'Post Adjustment'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
