import React, { useCallback, useEffect, useState } from 'react';
import { Plus, ArrowDownToLine, ArrowUpFromLine, FileSpreadsheet, FileText, RotateCcw } from 'lucide-react';
import { apiGet, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import type { ItemFifoRateInfo } from '../../components/ui/SearchableItemSelect';
import {
  exportVoucherToExcel,
  exportVoucherToPdf,
  formatCurrency,
  formatDate,
  formatNumber,
  todayIso,
} from '../../utils/formatters';

interface ProductionIssueLine {
  id: string;
  issue_number: string;
  issue_date: string;
  item_code: string;
  item_name: string;
  warehouse_name: string;
  quantity: number;
  unit_rate: number;
  total_cost: number;
  wastage_qty: number;
  batch_number?: string;
}

interface ProductionReceiptLine {
  id: string;
  receipt_number: string;
  receipt_date: string;
  item_code: string;
  item_name: string;
  warehouse_name: string;
  produced_qty: number;
  rejected_qty: number;
  wastage_qty: number;
  unit_cost: number;
  total_cost: number;
  material_issue_cost?: number;
  packing_cost_per_unit?: number;
  electricity_cost_per_unit?: number;
  transport_cost_per_unit?: number;
  overhead_cost_per_unit?: number;
  batch_number?: string;
}

interface ProductionOrderRow {
  id: string;
  prod_order_number: string;
  bom_code: string;
  bom_name: string;
  item_code: string;
  item_name: string;
  unit_symbol: string;
  warehouse_id: string;
  warehouse_name: string;
  planned_date: string;
  planned_qty: number;
  produced_qty: number;
  rejected_qty: number;
  wastage_qty: number;
  efficiency_pct: number;
  total_production_cost: number;
  batch_number: string;
  status: string;
  bom_overhead_per_unit?: number;
  material_requirements: Array<{
    item_id: string;
    item_code: string;
    item_name: string;
    unit_symbol: string;
    required_qty: number;
    rate?: number;
  }>;
  issues?: ProductionIssueLine[];
  receipts?: ProductionReceiptLine[];
}

interface BomOption {
  id: string;
  bom_code: string;
  bom_name: string;
  output_quantity: number;
}

export const ProductionPage: React.FC = () => {
  const { master, hasPermission } = useAuth();
  const { notifySuccess, notifyError } = useNotification();
  const [rows, setRows] = useState<ProductionOrderRow[]>([]);
  const [boms, setBoms] = useState<BomOption[]>([]);
  const [fifoRates, setFifoRates] = useState<Record<string, ItemFifoRateInfo>>({});
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [issueOrder, setIssueOrder] = useState<ProductionOrderRow | null>(null);
  const [receiptOrder, setReceiptOrder] = useState<ProductionOrderRow | null>(null);

  const [planForm, setPlanForm] = useState({
    bomId: '',
    warehouseId: '',
    plannedDate: todayIso(),
    plannedQty: 1000,
    batchNumber: `BATCH-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 900 + 100))}`,
    remarks: '',
  });

  const [issueForm, setIssueForm] = useState<{
    issueDate: string;
    sourceWarehouseId: string;
    items: Array<{
      itemId: string;
      itemLabel: string;
      quantity: number;
      wastageQty: number;
      batchNumber: string;
      unitRate: number;
      liveFifoRate: number;
      rateSource: 'FIFO' | 'MANUAL';
    }>;
  }>({ issueDate: todayIso(), sourceWarehouseId: '', items: [] });

  const [receiptForm, setReceiptForm] = useState({
    receiptDate: todayIso(),
    targetWarehouseId: '',
    producedQty: 0,
    rejectedQty: 0,
    wastageQty: 0,
    packingCostPerUnit: 0,
    electricityCostPerUnit: 0,
    transportCostPerUnit: 0,
    batchNumber: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [pData, bData, rateMap] = await Promise.all([
        apiGet<ProductionOrderRow[]>('/production'),
        apiGet<BomOption[]>('/bom'),
        apiGet<Record<string, ItemFifoRateInfo>>('/bom/item-fifo-rates').catch(() => ({})),
      ]);
      setRows(pData);
      setBoms(bData);
      setFifoRates(rateMap || {});
    } catch (err) {
      notifyError('Failed to load production orders', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (master?.warehouses.length && !planForm.warehouseId) {
      const fgWh = master.warehouses.find((w) => w.code.includes('FG')) || master.warehouses[0];
      setPlanForm((p) => ({ ...p, warehouseId: fgWh.id }));
    }
  }, [master, planForm.warehouseId]);

  const handlePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiPost<{ prodOrderNumber: string }>('/production', planForm);
      notifySuccess('Production Order Planned', res.data.prodOrderNumber);
      setCreateOpen(false);
      loadData();
    } catch (err) {
      notifyError('Planning failed', err instanceof Error ? err.message : '');
    }
  };

  const openIssueModal = async (order: ProductionOrderRow) => {
    const rmWh = master?.warehouses.find((w) => w.code.includes('RM')) || master?.warehouses[0];
    let latestRates = fifoRates;
    try {
      const fresh = await apiGet<Record<string, ItemFifoRateInfo>>('/bom/item-fifo-rates');
      if (fresh && typeof fresh === 'object') {
        latestRates = fresh;
        setFifoRates(fresh);
      }
    } catch {
      // Fall back to cached fifoRates / item standard rate
    }
    setIssueOrder(order);
    setIssueForm({
      issueDate: todayIso(),
      sourceWarehouseId: rmWh?.id || '',
      items: order.material_requirements.map((mr) => {
        const masterItem = master?.items.find((it) => it.id === mr.item_id);
        const liveRate = Number(latestRates[mr.item_id]?.fifoRate ?? masterItem?.standard_rate ?? mr.rate ?? 0);
        return {
          itemId: mr.item_id,
          itemLabel: `${mr.item_code} — ${mr.item_name} (${mr.unit_symbol})`,
          quantity: mr.required_qty,
          wastageQty: 0,
          batchNumber: order.batch_number,
          unitRate: liveRate,
          liveFifoRate: liveRate,
          rateSource: 'FIFO' as const,
        };
      }),
    });
  };

  const handleIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!issueOrder) return;
    try {
      await apiPost(`/production/${issueOrder.id}/issue`, {
        issueDate: issueForm.issueDate,
        sourceWarehouseId: issueForm.sourceWarehouseId,
        items: issueForm.items.map((i) => ({
          itemId: i.itemId,
          quantity: i.quantity,
          wastageQty: i.wastageQty,
          batchNumber: i.batchNumber,
          unitRate: Number(i.unitRate),
          rateSource: i.rateSource,
        })),
      });
      notifySuccess('Materials Issued', `Consumed materials deducted from warehouse inventory`);
      setIssueOrder(null);
      loadData();
    } catch (err) {
      notifyError('Material Issue Blocked', err instanceof Error ? err.message : '');
    }
  };

  const openReceiptModal = (order: ProductionOrderRow) => {
    setReceiptOrder(order);
    setReceiptForm({
      receiptDate: todayIso(),
      targetWarehouseId: order.warehouse_id,
      producedQty: order.planned_qty,
      rejectedQty: 0,
      wastageQty: 0,
      packingCostPerUnit: Number(order.bom_overhead_per_unit || 0),
      electricityCostPerUnit: 0,
      transportCostPerUnit: 0,
      batchNumber: order.batch_number,
    });
  };

  const handleReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiptOrder) return;
    try {
      await apiPost(`/production/${receiptOrder.id}/receipt`, receiptForm);
      notifySuccess('Production Completed', `Finished goods added to inventory ledger`);
      setReceiptOrder(null);
      loadData();
    } catch (err) {
      notifyError('Receipt failed', err instanceof Error ? err.message : '');
    }
  };

  const exportOrderVoucher = (p: ProductionOrderRow, format: 'excel' | 'pdf') => {
    const headerFields = [
      { label: 'Production Order #', value: p.prod_order_number },
      { label: 'Batch Number', value: p.batch_number },
      { label: 'BOM Reference', value: `${p.bom_code} — ${p.bom_name}` },
      { label: 'Finished Item', value: `${p.item_code} — ${p.item_name}` },
      { label: 'Planned Date', value: formatDate(p.planned_date) },
      { label: 'Target Warehouse', value: p.warehouse_name },
      { label: 'Planned Qty', value: `${formatNumber(p.planned_qty)} ${p.unit_symbol}` },
      { label: 'Produced Qty', value: `${formatNumber(p.produced_qty)} ${p.unit_symbol}` },
      { label: 'Rejected / Wastage', value: `${formatNumber(p.rejected_qty)} / ${formatNumber(p.wastage_qty)}` },
      { label: 'Efficiency %', value: `${formatNumber(p.efficiency_pct)}%` },
      { label: 'Total Cost (NPR)', value: formatCurrency(p.total_production_cost) },
      { label: 'Status', value: p.status },
      { label: 'Issue Voucher(s)', value: (p.issues || []).map((i) => i.issue_number).join(', ') || '—' },
      { label: 'Receipt Voucher(s)', value: (p.receipts || []).map((r) => r.receipt_number).join(', ') || '—' },
    ];
    const lineItems: Array<Record<string, unknown>> = [
      ...(p.issues || []).map((iss) => ({
        voucher_type: 'ISSUE (PIP)',
        voucher_no: iss.issue_number,
        date: formatDate(iss.issue_date),
        item: `${iss.item_code} — ${iss.item_name}`,
        qty: iss.quantity,
        rate_npr: iss.unit_rate,
        total_npr: iss.total_cost,
      })),
      ...(p.receipts || []).map((rec) => ({
        voucher_type: 'RECEIPT (PRP)',
        voucher_no: rec.receipt_number,
        date: formatDate(rec.receipt_date),
        item: `${rec.item_code} — ${rec.item_name}`,
        qty: rec.produced_qty,
        rate_npr: rec.unit_cost,
        total_npr: rec.total_cost,
      })),
    ];
    const safeFile = `production_${p.prod_order_number.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    if (format === 'excel') {
      exportVoucherToExcel(`Production Voucher — ${p.prod_order_number}`, headerFields, lineItems, safeFile);
    } else {
      exportVoucherToPdf(`Production Voucher — ${p.prod_order_number}`, headerFields, lineItems, safeFile);
    }
  };

  const exportIssueVoucher = (p: ProductionOrderRow, iss: ProductionIssueLine, format: 'excel' | 'pdf') => {
    const headerFields = [
      { label: 'Issue Voucher #', value: iss.issue_number },
      { label: 'Production Order #', value: p.prod_order_number },
      { label: 'Issue Date', value: formatDate(iss.issue_date) },
      { label: 'Source Warehouse', value: iss.warehouse_name },
      { label: 'Batch Number', value: iss.batch_number || p.batch_number },
      { label: 'Finished Product', value: `${p.item_code} — ${p.item_name}` },
      { label: 'Total Issue Cost (FIFO)', value: formatCurrency(iss.total_cost) },
    ];
    const lineItems = [
      {
        item_code: iss.item_code,
        item_name: iss.item_name,
        issued_qty: iss.quantity,
        wastage_qty: iss.wastage_qty,
        fifo_rate_npr: iss.unit_rate,
        total_cost_npr: iss.total_cost,
      },
    ];
    const safeFile = `issue_${iss.issue_number.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    if (format === 'excel') {
      exportVoucherToExcel(`Production Issue — ${iss.issue_number}`, headerFields, lineItems, safeFile);
    } else {
      exportVoucherToPdf(`Production Issue — ${iss.issue_number}`, headerFields, lineItems, safeFile);
    }
  };

  const exportReceiptVoucher = (p: ProductionOrderRow, rec: ProductionReceiptLine, format: 'excel' | 'pdf') => {
    const headerFields = [
      { label: 'Receipt Voucher #', value: rec.receipt_number },
      { label: 'Production Order #', value: p.prod_order_number },
      { label: 'Receipt Date', value: formatDate(rec.receipt_date) },
      { label: 'Target Warehouse', value: rec.warehouse_name },
      { label: 'Batch Number', value: rec.batch_number || p.batch_number },
      { label: 'Finished Product', value: `${rec.item_code} — ${rec.item_name}` },
      { label: 'Produced Qty', value: `${formatNumber(rec.produced_qty)} ${p.unit_symbol}` },
      { label: 'Rejected / Wastage', value: `${formatNumber(rec.rejected_qty)} / ${formatNumber(rec.wastage_qty)}` },
      { label: 'Material Issue Cost', value: formatCurrency(rec.material_issue_cost || 0) },
      { label: 'Overhead / Unit', value: formatCurrency(rec.overhead_cost_per_unit || 0) },
      { label: 'Final Unit Cost', value: formatCurrency(rec.unit_cost) },
      { label: 'Total Receipt Value', value: formatCurrency(rec.total_cost) },
    ];
    const lineItems = [
      {
        component: 'Packing Cost / Unit',
        rate_npr: rec.packing_cost_per_unit || 0,
        qty: rec.produced_qty,
        total_npr: (rec.packing_cost_per_unit || 0) * rec.produced_qty,
      },
      {
        component: 'Machine Electricity / Unit',
        rate_npr: rec.electricity_cost_per_unit || 0,
        qty: rec.produced_qty,
        total_npr: (rec.electricity_cost_per_unit || 0) * rec.produced_qty,
      },
      {
        component: 'Transportation / Unit',
        rate_npr: rec.transport_cost_per_unit || 0,
        qty: rec.produced_qty,
        total_npr: (rec.transport_cost_per_unit || 0) * rec.produced_qty,
      },
    ];
    const safeFile = `receipt_${rec.receipt_number.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    if (format === 'excel') {
      exportVoucherToExcel(`Production Receipt — ${rec.receipt_number}`, headerFields, lineItems, safeFile);
    } else {
      exportVoucherToPdf(`Production Receipt — ${rec.receipt_number}`, headerFields, lineItems, safeFile);
    }
  };

  const columns: ColumnDef<ProductionOrderRow>[] = [
    {
      key: 'number',
      header: 'Order / Batch / Vouchers',
      sortable: true,
      sortValue: (p) => p.prod_order_number,
      render: (p) => (
        <div className="space-y-0.5">
          <span className="block font-mono text-xs font-semibold text-slate-900 dark:text-white">{p.prod_order_number}</span>
          <span className="block font-mono text-[11px] text-slate-500 dark:text-[#e2ebe6]">Batch: {p.batch_number}</span>
          {(p.issues || []).length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {(p.issues || []).map((iss) => (
                <button
                  key={iss.id}
                  type="button"
                  onClick={() => exportIssueVoucher(p, iss, 'pdf')}
                  title={`Download ${iss.issue_number} PDF`}
                  className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/45 dark:text-green-300"
                >
                  {iss.issue_number}
                </button>
              ))}
            </div>
          )}
          {(p.receipts || []).length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {(p.receipts || []).map((rec) => (
                <button
                  key={rec.id}
                  type="button"
                  onClick={() => exportReceiptVoucher(p, rec, 'pdf')}
                  title={`Download ${rec.receipt_number} PDF`}
                  className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/45 dark:text-green-300"
                >
                  {rec.receipt_number}
                </button>
              ))}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'item',
      header: 'Finished Product & BOM',
      render: (p) => (
        <div>
          <span className="block font-medium text-slate-900 dark:text-white">{p.item_code} — {p.item_name}</span>
          <span className="block text-xs text-slate-500 dark:text-[#e2ebe6]">{p.bom_code} · {formatDate(p.planned_date)}</span>
        </div>
      ),
    },
    {
      key: 'qty',
      header: 'Planned / Produced / Rej',
      align: 'right',
      render: (p) => (
        <div className="text-right font-mono text-xs">
          <span className="block text-slate-700 dark:text-[#f1f5f3]">Plan: {formatNumber(p.planned_qty)} {p.unit_symbol}</span>
          <span className="block font-semibold text-emerald-700 dark:text-green-300">
            Prod: {formatNumber(p.produced_qty)} (Rej: {formatNumber(p.rejected_qty)})
          </span>
        </div>
      ),
    },
    {
      key: 'cost',
      header: 'Efficiency & Cost',
      align: 'right',
      render: (p) => (
        <div className="text-right font-mono text-xs">
          <span className="block text-slate-900 font-semibold dark:text-white">{formatCurrency(p.total_production_cost)}</span>
          <span className="block text-slate-500 dark:text-[#e2ebe6]">Eff: {formatNumber(p.efficiency_pct)}% · Waste: {formatNumber(p.wastage_qty)}</span>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (p) => <StatusBadge status={p.status} />,
    },
    {
      key: 'actions',
      header: 'Voucher / Execution',
      align: 'right',
      render: (p) => (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => exportOrderVoucher(p, 'excel')}
            title="Export Production Voucher (Excel)"
            className="rounded border border-emerald-200 bg-emerald-50 p-1.5 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => exportOrderVoucher(p, 'pdf')}
            title="Export Production Voucher (PDF)"
            className="rounded border border-red-200 bg-red-50 p-1.5 text-red-700 hover:bg-red-100 dark:border-red-800/70 dark:bg-red-950/40 dark:text-red-300"
          >
            <FileText className="h-3.5 w-3.5" />
          </button>
          {hasPermission('PRODUCTION_MANAGE') && p.status === 'Planned' && (
            <button
              type="button"
              onClick={() => openIssueModal(p)}
              className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
            >
              <ArrowUpFromLine className="h-3.5 w-3.5" /> Issue
            </button>
          )}
          {hasPermission('PRODUCTION_MANAGE') && (p.status === 'Planned' || p.status === 'Materials Issued') && (
            <button
              type="button"
              onClick={() => openReceiptModal(p)}
              className="inline-flex items-center gap-1 rounded bg-[#0d2b22] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600"
            >
              <ArrowDownToLine className="h-3.5 w-3.5 text-emerald-400" /> Receive FG
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Production Planning & Process Execution"
        description="Plan BOM-driven manufacturing batches, issue raw materials (auto-deduct), and receive finished goods (auto-credit)."
        actions={
          hasPermission('PRODUCTION_MANAGE') && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" />
              New Production Order
            </button>
          )
        }
      />

      <DataTable
        data={rows}
        columns={columns}
        rowKey={(p) => p.id}
        loading={loading}
        searchPlaceholder="Search order #, batch, item..."
        dateFilter={{ getDate: (p) => p.planned_date, label: 'Planned' }}
        exportConfig={{
          fileName: 'production_orders',
          title: 'Production Orders',
          sheetName: 'Production',
          mapRow: (p) => ({
            'Order #': p.prod_order_number,
            Batch: p.batch_number,
            BOM: p.bom_code,
            'Item Code': p.item_code,
            'Item Name': p.item_name,
            'Planned Date': formatDate(p.planned_date),
            'Planned Qty': p.planned_qty,
            'Produced Qty': p.produced_qty,
            'Rejected Qty': p.rejected_qty,
            'Wastage Qty': p.wastage_qty,
            'Efficiency %': p.efficiency_pct,
            'Total Cost (NPR)': p.total_production_cost,
            Status: p.status,
          }),
        }}
      />

      {/* Plan Production Order Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Plan Production Order">
        <form onSubmit={handlePlan} className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Select Bill of Materials (BOM)</label>
            <select required value={planForm.bomId} onChange={(e) => setPlanForm({ ...planForm, bomId: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]">
              <option value="">Choose BOM...</option>
              {boms.map((b) => (
                <option key={b.id} value={b.id}>{b.bom_code} — {b.bom_name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Target Finished Goods Warehouse</label>
            <select required value={planForm.warehouseId} onChange={(e) => setPlanForm({ ...planForm, warehouseId: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]">
              {master?.warehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Planned Date</label>
            <input type="date" required value={planForm.plannedDate} onChange={(e) => setPlanForm({ ...planForm, plannedDate: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Planned Output Qty</label>
            <input type="number" min="1" step="any" required value={planForm.plannedQty} onChange={(e) => setPlanForm({ ...planForm, plannedQty: Number(e.target.value) })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Batch Number</label>
            <input type="text" required value={planForm.batchNumber} onChange={(e) => setPlanForm({ ...planForm, batchNumber: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]">Cancel</button>
            <button type="submit" className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white dark:bg-emerald-700">Plan Order</button>
          </div>
        </form>
      </Modal>

      {/* Material Issue Modal */}
      <Modal
        open={Boolean(issueOrder)}
        onClose={() => setIssueOrder(null)}
        title={issueOrder ? `Production Issue — ${issueOrder.prod_order_number}` : ''}
        subtitle="Rates auto-refresh with each item's current FIFO value during production and can be edited manually."
        maxWidthClass="max-w-4xl"
      >
        {issueOrder && (
          <form onSubmit={handleIssue} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#0f241d] dark:text-white">Issue Date</label>
                <input
                  type="date"
                  required
                  value={issueForm.issueDate}
                  onChange={(e) => setIssueForm({ ...issueForm, issueDate: e.target.value })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#2a5445] dark:bg-[#0b1b15] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#0f241d] dark:text-white">Source Warehouse</label>
                <select
                  required
                  value={issueForm.sourceWarehouseId}
                  onChange={(e) => setIssueForm({ ...issueForm, sourceWarehouseId: e.target.value })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#2a5445] dark:bg-[#0b1b15] dark:text-white"
                >
                  {master?.warehouses.map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-[#d8e2dc] dark:border-[#234a3c]">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-xs">
                  <thead>
                    <tr className="border-b border-[#d8e2dc] bg-[#edf3ef] text-[#284035] dark:border-[#244d3e] dark:bg-[#142d24] dark:text-white">
                      <th className="px-3 py-2 text-left font-bold">Input Item</th>
                      <th className="w-[95px] px-2 py-2 text-right font-bold">Qty</th>
                      <th className="w-[90px] px-2 py-2 text-right font-bold">Wastage</th>
                      <th className="w-[165px] px-2 py-2 text-right font-bold">Current Rate (FIFO)</th>
                      <th className="w-[115px] px-3 py-2 text-right font-bold">Est. Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef3f0] dark:divide-[#1a382d]">
                    {issueForm.items.map((it, idx) => (
                      <tr key={it.itemId} className="bg-white dark:bg-[#0f221b]">
                        <td className="px-3 py-2 font-medium text-[#0f241d] dark:text-white">{it.itemLabel}</td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min="0.0001"
                            step="any"
                            value={it.quantity}
                            onChange={(e) => {
                              const copy = [...issueForm.items];
                              copy[idx] = { ...copy[idx], quantity: Number(e.target.value) };
                              setIssueForm({ ...issueForm, items: copy });
                            }}
                            className="w-full rounded border border-[#d8e2dc] px-2 py-1.5 text-right font-mono tabular-nums dark:border-[#2a5445] dark:bg-[#0b1b15] dark:text-white"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            placeholder="Wastage"
                            value={it.wastageQty}
                            onChange={(e) => {
                              const copy = [...issueForm.items];
                              copy[idx] = { ...copy[idx], wastageQty: Number(e.target.value) };
                              setIssueForm({ ...issueForm, items: copy });
                            }}
                            className="w-full rounded border border-[#d8e2dc] px-2 py-1.5 text-right font-mono tabular-nums dark:border-[#2a5445] dark:bg-[#0b1b15] dark:text-white"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex flex-col items-end gap-0.5">
                            <div className="flex w-full items-center gap-1">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={it.unitRate}
                                onChange={(e) => {
                                  const copy = [...issueForm.items];
                                  copy[idx] = {
                                    ...copy[idx],
                                    unitRate: Number(e.target.value),
                                    rateSource: 'MANUAL',
                                  };
                                  setIssueForm({ ...issueForm, items: copy });
                                }}
                                className="w-full rounded border border-[#d8e2dc] px-2 py-1.5 text-right font-mono tabular-nums dark:border-[#2a5445] dark:bg-[#0b1b15] dark:text-white"
                              />
                              {it.rateSource === 'MANUAL' && (
                                <button
                                  type="button"
                                  title={`Reset to live FIFO rate (${formatNumber(it.liveFifoRate)})`}
                                  onClick={() => {
                                    const copy = [...issueForm.items];
                                    copy[idx] = {
                                      ...copy[idx],
                                      unitRate: it.liveFifoRate,
                                      rateSource: 'FIFO',
                                    };
                                    setIssueForm({ ...issueForm, items: copy });
                                  }}
                                  className="shrink-0 rounded border border-emerald-300 bg-emerald-50 p-1 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-green-300"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                            <span
                              className={`text-[9px] font-bold uppercase tracking-wide ${
                                it.rateSource === 'MANUAL'
                                  ? 'text-amber-700 dark:text-orange-300'
                                  : 'text-emerald-700 dark:text-green-300'
                              }`}
                            >
                              {it.rateSource === 'MANUAL' ? 'Manual override' : 'Live FIFO'}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-[#0f241d] dark:text-green-300 whitespace-nowrap">
                          {formatNumber((Number(it.quantity) || 0) * (Number(it.unitRate) || 0))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="border-t border-[#d8e2dc] bg-[#f4f7f5] px-4 py-2 text-right font-mono text-xs font-bold text-[#0f241d] dark:border-[#1f4236] dark:bg-[#142d24] dark:text-white">
                Est. Total Issue Cost:{' '}
                {formatCurrency(
                  issueForm.items.reduce((sum, it) => sum + (Number(it.quantity) || 0) * (Number(it.unitRate) || 0), 0)
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setIssueOrder(null)}
                className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-[#0f241d] dark:border-[#2a5445] dark:text-white"
              >
                Cancel
              </button>
              <button type="submit" className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white dark:bg-emerald-700">
                Confirm Material Issue
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Finished Goods Receipt Modal */}
      <Modal
        open={Boolean(receiptOrder)}
        onClose={() => setReceiptOrder(null)}
        title={receiptOrder ? `Production Receipt — ${receiptOrder.prod_order_number}` : ''}
        subtitle="Record finished output, rejections, and wastage; stock will be credited atomically."
      >
        {receiptOrder && (
          <form onSubmit={handleReceipt} className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Receipt Date</label>
              <input type="date" required value={receiptForm.receiptDate} onChange={(e) => setReceiptForm({ ...receiptForm, receiptDate: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Target Warehouse</label>
              <select required value={receiptForm.targetWarehouseId} onChange={(e) => setReceiptForm({ ...receiptForm, targetWarehouseId: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]">
                {master?.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Produced Good Qty</label>
              <input type="number" min="1" step="any" required value={receiptForm.producedQty} onChange={(e) => setReceiptForm({ ...receiptForm, producedQty: Number(e.target.value) })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Rejected Qty</label>
              <input type="number" min="0" step="any" value={receiptForm.rejectedQty} onChange={(e) => setReceiptForm({ ...receiptForm, rejectedQty: Number(e.target.value) })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Process Wastage</label>
              <input type="number" min="0" step="any" value={receiptForm.wastageQty} onChange={(e) => setReceiptForm({ ...receiptForm, wastageQty: Number(e.target.value) })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Batch Number</label>
              <input type="text" required value={receiptForm.batchNumber} onChange={(e) => setReceiptForm({ ...receiptForm, batchNumber: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>

            <div className="sm:col-span-2 rounded-lg border border-[#d8e2dc] bg-[#edf3ef] p-3.5 space-y-3 dark:border-[#244d3e] dark:bg-[#142d24]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-[#0f241d] dark:text-white">
                  Direct Overhead Cost per Base Unit ({receiptOrder.unit_symbol})
                </p>
                {Number(receiptOrder.bom_overhead_per_unit || 0) > 0 && (
                  <span className="text-[11px] font-mono font-semibold text-amber-900 dark:text-orange-300">
                    BOM Saved Overhead: {formatCurrency(Number(receiptOrder.bom_overhead_per_unit || 0))} / {receiptOrder.unit_symbol}
                  </span>
                )}
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#3b5246] dark:text-[#e2ebe6]">Packing / Direct OH per Unit</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={receiptForm.packingCostPerUnit}
                    onChange={(e) => setReceiptForm({ ...receiptForm, packingCostPerUnit: Number(e.target.value) })}
                    className="w-full rounded-lg border border-[#d8e2dc] bg-white px-2.5 py-1.5 text-sm tabular-nums dark:border-[#2a5445] dark:bg-[#0b1b15] dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#3b5246] dark:text-[#e2ebe6]">Machine Electricity / Unit</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={receiptForm.electricityCostPerUnit}
                    onChange={(e) => setReceiptForm({ ...receiptForm, electricityCostPerUnit: Number(e.target.value) })}
                    className="w-full rounded-lg border border-[#d8e2dc] bg-white px-2.5 py-1.5 text-sm tabular-nums dark:border-[#2a5445] dark:bg-[#0b1b15] dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#3b5246] dark:text-[#e2ebe6]">Transportation / Unit</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={receiptForm.transportCostPerUnit}
                    onChange={(e) => setReceiptForm({ ...receiptForm, transportCostPerUnit: Number(e.target.value) })}
                    className="w-full rounded-lg border border-[#d8e2dc] bg-white px-2.5 py-1.5 text-sm tabular-nums dark:border-[#2a5445] dark:bg-[#0b1b15] dark:text-white"
                  />
                </div>
              </div>
              {(() => {
                const qty = Math.max(0, Number(receiptForm.producedQty || 0));
                const safeQty = Math.max(1, qty);
                const matTotal = Number(receiptOrder.total_production_cost || 0);
                const matPerUnit = matTotal / safeQty;
                const overheadPerUnit =
                  Number(receiptForm.packingCostPerUnit || 0) +
                  Number(receiptForm.electricityCostPerUnit || 0) +
                  Number(receiptForm.transportCostPerUnit || 0);
                const totalOverhead = overheadPerUnit * qty;
                const unitRate = matPerUnit + overheadPerUnit;
                const overallValue = matTotal + totalOverhead;
                return (
                  <div className="space-y-1 border-t border-[#c6d6cd] pt-2 text-[11px] font-mono dark:border-[#2a5445]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[#3b5246] dark:text-[#e2ebe6]">
                        Material/Unit: {formatCurrency(matPerUnit)} + Overhead/Unit: {formatCurrency(overheadPerUnit)}
                      </span>
                      <span className="font-bold text-[#0f241d] dark:text-white">
                        Final Rate: {formatCurrency(unitRate)} / {receiptOrder.unit_symbol}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-amber-900 dark:text-orange-300">
                        Total Direct Overhead: {formatCurrency(totalOverhead)} ({formatNumber(qty)} {receiptOrder.unit_symbol})
                      </span>
                      <span className="text-xs font-bold text-emerald-800 dark:text-green-300">
                        Overall Value: {formatCurrency(overallValue)}
                      </span>
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="sm:col-span-2 flex justify-end gap-2.5 pt-2">
              <button type="button" onClick={() => setReceiptOrder(null)} className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]">Cancel</button>
              <button type="submit" className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">Complete & Receive Stock</button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
