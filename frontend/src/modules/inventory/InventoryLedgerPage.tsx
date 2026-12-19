import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, SlidersHorizontal, ArrowUpRight } from 'lucide-react';
import { apiGet, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { Modal } from '../../components/ui/Modal';
import { formatCurrency, formatDate, formatNumber, todayIso } from '../../utils/formatters';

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

  const handleSaveAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAdj(true);
    try {
      await apiPost('/inventory/adjustment', {
        adjustmentDate: adjForm.adjustmentDate,
        itemId: adjForm.itemId,
        warehouseId: adjForm.warehouseId,
        direction: adjForm.direction,
        quantity: Number(adjForm.quantity),
        unitRate: Number(adjForm.unitRate),
        batchNumber: adjForm.batchNumber || undefined,
        remarks: adjForm.remarks.trim(),
      });
      notifySuccess('Adjustment Posted', 'Stock balance and item ledger updated.');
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
            className="group inline-flex items-center gap-1 font-medium text-cyan-700 hover:text-cyan-900 hover:underline"
            title="Open individual item ledger"
          >
            <span>{b.item_name}</span>
            <ArrowUpRight className="h-3.5 w-3.5 opacity-60 group-hover:opacity-100" />
          </Link>
          <span className="block text-xs text-slate-500">
            <span className="font-mono font-semibold text-slate-700">{b.item_code}</span> · {b.category_type} · {b.warehouse_name}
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
      render: (b) => <span className="font-mono text-xs text-emerald-700">+{formatNumber(b.received_qty)}</span>,
    },
    {
      key: 'issued',
      header: 'Disp / Consumed',
      align: 'right',
      render: (b) => <span className="font-mono text-xs text-amber-700">-{formatNumber(b.issued_qty)}</span>,
    },
    {
      key: 'closing',
      header: 'Closing Stock',
      align: 'right',
      sortable: true,
      sortValue: (b) => b.closing_qty,
      render: (b) => (
        <span className={`font-mono text-xs font-bold ${b.is_low_stock ? 'text-red-700' : 'text-slate-900'}`}>
          {formatNumber(b.closing_qty)} {b.unit_symbol}
        </span>
      ),
    },
    {
      key: 'uomConversion',
      header: 'UOM Conversion',
      render: (b) => (
        <div className="text-xs">
          <span className="block font-semibold text-slate-900">{b.uom_conversion_display}</span>
          <span className="block text-[11px] text-slate-500">{b.uom_rule}</span>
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
          <span className="block text-slate-600">Avg: {formatNumber(b.rate)}</span>
          <span className="block text-[11px] text-slate-400">GRN: {formatNumber(b.latest_grn_rate)}</span>
          <span className="block font-semibold text-slate-900">{formatCurrency(b.stock_value_npr)}</span>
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
          <span className="block font-semibold text-slate-900">{l.txn_number}</span>
          <span className="block text-slate-500">{formatDate(l.txn_date)}</span>
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Type / Reference',
      render: (l) => (
        <div className="text-xs">
          <span className="font-semibold text-slate-800">{l.txn_type}</span>
          <span className="block font-mono text-slate-500">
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
            className="font-semibold text-cyan-700 hover:underline"
          >
            {l.item_name}
          </Link>
          <span className="block text-slate-500">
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
          <span className="font-medium text-slate-800">
            {COST_BASIS_LABELS[l.cost_basis || l.txn_type] || l.cost_basis || l.txn_type}
          </span>
          <span className="block font-mono text-[11px] text-slate-500">@ NPR {formatNumber(l.unit_rate, 2)}</span>
        </div>
      ),
    },
    {
      key: 'in',
      header: 'In Qty',
      align: 'right',
      render: (l) => (
        <span className="font-mono text-xs text-emerald-700">
          {l.in_qty > 0 ? `+${formatNumber(l.in_qty)}` : '—'}
        </span>
      ),
    },
    {
      key: 'out',
      header: 'Out Qty',
      align: 'right',
      render: (l) => (
        <span className="font-mono text-xs text-amber-700">
          {l.out_qty > 0 ? `-${formatNumber(l.out_qty)}` : '—'}
        </span>
      ),
    },
    {
      key: 'bal',
      header: 'Balance After',
      align: 'right',
      render: (l) => (
        <span className="font-mono text-xs font-bold text-slate-900">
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-cyan-600" />
              Post Adjustment
            </button>
            <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
              <button
                type="button"
                onClick={() => setTab('balances')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                  tab === 'balances' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Stock Balances
              </button>
              <button
                type="button"
                onClick={() => setTab('ledger')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                  tab === 'ledger' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Transaction Ledger
              </button>
            </div>
          </div>
        }
      />

      {lowCount > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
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
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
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
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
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
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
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
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700">Item</label>
            <select
              required
              value={adjForm.itemId}
              onChange={(e) => {
                const nextId = e.target.value;
                setAdjForm({ ...adjForm, itemId: nextId });
                fetchDefaultRate(nextId, adjForm.warehouseId);
              }}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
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
            <label className="mb-1 block text-xs font-semibold text-slate-700">Warehouse</label>
            <select
              required
              value={adjForm.warehouseId}
              onChange={(e) => {
                const wh = e.target.value;
                setAdjForm({ ...adjForm, warehouseId: wh });
                fetchDefaultRate(adjForm.itemId, wh);
              }}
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
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Unit Rate (NPR) {loadingRate && <span className="text-slate-400">loading...</span>}
            </label>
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
              placeholder="ADJ-2026-01"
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
              placeholder="e.g., Physical cycle count variance"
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
