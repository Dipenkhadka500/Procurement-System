import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, FileSpreadsheet, FileText, X, RotateCcw, Pencil, Lock } from 'lucide-react';
import { apiGet, apiPatch, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { Modal } from '../../components/ui/Modal';
import { SearchableItemSelect, type ItemFifoRateInfo } from '../../components/ui/SearchableItemSelect';
import {
  exportRowsToExcel,
  exportRowsToPdf,
  exportVoucherToExcel,
  exportVoucherToPdf,
  formatCurrency,
  formatDate,
  formatNumber,
} from '../../utils/formatters';

interface BomLine {
  id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  unit_symbol: string;
  quantity: number;
  rate: number;
  amount: number;
  spec_width?: string | null;
  spec_length?: string | null;
  spec_gsm?: string | null;
  rate_source?: 'FIFO' | 'MANUAL' | null;
  overhead_per_unit?: number | null;
  actual_qty?: number | null;
}

interface BomRecord {
  id: string;
  bom_code: string;
  bom_type?: 'WIP' | 'FG';
  bom_name: string;
  finished_item_id: string;
  finished_item_code: string;
  finished_item_name: string;
  output_quantity: number;
  total_input_cost: number;
  total_overhead_cost?: number;
  total_actual_output_qty?: number;
  total_output_value: number;
  notes?: string;
  created_at?: string;
  updated_at?: string;
  inputs: BomLine[];
  outputs: BomLine[];
}

interface InputDraft {
  itemId: string;
  specWidth: string;
  specLength: string;
  specGsm: string;
  quantity: number;
  rate: number;
  rateSource: 'FIFO' | 'MANUAL';
}

interface OutputDraft {
  itemId: string;
  quantity: number;
  actualQty: number;
  actualQtyTouched: boolean;
  rate: number;
  overheadPerUnit: number;
  rateSource: 'FIFO' | 'MANUAL';
}

const emptyInputDraft = (): InputDraft => ({
  itemId: '',
  specWidth: '',
  specLength: '',
  specGsm: '',
  quantity: 1,
  rate: 0,
  rateSource: 'FIFO',
});

const emptyOutputDraft = (): OutputDraft => ({
  itemId: '',
  quantity: 1,
  actualQty: 1,
  actualQtyTouched: false,
  rate: 0,
  overheadPerUnit: 0,
  rateSource: 'FIFO',
});

const FIFO_SOURCE_TOOLTIP: Record<ItemFifoRateInfo['source'], string> = {
  FIFO_LAYER: 'Oldest remaining FIFO inventory layer',
  LAST_GRN: 'Latest GRN receipt rate (no active FIFO layer)',
  OPENING: 'Opening stock rate',
  STANDARD: 'Item master standard rate (fallback)',
};

function computeOutputLineNumbers(line: {
  quantity: number;
  actual_qty?: number | null;
  rate: number;
  overhead_per_unit?: number | null;
}) {
  const actualQty =
    line.actual_qty !== undefined && line.actual_qty !== null && Number(line.actual_qty) > 0
      ? Number(line.actual_qty)
      : Number(line.quantity || 0);
  const overheadPerUnit = Math.max(0, Number(line.overhead_per_unit || 0));
  const rate = Number(line.rate || 0);
  const baseValue = actualQty * rate;
  const overheadCost = actualQty * overheadPerUnit;
  const overallValue = baseValue + overheadCost;
  return { actualQty, overheadPerUnit, baseValue, overheadCost, overallValue };
}

export const BomPage: React.FC = () => {
  const { master, hasPermission } = useAuth();
  const { notifySuccess, notifyError } = useNotification();
  const [boms, setBoms] = useState<BomRecord[]>([]);
  const [fifoRates, setFifoRates] = useState<Record<string, ItemFifoRateInfo>>({});
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingBom, setEditingBom] = useState<BomRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [bomType, setBomType] = useState<'WIP' | 'FG'>('FG');
  const [nextBomVoucher, setNextBomVoucher] = useState('Routine-0001');
  const [bomName, setBomName] = useState('');
  const [finishedItemId, setFinishedItemId] = useState('');
  const [notes, setNotes] = useState('');
  const [inputs, setInputs] = useState<InputDraft[]>([emptyInputDraft()]);
  const [outputs, setOutputs] = useState<OutputDraft[]>([emptyOutputDraft()]);

  const items = useMemo(() => master?.items || [], [master?.items]);
  const itemById = useMemo(() => {
    const map = new Map<string, (typeof items)[number]>();
    for (const it of items) map.set(it.id, it);
    return map;
  }, [items]);

  const getDefaultFifoRate = useCallback(
    (itemId: string): number => {
      const info = fifoRates[itemId];
      if (info && info.fifoRate >= 0) return info.fifoRate;
      const item = itemById.get(itemId);
      return Number(item?.standard_rate || 0);
    },
    [fifoRates, itemById]
  );

  const getRateHint = useCallback(
    (itemId: string): string => {
      const info = fifoRates[itemId];
      if (!info) return 'Standard rate fallback';
      const batch = info.batchNumber ? ` · Batch ${info.batchNumber}` : '';
      const date = info.layerDate ? ` · ${info.layerDate}` : '';
      return `${FIFO_SOURCE_TOOLTIP[info.source]}${batch}${date}`;
    },
    [fifoRates]
  );

  const fetchNextBomCode = useCallback(async (type: 'WIP' | 'FG') => {
    try {
      const res = await apiGet<{ code: string }>(`/next-code/${type === 'WIP' ? 'bom_wip' : 'bom_fg'}`);
      if (res?.code) setNextBomVoucher(res.code);
    } catch {
      setNextBomVoucher(type === 'WIP' ? 'Routine-WIP-0001' : 'Routine-0001');
    }
  }, []);

  const fetchFifoRates = useCallback(async () => {
    try {
      const rateMap = await apiGet<Record<string, ItemFifoRateInfo>>('/bom/item-fifo-rates');
      if (rateMap && typeof rateMap === 'object') {
        setFifoRates(rateMap);
      }
    } catch {
      // Gracefully keep existing rateMap / item master standard_rate fallback
    }
  }, []);

  const openNewBomModal = () => {
    setEditingBom(null);
    setBomType('FG');
    fetchNextBomCode('FG');
    fetchFifoRates();
    setInputs([emptyInputDraft()]);
    setOutputs([emptyOutputDraft()]);
    setBomName('');
    setFinishedItemId('');
    setNotes('');
    setModalOpen(true);
  };

  // Load the BOM's exact saved snapshot — NEVER auto-overwrite saved rates/specs with live FIFO rates
  const openEditBomModal = (b: BomRecord) => {
    setEditingBom(b);
    setBomType(b.bom_type === 'WIP' ? 'WIP' : 'FG');
    setNextBomVoucher(b.bom_code);
    setBomName(b.bom_name);
    setFinishedItemId(b.finished_item_id);
    setNotes(b.notes || '');
    setInputs(
      b.inputs.length > 0
        ? b.inputs.map((inp) => ({
            itemId: inp.item_id,
            specWidth: inp.spec_width || '',
            specLength: inp.spec_length || '',
            specGsm: inp.spec_gsm || '',
            quantity: Number(inp.quantity),
            rate: Number(inp.rate),
            rateSource: inp.rate_source === 'MANUAL' ? 'MANUAL' : 'FIFO',
          }))
        : [emptyInputDraft()]
    );
    setOutputs(
      b.outputs.length > 0
        ? b.outputs.map((out) => {
            const actual =
              out.actual_qty !== undefined && out.actual_qty !== null && Number(out.actual_qty) > 0
                ? Number(out.actual_qty)
                : Number(out.quantity);
            return {
              itemId: out.item_id,
              quantity: Number(out.quantity),
              actualQty: actual,
              actualQtyTouched: actual !== Number(out.quantity),
              rate: Number(out.rate),
              overheadPerUnit: Number(out.overhead_per_unit || 0),
              rateSource: out.rate_source === 'MANUAL' ? 'MANUAL' : 'FIFO',
            };
          })
        : [emptyOutputDraft()]
    );
    // Refresh rate lookup purely for dropdown preview / manual refresh button — saved values stay untouched
    fetchFifoRates();
    setModalOpen(true);
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [bomData, rateMap] = await Promise.all([
        apiGet<BomRecord[]>('/bom'),
        apiGet<Record<string, ItemFifoRateInfo>>('/bom/item-fifo-rates').catch(() => ({})),
      ]);
      setBoms(bomData);
      setFifoRates(rateMap || {});
    } catch (err) {
      notifyError('Failed to load BOMs', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredBoms = useMemo(() => {
    if (!dateFrom && !dateTo) return boms;
    return boms.filter((b) => {
      const d = (b.created_at || '').slice(0, 10);
      if (!d) return false;
      if (dateFrom && d < dateFrom) return false;
      if (dateTo && d > dateTo) return false;
      return true;
    });
  }, [boms, dateFrom, dateTo]);

  const buildExportRows = () =>
    filteredBoms.map((b) => {
      const outTotals = b.outputs.reduce(
        (acc, o) => {
          const calc = computeOutputLineNumbers(o);
          return {
            actualQty: acc.actualQty + calc.actualQty,
            overhead: acc.overhead + calc.overheadCost,
            overall: acc.overall + calc.overallValue,
          };
        },
        { actualQty: 0, overhead: 0, overall: 0 }
      );
      return {
        'BOM Code': b.bom_code,
        'BOM Name': b.bom_name,
        'Primary Output': `${b.finished_item_code} — ${b.finished_item_name}`,
        'Actual Prod. Qty': Number(outTotals.actualQty.toFixed(4)),
        'Input Lines': b.inputs
          .map((i) => {
            const spec = [
              i.spec_width && `W:${i.spec_width}`,
              i.spec_length && `L:${i.spec_length}`,
              i.spec_gsm && `GSM:${i.spec_gsm}`,
            ]
              .filter(Boolean)
              .join('/');
            return `${i.item_code}(${i.quantity}${spec ? `, ${spec}` : ''})`;
          })
          .join(', '),
        'Total Input Cost (NPR)': b.total_input_cost,
        'Total Direct Overhead (NPR)': Number(outTotals.overhead.toFixed(4)),
        'Overall Output Value (NPR)': Number(outTotals.overall.toFixed(4)),
        Created: formatDate(b.created_at),
      };
    });

  const totalInputAmt = inputs.reduce((a, b) => a + (Number(b.quantity) || 0) * (Number(b.rate) || 0), 0);
  const outputTotals = outputs.reduce(
    (acc, o) => {
      const effQty = Number(o.actualQty) > 0 ? Number(o.actualQty) : Number(o.quantity) || 0;
      const base = effQty * (Number(o.rate) || 0);
      const overhead = effQty * Math.max(0, Number(o.overheadPerUnit) || 0);
      return {
        actualQty: acc.actualQty + effQty,
        baseValue: acc.baseValue + base,
        overheadCost: acc.overheadCost + overhead,
        overallValue: acc.overallValue + base + overhead,
      };
    },
    { actualQty: 0, baseValue: 0, overheadCost: 0, overallValue: 0 }
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const validIn = inputs.filter((i) => i.itemId && Number(i.quantity) > 0);
    const validOut = outputs.filter((o) => o.itemId && Number(o.quantity) > 0);
    if (!bomName.trim() || !finishedItemId || validIn.length === 0 || validOut.length === 0) {
      notifyError('Validation', 'Provide unique BOM name, primary output item, and at least one valid input & output item');
      return;
    }

    const payload = {
      bomType,
      bomName: bomName.trim(),
      finishedItemId,
      notes,
      inputs: validIn.map((inp) => ({
        itemId: inp.itemId,
        specWidth: inp.specWidth.trim() || null,
        specLength: inp.specLength.trim() || null,
        specGsm: inp.specGsm.trim() || null,
        quantity: Number(inp.quantity),
        rate: Number(inp.rate),
        rateSource: inp.rateSource,
      })),
      outputs: validOut.map((out) => ({
        itemId: out.itemId,
        quantity: Number(out.quantity),
        actualQty: Number(out.actualQty) > 0 ? Number(out.actualQty) : Number(out.quantity),
        rate: Number(out.rate),
        overheadPerUnit: Math.max(0, Number(out.overheadPerUnit) || 0),
        rateSource: out.rateSource,
      })),
    };

    setSaving(true);
    try {
      if (editingBom) {
        const res = await apiPatch<{ bomCode: string }>(`/bom/${editingBom.id}`, payload);
        notifySuccess('BOM Updated', `${res.data.bomCode || editingBom.bom_code} saved (${bomName.trim()})`);
      } else {
        const res = await apiPost<{ bomCode: string }>('/bom', payload);
        notifySuccess('BOM Created', `${res.data.bomCode} (${bomType}): ${bomName.trim()}`);
      }
      setModalOpen(false);
      setEditingBom(null);
      setBomName('');
      setNotes('');
      loadData();
    } catch (err) {
      notifyError('Failed to save BOM', err instanceof Error ? err.message : '');
    } finally {
      setSaving(false);
    }
  };

  const exportSingleBom = (b: BomRecord, format: 'excel' | 'pdf') => {
    const outSummary = b.outputs.reduce(
      (acc, o) => {
        const c = computeOutputLineNumbers(o);
        return {
          actualQty: acc.actualQty + c.actualQty,
          overhead: acc.overhead + c.overheadCost,
          overall: acc.overall + c.overallValue,
        };
      },
      { actualQty: 0, overhead: 0, overall: 0 }
    );
    const headers = [
      { label: 'BOM Voucher No.', value: b.bom_code },
      { label: 'BOM Type', value: b.bom_type || 'FG' },
      { label: 'BOM Name', value: b.bom_name },
      { label: 'Primary Output Item', value: `${b.finished_item_code} — ${b.finished_item_name}` },
      { label: 'Total Input Cost', value: formatCurrency(b.total_input_cost) },
      { label: 'Actual Production Qty', value: formatNumber(outSummary.actualQty) },
      { label: 'Total Direct Overhead', value: formatCurrency(outSummary.overhead) },
      { label: 'Overall Output Value', value: formatCurrency(outSummary.overall) },
      { label: 'Created Date', value: formatDate(b.created_at) },
      { label: 'Notes', value: b.notes || '—' },
    ];
    const lines = [
      ...b.inputs.map((i) => ({
        side: 'INPUT (ISSUE)',
        item_code: i.item_code,
        item_name: i.item_name,
        width: i.spec_width || '—',
        length: i.spec_length || '—',
        gsm: i.spec_gsm || '—',
        unit: i.unit_symbol,
        plan_qty: i.quantity,
        actual_qty: '—',
        rate: i.rate,
        overhead_unit: 0,
        overhead_total: 0,
        rate_source: i.rate_source || 'FIFO',
        overall_value: i.amount,
      })),
      ...b.outputs.map((o) => {
        const c = computeOutputLineNumbers(o);
        return {
          side: 'OUTPUT (RECEIPT)',
          item_code: o.item_code,
          item_name: o.item_name,
          width: '—',
          length: '—',
          gsm: '—',
          unit: o.unit_symbol,
          plan_qty: o.quantity,
          actual_qty: c.actualQty,
          rate: o.rate,
          overhead_unit: c.overheadPerUnit,
          overhead_total: Number(c.overheadCost.toFixed(4)),
          rate_source: o.rate_source || 'FIFO',
          overall_value: Number(c.overallValue.toFixed(4)),
        };
      }),
    ];
    const file = `bom_${b.bom_code}`;
    if (format === 'excel') exportVoucherToExcel(`Bill of Materials — ${b.bom_code}`, headers, lines, file);
    else exportVoucherToPdf(`Bill of Materials — ${b.bom_code}`, headers, lines, file);
  };

  return (
    <div>
      <PageHeader
        title="Bill of Materials (BOM)"
        description="Snapshot recipes with editable Width/Length/GSM specs, FIFO default rates, direct overhead per unit, and actual production value."
        actions={
          hasPermission('BOM_MANAGE') && (
            <button
              type="button"
              onClick={openNewBomModal}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" />
              New Bill of Materials
            </button>
          )
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#d8e2dc] bg-white px-4 py-2.5 dark:border-[#1f4236] dark:bg-[#0f221b]">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-[#0f241d] dark:text-white">Created:</span>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="rounded-lg border border-[#d8e2dc] bg-[#f4f7f5] px-2 py-1 text-xs text-[#0f241d] dark:border-[#2a5445] dark:bg-[#142d24] dark:text-white"
          />
          <span className="text-slate-500 dark:text-orange-300">to</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="rounded-lg border border-[#d8e2dc] bg-[#f4f7f5] px-2 py-1 text-xs text-[#0f241d] dark:border-[#2a5445] dark:bg-[#142d24] dark:text-white"
          />
          {(dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
              }}
              className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-orange-300 dark:hover:bg-[#1f4437] dark:hover:text-white"
              aria-label="Clear date filter"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={filteredBoms.length === 0}
            onClick={() => exportRowsToExcel(buildExportRows(), 'bill_of_materials', 'BOM')}
            className="inline-flex items-center gap-1 rounded-lg border border-[#d8e2dc] bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-40 dark:border-[#2a5445] dark:bg-[#142d24] dark:text-green-300 dark:hover:bg-emerald-950/60"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
          </button>
          <button
            type="button"
            disabled={filteredBoms.length === 0}
            onClick={() => exportRowsToPdf('Bill of Materials', buildExportRows(), 'bill_of_materials')}
            className="inline-flex items-center gap-1 rounded-lg border border-[#d8e2dc] bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-40 dark:border-[#2a5445] dark:bg-[#142d24] dark:text-red-300 dark:hover:bg-red-950/60"
          >
            <FileText className="h-3.5 w-3.5" /> PDF
          </button>
        </div>
      </div>

      {loading ? (
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-8 text-center text-sm text-slate-600 dark:border-[#1f4236] dark:bg-[#0f221b] dark:text-white">
          Loading Bill of Materials...
        </div>
      ) : filteredBoms.length === 0 ? (
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-8 text-center text-sm text-slate-600 dark:border-[#1f4236] dark:bg-[#0f221b] dark:text-white">
          No BOMs matched your filter. Create your first multi-input/output production BOM.
        </div>
      ) : (
        <div className="space-y-6">
          {filteredBoms.map((b) => {
            const cardOutSummary = b.outputs.reduce(
              (acc, o) => {
                const c = computeOutputLineNumbers(o);
                return {
                  actualQty: acc.actualQty + c.actualQty,
                  overheadCost: acc.overheadCost + c.overheadCost,
                  overallValue: acc.overallValue + c.overallValue,
                };
              },
              { actualQty: 0, overheadCost: 0, overallValue: 0 }
            );
            return (
              <div
                key={b.id}
                className="overflow-hidden rounded-xl border border-[#d8e2dc] bg-white dark:border-[#234a3c] dark:bg-[#0f221b]"
              >
                {/* Card Header — high-contrast readable surface in BOTH light & dark mode */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#d8e2dc] bg-[#edf3ef] px-5 py-3.5 dark:border-[#244d3e] dark:bg-[#142d24]">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#0d2b22] dark:text-green-300">
                        {b.bom_code}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${
                          b.bom_type === 'WIP'
                            ? 'bg-amber-200 text-amber-950 dark:bg-amber-900/70 dark:text-orange-200'
                            : 'bg-emerald-200 text-emerald-950 dark:bg-emerald-900/75 dark:text-green-200'
                        }`}
                      >
                        {b.bom_type === 'WIP' ? 'WIP' : 'FG'}
                      </span>
                      <span
                        title="Saved snapshot: specification and rate changes do not affect this BOM until you edit and save it again."
                        className="inline-flex items-center gap-1 rounded border border-[#c6d6cd] bg-white/80 px-1.5 py-0.5 text-[10px] font-semibold text-[#284035] dark:border-[#2b5747] dark:bg-[#0f221b] dark:text-orange-200"
                      >
                        <Lock className="h-2.5 w-2.5" /> Locked Snapshot
                      </span>
                    </div>
                    <h3 className="mt-0.5 text-base font-bold text-[#0f241d] dark:text-white">{b.bom_name}</h3>
                    <p className="text-xs font-medium text-[#3b5246] dark:text-[#e6f2ec]">
                      Primary Product:{' '}
                      <span className="font-mono font-semibold text-[#0d2b22] dark:text-green-300">
                        {b.finished_item_code}
                      </span>{' '}
                      — {b.finished_item_name}
                      {b.notes ? ` · ${b.notes}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-right font-mono text-xs">
                    <div>
                      <span className="block font-sans text-[11px] font-medium text-[#3b5246] dark:text-orange-200">
                        Total Input Cost
                      </span>
                      <span className="text-sm font-bold text-[#0f241d] dark:text-white">
                        {formatCurrency(b.total_input_cost)}
                      </span>
                    </div>
                    <div>
                      <span className="block font-sans text-[11px] font-medium text-[#3b5246] dark:text-orange-200">
                        Direct Overhead
                      </span>
                      <span className="text-sm font-bold text-amber-800 dark:text-orange-300">
                        {formatCurrency(cardOutSummary.overheadCost)}
                      </span>
                    </div>
                    <div>
                      <span className="block font-sans text-[11px] font-medium text-[#3b5246] dark:text-green-200">
                        Actual Prod. Qty
                      </span>
                      <span className="text-sm font-bold text-[#0f241d] dark:text-white">
                        {formatNumber(cardOutSummary.actualQty)}
                      </span>
                    </div>
                    <div>
                      <span className="block font-sans text-[11px] font-medium text-[#3b5246] dark:text-green-200">
                        Overall Output Value
                      </span>
                      <span className="text-sm font-bold text-emerald-800 dark:text-green-300">
                        {formatCurrency(cardOutSummary.overallValue)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {hasPermission('BOM_MANAGE') && (
                        <button
                          type="button"
                          onClick={() => openEditBomModal(b)}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-600 bg-[#0d2b22] px-2.5 py-1.5 font-sans text-xs font-semibold text-white hover:bg-[#164234] dark:bg-emerald-700 dark:hover:bg-emerald-600"
                        >
                          <Pencil className="h-3.5 w-3.5" /> Edit BOM
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => exportSingleBom(b, 'excel')}
                        title="Export BOM Voucher Excel"
                        className="rounded-lg border border-[#c6d6cd] bg-white p-1.5 text-emerald-800 hover:bg-emerald-50 dark:border-[#2a5445] dark:bg-[#0f221b] dark:text-green-300 dark:hover:bg-emerald-950/60"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => exportSingleBom(b, 'pdf')}
                        title="Export BOM Voucher PDF"
                        className="rounded-lg border border-[#c6d6cd] bg-white p-1.5 text-red-700 hover:bg-red-50 dark:border-[#2a5445] dark:bg-[#0f221b] dark:text-red-300 dark:hover:bg-red-950/60"
                      >
                        <FileText className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Stacked Full-Width Input & Output Tables */}
                <div className="divide-y divide-[#d8e2dc] dark:divide-[#1f4236]">
                  {/* INPUT ITEMS */}
                  <div>
                    <div className="flex items-center justify-between border-b border-[#d8e2dc] bg-[#f4f7f5] px-5 py-2 dark:border-[#1f4236] dark:bg-[#163329]">
                      <span className="text-xs font-bold uppercase tracking-wide text-[#0d2b22] dark:text-white">
                        Input Items — Production Issue / Consume
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-[#3b5246] dark:text-orange-200">
                        {b.inputs.length} {b.inputs.length === 1 ? 'item' : 'items'}
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[780px] text-xs">
                        <thead>
                          <tr className="border-b border-[#d8e2dc] bg-[#f8fbf9] text-[#284035] dark:border-[#234a3c] dark:bg-[#10261e] dark:text-white">
                            <th rowSpan={2} className="px-4 py-2 text-left font-bold">Item Code</th>
                            <th rowSpan={2} className="px-3 py-2 text-left font-bold">Item Name</th>
                            <th
                              colSpan={3}
                              className="border-x border-b border-[#d8e2dc] px-3 py-1.5 text-center font-bold text-[#0d2b22] dark:border-[#234a3c] dark:text-orange-300"
                            >
                              Specification
                            </th>
                            <th rowSpan={2} className="px-3 py-2 text-right font-bold">Saved Rate</th>
                            <th rowSpan={2} className="px-3 py-2 text-center font-bold">Unit</th>
                            <th rowSpan={2} className="px-3 py-2 text-right font-bold">Qty</th>
                            <th rowSpan={2} className="px-4 py-2 text-right font-bold">Amount</th>
                          </tr>
                          <tr className="border-b border-[#d8e2dc] bg-[#f4f7f5] text-[11px] font-semibold text-[#3b5246] dark:border-[#234a3c] dark:bg-[#132c23] dark:text-orange-200">
                            <th className="border-l border-[#d8e2dc] px-2.5 py-1.5 text-center dark:border-[#234a3c]">Width</th>
                            <th className="border-l border-[#e3ebe6] px-2.5 py-1.5 text-center dark:border-[#1f4236]">Length</th>
                            <th className="border-x border-[#d8e2dc] px-2.5 py-1.5 text-center dark:border-[#234a3c]">GSM</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#eef3f0] dark:divide-[#1a382d]">
                          {b.inputs.map((inp) => (
                            <tr key={inp.id} className="hover:bg-[#f7faf8] dark:hover:bg-[#142e24]">
                              <td className="px-4 py-2 font-mono font-bold text-[#0d2b22] dark:text-green-300 whitespace-nowrap">
                                {inp.item_code}
                              </td>
                              <td className="px-3 py-2 font-medium text-[#0f241d] dark:text-white">
                                {inp.item_name}
                              </td>
                              <td className="border-l border-[#eef3f0] px-2.5 py-2 text-center font-mono text-[#284035] dark:border-[#1f4236] dark:text-white">
                                {inp.spec_width || '—'}
                              </td>
                              <td className="border-l border-[#eef3f0] px-2.5 py-2 text-center font-mono text-[#284035] dark:border-[#1f4236] dark:text-white">
                                {inp.spec_length || '—'}
                              </td>
                              <td className="border-x border-[#eef3f0] px-2.5 py-2 text-center font-mono text-[#284035] dark:border-[#1f4236] dark:text-white">
                                {inp.spec_gsm || '—'}
                              </td>
                              <td className="px-3 py-2 text-right font-mono whitespace-nowrap">
                                <span className="font-medium text-[#0f241d] dark:text-white">
                                  {formatNumber(inp.rate)}
                                </span>
                                <span
                                  className={`ml-1.5 rounded px-1 py-0.5 text-[9px] font-bold uppercase ${
                                    inp.rate_source === 'MANUAL'
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/75 dark:text-orange-300'
                                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/75 dark:text-green-300'
                                  }`}
                                >
                                  {inp.rate_source === 'MANUAL' ? 'Manual' : 'FIFO'}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-center text-[#3b5246] dark:text-orange-200 whitespace-nowrap">
                                {inp.unit_symbol}
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-[#0f241d] dark:text-white whitespace-nowrap">
                                {formatNumber(inp.quantity)}
                              </td>
                              <td className="px-4 py-2 text-right font-mono font-bold text-[#0f241d] dark:text-white whitespace-nowrap">
                                {formatNumber(inp.amount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* OUTPUT ITEMS */}
                  <div>
                    <div className="flex items-center justify-between border-b border-[#d8e2dc] bg-emerald-50 px-5 py-2 dark:border-[#1f4236] dark:bg-emerald-950/50">
                      <span className="text-xs font-bold uppercase tracking-wide text-emerald-900 dark:text-green-300">
                        Output Items — Production Receipt, Direct Overhead &amp; Overall Value
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-emerald-800 dark:text-green-200">
                        {b.outputs.length} {b.outputs.length === 1 ? 'item' : 'items'}
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[820px] text-xs">
                        <thead>
                          <tr className="border-b border-[#d8e2dc] bg-[#f8fbf9] text-[#284035] dark:border-[#234a3c] dark:bg-[#10261e] dark:text-white">
                            <th className="px-4 py-2 text-left font-bold">Item Code</th>
                            <th className="px-3 py-2 text-left font-bold">Item Name</th>
                            <th className="px-2.5 py-2 text-center font-bold">Unit</th>
                            <th className="px-2.5 py-2 text-right font-bold">Plan Qty</th>
                            <th className="px-2.5 py-2 text-right font-bold text-[#0d2b22] dark:text-green-300">
                              Actual Prod. Qty
                            </th>
                            <th className="px-2.5 py-2 text-right font-bold">Rate</th>
                            <th className="px-2.5 py-2 text-right font-bold text-amber-900 dark:text-orange-300">
                              Overhead / Unit
                            </th>
                            <th className="px-2.5 py-2 text-right font-bold text-amber-900 dark:text-orange-300">
                              Overhead Cost
                            </th>
                            <th className="px-4 py-2 text-right font-bold text-emerald-900 dark:text-green-300">
                              Overall Value
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#eef3f0] dark:divide-[#1a382d]">
                          {b.outputs.map((out) => {
                            const c = computeOutputLineNumbers(out);
                            return (
                              <tr key={out.id} className="hover:bg-[#f7faf8] dark:hover:bg-[#142e24]">
                                <td className="px-4 py-2 font-mono font-bold text-[#0d2b22] dark:text-green-300 whitespace-nowrap">
                                  {out.item_code}
                                </td>
                                <td className="px-3 py-2 font-medium text-[#0f241d] dark:text-white">
                                  {out.item_name}
                                </td>
                                <td className="px-2.5 py-2 text-center text-[#3b5246] dark:text-orange-200 whitespace-nowrap">
                                  {out.unit_symbol}
                                </td>
                                <td className="px-2.5 py-2 text-right font-mono text-[#3b5246] dark:text-white whitespace-nowrap">
                                  {formatNumber(out.quantity)}
                                </td>
                                <td className="px-2.5 py-2 text-right font-mono font-bold text-[#0f241d] dark:text-green-300 whitespace-nowrap">
                                  {formatNumber(c.actualQty)}
                                </td>
                                <td className="px-2.5 py-2 text-right font-mono whitespace-nowrap">
                                  <span className="font-medium text-[#0f241d] dark:text-white">
                                    {formatNumber(out.rate)}
                                  </span>
                                  <span
                                    className={`ml-1.5 rounded px-1 py-0.5 text-[9px] font-bold uppercase ${
                                      out.rate_source === 'MANUAL'
                                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/75 dark:text-orange-300'
                                        : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/75 dark:text-green-300'
                                    }`}
                                  >
                                    {out.rate_source === 'MANUAL' ? 'Manual' : 'FIFO'}
                                  </span>
                                </td>
                                <td className="px-2.5 py-2 text-right font-mono text-amber-900 dark:text-orange-300 whitespace-nowrap">
                                  {formatNumber(c.overheadPerUnit)}
                                </td>
                                <td className="px-2.5 py-2 text-right font-mono font-semibold text-amber-900 dark:text-orange-300 whitespace-nowrap">
                                  {formatNumber(c.overheadCost)}
                                </td>
                                <td className="px-4 py-2 text-right font-mono font-bold text-emerald-800 dark:text-green-300 whitespace-nowrap">
                                  {formatNumber(c.overallValue)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr className="border-t border-[#d8e2dc] bg-[#f4f7f5] font-mono text-xs font-bold dark:border-[#234a3c] dark:bg-[#132c23]">
                            <td colSpan={4} className="px-4 py-2 text-right font-sans text-[#284035] dark:text-white">
                              Output Totals:
                            </td>
                            <td className="px-2.5 py-2 text-right text-[#0f241d] dark:text-green-300">
                              {formatNumber(cardOutSummary.actualQty)}
                            </td>
                            <td className="px-2.5 py-2" />
                            <td className="px-2.5 py-2" />
                            <td className="px-2.5 py-2 text-right text-amber-900 dark:text-orange-300">
                              {formatCurrency(cardOutSummary.overheadCost)}
                            </td>
                            <td className="px-4 py-2 text-right text-emerald-800 dark:text-green-300">
                              {formatCurrency(cardOutSummary.overallValue)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit BOM Modal */}
      <Modal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditingBom(null);
        }}
        title={editingBom ? `Edit Bill of Materials — ${editingBom.bom_code}` : 'Create Bill of Materials'}
        subtitle={
          editingBom
            ? 'Modify specifications, rates, direct overhead, or actual production qty. Saved BOM stays unchanged until you click Save Changes.'
            : 'Select items via search filter, enter Width / Length / GSM specs, and add direct overhead per base unit.'
        }
        maxWidthClass="max-w-7xl"
      >
        <form onSubmit={handleSave} className="space-y-5">
          {editingBom && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-orange-200">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>
                Loaded saved snapshot for <strong className="font-mono">{editingBom.bom_code}</strong>. External rate or
                specification changes do not affect this BOM unless you change values here and click{' '}
                <strong>Save Changes</strong>.
              </span>
            </div>
          )}

          {/* Step 1: BOM Voucher Type */}
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3.5 dark:border-emerald-800/70 dark:bg-emerald-950/45">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-[#0f241d] dark:text-white">
                  {editingBom ? 'BOM Voucher Classification' : 'Step 1: Select BOM Voucher Type'}
                </p>
                <p className="text-[11px] text-[#3b5246] dark:text-[#e2ebe6]">
                  {editingBom
                    ? 'Voucher number stays fixed when editing an existing BOM.'
                    : 'Choose Work-in-Progress (WIP) or Finished Goods (FG) — voucher number generates automatically.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBomType('WIP');
                    if (!editingBom) fetchNextBomCode('WIP');
                  }}
                  className={`rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    bomType === 'WIP'
                      ? 'border-amber-600 bg-amber-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-[#2b5747] dark:bg-[#0f221b] dark:text-white dark:hover:bg-[#19382d]'
                  }`}
                >
                  WIP (Routine-WIP-...)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBomType('FG');
                    if (!editingBom) fetchNextBomCode('FG');
                  }}
                  className={`rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    bomType === 'FG'
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-[#2b5747] dark:bg-[#0f221b] dark:text-white dark:hover:bg-[#19382d]'
                  }`}
                >
                  FG (Routine-...)
                </button>
                <span className="ml-1 rounded border border-[#c6d6cd] bg-white px-2.5 py-1.5 font-mono text-xs font-bold text-[#0d2b22] dark:border-[#2b5747] dark:bg-[#0f221b] dark:text-green-300">
                  {nextBomVoucher}
                </span>
              </div>
            </div>
          </div>

          {/* Step 2: Header fields */}
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#0f241d] dark:text-white">
                Unique BOM Name <span className="text-red-600 dark:text-red-400">*</span>
              </label>
              <input
                type="text"
                required
                value={bomName}
                onChange={(e) => setBomName(e.target.value)}
                className="w-full rounded-lg border border-[#cfdcd4] bg-white px-3 py-2 text-sm text-[#0f241d] dark:border-[#2a5445] dark:bg-[#0b1b15] dark:text-white"
                placeholder="e.g. Surgical Gloves 1000 Pair Batch"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#0f241d] dark:text-white">
                Primary Finished Item <span className="text-red-600 dark:text-red-400">*</span>
              </label>
              <SearchableItemSelect
                items={items}
                value={finishedItemId}
                fifoRates={fifoRates}
                placeholder="Search finished good..."
                className="py-2 text-sm"
                ariaLabel="Primary Finished Item"
                onChange={(itemId) => {
                  const it = itemById.get(itemId);
                  setFinishedItemId(itemId);
                  if (!editingBom && it && !bomName) setBomName(`${it.item_name} — Standard Batch`);
                  if (!editingBom && it && outputs.length === 1 && !outputs[0].itemId) {
                    setOutputs([
                      {
                        itemId: it.id,
                        quantity: 1000,
                        actualQty: 1000,
                        actualQtyTouched: false,
                        rate: getDefaultFifoRate(it.id),
                        overheadPerUnit: 0,
                        rateSource: 'FIFO',
                      },
                    ]);
                  }
                }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#0f241d] dark:text-white">Notes</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional production notes..."
                className="w-full rounded-lg border border-[#cfdcd4] bg-white px-3 py-2 text-sm text-[#0f241d] dark:border-[#2a5445] dark:bg-[#0b1b15] dark:text-white"
              />
            </div>
          </div>

          {/* INPUT ITEMS BUILDER */}
          <div className="overflow-hidden rounded-xl border border-[#d8e2dc] dark:border-[#234a3c]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#d8e2dc] bg-[#edf3ef] px-4 py-2.5 dark:border-[#244d3e] dark:bg-[#142d24]">
              <div>
                <span className="text-xs font-bold uppercase tracking-wide text-[#0d2b22] dark:text-white">
                  Input Items (Production Issue)
                </span>
                <span className="ml-2 text-[11px] font-medium text-[#3b5246] dark:text-orange-200">
                  Manually type Width, Length, GSM &amp; Rate (new items default to live FIFO value)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setInputs([...inputs, emptyInputDraft()])}
                className="inline-flex items-center gap-1 rounded-lg bg-[#0d2b22] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#164234] dark:bg-emerald-700 dark:hover:bg-emerald-600"
              >
                <Plus className="h-3.5 w-3.5" /> Add Input
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[1020px] text-xs">
                <thead>
                  <tr className="border-b border-[#d8e2dc] bg-[#f8fbf9] text-[#284035] dark:border-[#234a3c] dark:bg-[#10261e] dark:text-white">
                    <th rowSpan={2} className="w-[270px] px-3 py-2 text-left font-bold">
                      Item (Search Code / Name)
                    </th>
                    <th
                      colSpan={3}
                      className="border-x border-b border-[#d8e2dc] px-2 py-1.5 text-center font-bold text-[#0d2b22] dark:border-[#234a3c] dark:text-orange-300"
                    >
                      Specification (Editable)
                    </th>
                    <th rowSpan={2} className="w-[155px] px-2 py-2 text-right font-bold">
                      Rate (FIFO / Manual)
                    </th>
                    <th rowSpan={2} className="w-[62px] px-2 py-2 text-center font-bold">
                      Unit
                    </th>
                    <th rowSpan={2} className="w-[88px] px-2 py-2 text-right font-bold">
                      Qty
                    </th>
                    <th rowSpan={2} className="w-[110px] px-3 py-2 text-right font-bold">
                      Amount
                    </th>
                    <th rowSpan={2} className="w-[38px] px-2 py-2 text-center font-bold">
                      <span className="sr-only">Remove</span>
                    </th>
                  </tr>
                  <tr className="border-b border-[#d8e2dc] bg-[#f4f7f5] text-[11px] font-semibold text-[#3b5246] dark:border-[#234a3c] dark:bg-[#132c23] dark:text-orange-200">
                    <th className="w-[100px] border-l border-[#d8e2dc] px-2 py-1 text-center dark:border-[#234a3c]">Width</th>
                    <th className="w-[100px] border-l border-[#e3ebe6] px-2 py-1 text-center dark:border-[#1f4236]">Length</th>
                    <th className="w-[95px] border-x border-[#d8e2dc] px-2 py-1 text-center dark:border-[#234a3c]">GSM</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f0] dark:divide-[#1a382d]">
                  {inputs.map((inp, idx) => {
                    const selected = inp.itemId ? itemById.get(inp.itemId) : undefined;
                    const fifoValue = inp.itemId ? getDefaultFifoRate(inp.itemId) : 0;
                    const differsFromFifo = inp.itemId && Math.abs(Number(inp.rate) - fifoValue) > 0.0001;
                    return (
                      <tr key={idx} className="bg-white align-middle dark:bg-[#0f221b]">
                        <td className="px-3 py-2">
                          <SearchableItemSelect
                            items={items}
                            value={inp.itemId}
                            fifoRates={fifoRates}
                            placeholder="Search input item..."
                            ariaLabel={`Input item row ${idx + 1}`}
                            onChange={(itemId) => {
                              const copy = [...inputs];
                              copy[idx] = {
                                ...copy[idx],
                                itemId,
                                rate: itemId ? getDefaultFifoRate(itemId) : 0,
                                rateSource: 'FIFO',
                              };
                              setInputs(copy);
                            }}
                          />
                        </td>
                        <td className="border-l border-[#eef3f0] px-1.5 py-2 dark:border-[#1f4236]">
                          <input
                            type="text"
                            value={inp.specWidth}
                            onChange={(e) => {
                              const value = e.target.value;
                              setInputs((prev) => prev.map((row, i) => (i === idx ? { ...row, specWidth: value } : row)));
                            }}
                            placeholder="e.g. 1200mm"
                            aria-label={`Input width row ${idx + 1}`}
                            className="w-full min-w-[82px] rounded border border-[#b9ccc0] bg-white px-2 py-1.5 text-center font-mono text-xs text-[#0f241d] focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-[#346956] dark:bg-[#0b1b15] dark:text-white"
                          />
                        </td>
                        <td className="border-l border-[#eef3f0] px-1.5 py-2 dark:border-[#1f4236]">
                          <input
                            type="text"
                            value={inp.specLength}
                            onChange={(e) => {
                              const value = e.target.value;
                              setInputs((prev) => prev.map((row, i) => (i === idx ? { ...row, specLength: value } : row)));
                            }}
                            placeholder="e.g. 50m"
                            aria-label={`Input length row ${idx + 1}`}
                            className="w-full min-w-[82px] rounded border border-[#b9ccc0] bg-white px-2 py-1.5 text-center font-mono text-xs text-[#0f241d] focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-[#346956] dark:bg-[#0b1b15] dark:text-white"
                          />
                        </td>
                        <td className="border-x border-[#eef3f0] px-1.5 py-2 dark:border-[#1f4236]">
                          <input
                            type="text"
                            value={inp.specGsm}
                            onChange={(e) => {
                              const value = e.target.value;
                              setInputs((prev) => prev.map((row, i) => (i === idx ? { ...row, specGsm: value } : row)));
                            }}
                            placeholder="e.g. 80"
                            aria-label={`Input GSM row ${idx + 1}`}
                            className="w-full min-w-[78px] rounded border border-[#b9ccc0] bg-white px-2 py-1.5 text-center font-mono text-xs text-[#0f241d] focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-[#346956] dark:bg-[#0b1b15] dark:text-white"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex flex-col items-end gap-0.5">
                            <div className="flex w-full items-center gap-1">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={inp.rate}
                                onChange={(e) => {
                                  const rate = Number(e.target.value);
                                  setInputs((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, rate, rateSource: 'MANUAL' } : row))
                                  );
                                }}
                                title={inp.itemId ? getRateHint(inp.itemId) : 'Select an item to load FIFO rate'}
                                className="w-full rounded border border-[#cfdcd4] bg-white px-2 py-1.5 text-right font-mono text-xs tabular-nums text-[#0f241d] dark:border-[#2a5445] dark:bg-[#0b1b15] dark:text-white"
                                placeholder="Rate"
                              />
                              {inp.itemId && (inp.rateSource === 'MANUAL' || differsFromFifo) && (
                                <button
                                  type="button"
                                  title={`Load live FIFO rate (${formatNumber(fifoValue)})`}
                                  onClick={() => {
                                    setInputs((prev) =>
                                      prev.map((row, i) =>
                                        i === idx ? { ...row, rate: fifoValue, rateSource: 'FIFO' } : row
                                      )
                                    );
                                  }}
                                  className="shrink-0 rounded border border-emerald-300 bg-emerald-50 p-1 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-green-300"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                            {inp.itemId && (
                              <span
                                title={getRateHint(inp.itemId)}
                                className={`text-[9px] font-bold uppercase tracking-wide ${
                                  inp.rateSource === 'MANUAL'
                                    ? 'text-amber-700 dark:text-orange-300'
                                    : 'text-emerald-700 dark:text-green-300'
                                }`}
                              >
                                {inp.rateSource === 'MANUAL'
                                  ? 'Manual'
                                  : differsFromFifo
                                    ? `Saved (Live: ${formatNumber(fifoValue)})`
                                    : 'FIFO'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-2 py-2 text-center font-medium text-[#3b5246] dark:text-orange-200 whitespace-nowrap">
                          {selected?.unit_symbol || '—'}
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min="0.0001"
                            step="any"
                            value={inp.quantity}
                            onChange={(e) => {
                              const quantity = Number(e.target.value);
                              setInputs((prev) => prev.map((row, i) => (i === idx ? { ...row, quantity } : row)));
                            }}
                            className="w-full rounded border border-[#cfdcd4] bg-white px-2 py-1.5 text-right font-mono text-xs tabular-nums text-[#0f241d] dark:border-[#2a5445] dark:bg-[#0b1b15] dark:text-white"
                            placeholder="Qty"
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-[#0f241d] dark:text-white whitespace-nowrap">
                          {formatNumber((Number(inp.quantity) || 0) * (Number(inp.rate) || 0))}
                        </td>
                        <td className="px-2 py-2 text-center">
                          <button
                            type="button"
                            disabled={inputs.length === 1}
                            onClick={() => setInputs(inputs.filter((_, i) => i !== idx))}
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30 dark:text-orange-200 dark:hover:bg-red-950/60 dark:hover:text-red-300"
                            aria-label="Remove input row"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="border-t border-[#d8e2dc] bg-[#f4f7f5] px-4 py-2 text-right font-mono text-xs font-bold text-[#0f241d] dark:border-[#1f4236] dark:bg-[#142d24] dark:text-white">
              Total Input Cost: {formatCurrency(totalInputAmt)}
            </div>
          </div>

          {/* OUTPUT ITEMS BUILDER */}
          <div className="overflow-hidden rounded-xl border border-[#d8e2dc] dark:border-[#234a3c]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#d8e2dc] bg-emerald-50 px-4 py-2.5 dark:border-[#244d3e] dark:bg-emerald-950/50">
              <div>
                <span className="text-xs font-bold uppercase tracking-wide text-emerald-900 dark:text-green-300">
                  Output Items (Production Receipt, Direct Overhead &amp; Overall Value)
                </span>
                <span className="ml-2 text-[11px] font-medium text-emerald-800 dark:text-green-200">
                  Overall Value = Actual Prod. Qty × (Rate + Direct Overhead per Base Unit)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setOutputs([...outputs, emptyOutputDraft()])}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
              >
                <Plus className="h-3.5 w-3.5" /> Add Output
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[1060px] text-xs">
                <thead>
                  <tr className="border-b border-[#d8e2dc] bg-[#f8fbf9] text-[#284035] dark:border-[#234a3c] dark:bg-[#10261e] dark:text-white">
                    <th className="w-[155px] px-3 py-2 text-left font-bold">Item Code</th>
                    <th className="w-[220px] px-2 py-2 text-left font-bold">Item Name</th>
                    <th className="w-[58px] px-2 py-2 text-center font-bold">Unit</th>
                    <th className="w-[82px] px-2 py-2 text-right font-bold">Plan Qty</th>
                    <th className="w-[95px] px-2 py-2 text-right font-bold text-[#0d2b22] dark:text-green-300">
                      Actual Qty
                    </th>
                    <th className="w-[138px] px-2 py-2 text-right font-bold">Rate (FIFO)</th>
                    <th className="w-[104px] px-2 py-2 text-right font-bold text-amber-900 dark:text-orange-300">
                      Overhead / Unit
                    </th>
                    <th className="w-[98px] px-2 py-2 text-right font-bold text-amber-900 dark:text-orange-300">
                      Overhead Cost
                    </th>
                    <th className="w-[112px] px-3 py-2 text-right font-bold text-emerald-900 dark:text-green-300">
                      Overall Value
                    </th>
                    <th className="w-[38px] px-2 py-2 text-center font-bold">
                      <span className="sr-only">Remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f0] dark:divide-[#1a382d]">
                  {outputs.map((out, idx) => {
                    const selected = out.itemId ? itemById.get(out.itemId) : undefined;
                    const fifoValue = out.itemId ? getDefaultFifoRate(out.itemId) : 0;
                    const differsFromFifo = out.itemId && Math.abs(Number(out.rate) - fifoValue) > 0.0001;
                    const effQty = Number(out.actualQty) > 0 ? Number(out.actualQty) : Number(out.quantity) || 0;
                    const lineOhCost = effQty * Math.max(0, Number(out.overheadPerUnit) || 0);
                    const lineOverall = effQty * (Number(out.rate) || 0) + lineOhCost;

                    const handleSelectOutput = (itemId: string) => {
                      setOutputs((prev) =>
                        prev.map((row, i) =>
                          i === idx
                            ? {
                                ...row,
                                itemId,
                                rate: itemId ? getDefaultFifoRate(itemId) : 0,
                                rateSource: 'FIFO',
                              }
                            : row
                        )
                      );
                    };

                    return (
                      <tr key={idx} className="bg-white align-middle dark:bg-[#0f221b]">
                        <td className="px-3 py-2">
                          <SearchableItemSelect
                            items={items}
                            value={out.itemId}
                            fifoRates={fifoRates}
                            displayMode="code"
                            placeholder="Search code..."
                            ariaLabel={`Output item code row ${idx + 1}`}
                            onChange={handleSelectOutput}
                          />
                        </td>
                        <td className="px-2 py-2">
                          <SearchableItemSelect
                            items={items}
                            value={out.itemId}
                            fifoRates={fifoRates}
                            displayMode="name"
                            placeholder="Search output item name..."
                            ariaLabel={`Output item name row ${idx + 1}`}
                            onChange={handleSelectOutput}
                          />
                        </td>
                        <td className="px-2 py-2 text-center font-medium text-[#3b5246] dark:text-orange-200 whitespace-nowrap">
                          {selected?.unit_symbol || '—'}
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min="0.0001"
                            step="any"
                            value={out.quantity}
                            onChange={(e) => {
                              const quantity = Number(e.target.value);
                              setOutputs((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? {
                                        ...row,
                                        quantity,
                                        actualQty: row.actualQtyTouched ? row.actualQty : quantity,
                                      }
                                    : row
                                )
                              );
                            }}
                            className="w-full rounded border border-[#cfdcd4] bg-white px-2 py-1.5 text-right font-mono text-xs tabular-nums text-[#0f241d] dark:border-[#2a5445] dark:bg-[#0b1b15] dark:text-white"
                            placeholder="Qty"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min="0.0001"
                            step="any"
                            value={out.actualQty}
                            onChange={(e) => {
                              const actualQty = Number(e.target.value);
                              setOutputs((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, actualQty, actualQtyTouched: true } : row
                                )
                              );
                            }}
                            className="w-full rounded border border-emerald-400 bg-emerald-50/40 px-2 py-1.5 text-right font-mono text-xs font-semibold tabular-nums text-[#0f241d] dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-green-200"
                            placeholder="Actual"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex flex-col items-end gap-0.5">
                            <div className="flex w-full items-center gap-1">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={out.rate}
                                onChange={(e) => {
                                  const rate = Number(e.target.value);
                                  setOutputs((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, rate, rateSource: 'MANUAL' } : row))
                                  );
                                }}
                                title={out.itemId ? getRateHint(out.itemId) : 'Select an item to load FIFO rate'}
                                className="w-full rounded border border-[#cfdcd4] bg-white px-2 py-1.5 text-right font-mono text-xs tabular-nums text-[#0f241d] dark:border-[#2a5445] dark:bg-[#0b1b15] dark:text-white"
                                placeholder="Rate"
                              />
                              {out.itemId && (out.rateSource === 'MANUAL' || differsFromFifo) && (
                                <button
                                  type="button"
                                  title={`Load live FIFO rate (${formatNumber(fifoValue)})`}
                                  onClick={() => {
                                    setOutputs((prev) =>
                                      prev.map((row, i) =>
                                        i === idx ? { ...row, rate: fifoValue, rateSource: 'FIFO' } : row
                                      )
                                    );
                                  }}
                                  className="shrink-0 rounded border border-emerald-300 bg-emerald-50 p-1 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-green-300"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                            {out.itemId && (
                              <span
                                title={getRateHint(out.itemId)}
                                className={`text-[9px] font-bold uppercase tracking-wide ${
                                  out.rateSource === 'MANUAL'
                                    ? 'text-amber-700 dark:text-orange-300'
                                    : 'text-emerald-700 dark:text-green-300'
                                }`}
                              >
                                {out.rateSource === 'MANUAL'
                                  ? 'Manual'
                                  : differsFromFifo
                                    ? `Saved (Live: ${formatNumber(fifoValue)})`
                                    : 'FIFO'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={out.overheadPerUnit}
                            onChange={(e) => {
                              const overheadPerUnit = Number(e.target.value);
                              setOutputs((prev) =>
                                prev.map((row, i) => (i === idx ? { ...row, overheadPerUnit } : row))
                              );
                            }}
                            placeholder="0.00"
                            className="w-full rounded border border-amber-300 bg-amber-50/40 px-2 py-1.5 text-right font-mono text-xs tabular-nums text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-orange-200"
                          />
                        </td>
                        <td className="px-2 py-2 text-right font-mono font-semibold text-amber-900 dark:text-orange-300 whitespace-nowrap">
                          {formatNumber(lineOhCost)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-emerald-800 dark:text-green-300 whitespace-nowrap">
                          {formatNumber(lineOverall)}
                        </td>
                        <td className="px-2 py-2 text-center">
                          <button
                            type="button"
                            disabled={outputs.length === 1}
                            onClick={() => setOutputs(outputs.filter((_, i) => i !== idx))}
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30 dark:text-orange-200 dark:hover:bg-red-950/60 dark:hover:text-red-300"
                            aria-label="Remove output row"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-5 border-t border-[#d8e2dc] bg-emerald-50/70 px-4 py-2.5 font-mono text-xs dark:border-[#1f4236] dark:bg-emerald-950/45">
              <span className="text-[#0f241d] dark:text-white">
                Actual Prod. Qty: <strong>{formatNumber(outputTotals.actualQty)}</strong>
              </span>
              <span className="text-[#3b5246] dark:text-[#e2ebe6]">
                Base Value: <strong>{formatCurrency(outputTotals.baseValue)}</strong>
              </span>
              <span className="text-amber-900 dark:text-orange-300">
                Direct Overhead: <strong>{formatCurrency(outputTotals.overheadCost)}</strong>
              </span>
              <span className="text-sm font-bold text-emerald-900 dark:text-green-300">
                Overall Output Value: {formatCurrency(outputTotals.overallValue)}
              </span>
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => {
                setModalOpen(false);
                setEditingBom(null);
              }}
              className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-[#0f241d] hover:bg-[#f4f7f5] dark:border-[#2a5445] dark:text-white dark:hover:bg-[#19382d]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-[#0d2b22] px-5 py-2 text-sm font-semibold text-white hover:bg-[#143c30] disabled:opacity-60 dark:bg-emerald-700 dark:hover:bg-emerald-600"
            >
              {saving ? 'Saving...' : editingBom ? 'Save Changes' : 'Save BOM'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
