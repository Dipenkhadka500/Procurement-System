import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, FileSpreadsheet, FileText, X } from 'lucide-react';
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
  total_output_value: number;
  notes?: string;
  created_at?: string;
  inputs: BomLine[];
  outputs: BomLine[];
}

export const BomPage: React.FC = () => {
  const { master, hasPermission } = useAuth();
  const { notifySuccess, notifyError } = useNotification();
  const [boms, setBoms] = useState<BomRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [bomType, setBomType] = useState<'WIP' | 'FG'>('FG');
  const [nextBomVoucher, setNextBomVoucher] = useState('Routine-0001');
  const [bomName, setBomName] = useState('');
  const [finishedItemId, setFinishedItemId] = useState('');
  const [notes, setNotes] = useState('');
  const [inputs, setInputs] = useState<Array<{ itemId: string; quantity: number; rate: number }>>([
    { itemId: '', quantity: 10, rate: 0 },
  ]);
  const [outputs, setOutputs] = useState<Array<{ itemId: string; quantity: number; rate: number }>>([
    { itemId: '', quantity: 1000, rate: 0 },
  ]);

  const fetchNextBomCode = useCallback(async (type: 'WIP' | 'FG') => {
    try {
      const res = await apiGet<{ code: string }>(`/next-code/${type === 'WIP' ? 'bom_wip' : 'bom_fg'}`);
      if (res?.code) setNextBomVoucher(res.code);
    } catch {
      setNextBomVoucher(type === 'WIP' ? 'Routine-WIP-0001' : 'Routine-0001');
    }
  }, []);

  const openNewBomModal = () => {
    setBomType('FG');
    fetchNextBomCode('FG');
    setModalOpen(true);
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiGet<BomRecord[]>('/bom');
      setBoms(data);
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
    filteredBoms.map((b) => ({
      'BOM Code': b.bom_code,
      'BOM Name': b.bom_name,
      'Primary Output': `${b.finished_item_code} — ${b.finished_item_name}`,
      'Output Qty': b.output_quantity,
      'Input Lines': b.inputs.map((i) => `${i.item_code}(${i.quantity})`).join(', '),
      'Total Input Cost (NPR)': b.total_input_cost,
      'Total Output Value (NPR)': b.total_output_value,
      Created: formatDate(b.created_at),
    }));

  const totalInputAmt = inputs.reduce((a, b) => a + b.quantity * b.rate, 0);
  const totalOutputAmt = outputs.reduce((a, b) => a + b.quantity * b.rate, 0);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const validIn = inputs.filter((i) => i.itemId && i.quantity > 0);
    const validOut = outputs.filter((o) => o.itemId && o.quantity > 0);
    if (!bomName || !finishedItemId || validIn.length === 0 || validOut.length === 0) {
      notifyError('Validation', 'Provide unique BOM name, primary output item, and input/output lines');
      return;
    }
    try {
      const res = await apiPost<{ bomCode: string }>('/bom', {
        bomType,
        bomName,
        finishedItemId,
        notes,
        inputs: validIn,
        outputs: validOut,
      });
      notifySuccess('BOM Created', `${res.data.bomCode} (${bomType}): ${bomName}`);
      setModalOpen(false);
      setBomName('');
      setNotes('');
      loadData();
    } catch (err) {
      notifyError('Failed to save BOM', err instanceof Error ? err.message : '');
    }
  };

  const exportSingleBom = (b: BomRecord, format: 'excel' | 'pdf') => {
    const headers = [
      { label: 'BOM Voucher No.', value: b.bom_code },
      { label: 'BOM Type', value: b.bom_type || 'FG' },
      { label: 'BOM Name', value: b.bom_name },
      { label: 'Primary Output Item', value: `${b.finished_item_code} — ${b.finished_item_name}` },
      { label: 'Total Input Cost', value: formatCurrency(b.total_input_cost) },
      { label: 'Total Output Value', value: formatCurrency(b.total_output_value) },
      { label: 'Created Date', value: formatDate(b.created_at) },
      { label: 'Notes', value: b.notes || '—' },
    ];
    const lines = [
      ...b.inputs.map((i) => ({
        side: 'INPUT (ISSUE)',
        item_code: i.item_code,
        item_name: i.item_name,
        qty: `${formatNumber(i.quantity)} ${i.unit_symbol}`,
        rate: i.rate,
        amount: i.amount,
      })),
      ...b.outputs.map((o) => ({
        side: 'OUTPUT (RECEIPT)',
        item_code: o.item_code,
        item_name: o.item_name,
        qty: `${formatNumber(o.quantity)} ${o.unit_symbol}`,
        rate: o.rate,
        amount: o.amount,
      })),
    ];
    const file = `bom_${b.bom_code}`;
    if (format === 'excel') exportVoucherToExcel(`Bill of Materials — ${b.bom_code}`, headers, lines, file);
    else exportVoucherToPdf(`Bill of Materials — ${b.bom_code}`, headers, lines, file);
  };

  return (
    <div>
      <PageHeader
        title="Bill of Materials (BOM)"
        description="Two-sided production recipe matrix mapping Input Issues (left) to Finished Output & Recoverable Receipts (right)."
        actions={
          hasPermission('BOM_MANAGE') && (
            <button
              type="button"
              onClick={openNewBomModal}
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-700"
            >
              <Plus className="h-4 w-4" />
              New Bill of Materials
            </button>
          )
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-slate-500">Created:</span>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs"
          />
          <span className="text-slate-400">to</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs"
          />
          {(dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
              }}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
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
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-40"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
          </button>
          <button
            type="button"
            disabled={filteredBoms.length === 0}
            onClick={() => exportRowsToPdf('Bill of Materials', buildExportRows(), 'bill_of_materials')}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-40"
          >
            <FileText className="h-3.5 w-3.5" /> PDF
          </button>
        </div>
      </div>

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading Bill of Materials...
        </div>
      ) : filteredBoms.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          No BOMs matched your filter. Create your first multi-input/output production BOM.
        </div>
      ) : (
        <div className="space-y-6">
          {filteredBoms.map((b) => (
            <div key={b.id} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-cyan-700">{b.bom_code}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        b.bom_type === 'WIP' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {b.bom_type === 'WIP' ? 'WIP' : 'FG'}
                    </span>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900">{b.bom_name}</h3>
                  <p className="text-xs text-slate-500">
                    Primary Product: {b.finished_item_code} — {b.finished_item_name}
                    {b.notes ? ` · ${b.notes}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-4 text-right font-mono text-xs">
                  <div>
                    <span className="block text-slate-500">Total Input Cost</span>
                    <span className="font-bold text-slate-900">{formatCurrency(b.total_input_cost)}</span>
                  </div>
                  <div>
                    <span className="block text-slate-500">Total Output Value</span>
                    <span className="font-bold text-emerald-700">{formatCurrency(b.total_output_value)}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => exportSingleBom(b, 'excel')}
                      title="Export BOM Voucher Excel"
                      className="rounded border border-slate-200 bg-white p-1.5 text-emerald-700 hover:bg-emerald-50"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => exportSingleBom(b, 'pdf')}
                      title="Export BOM Voucher PDF"
                      className="rounded border border-slate-200 bg-white p-1.5 text-red-700 hover:bg-red-50"
                    >
                      <FileText className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Required Two-Sided Table Interface: Left = Input (Production Issue), Right = Output (Production Receipt) */}
              <div className="grid divide-y divide-slate-200 lg:grid-cols-2 lg:divide-x lg:divide-y-0">
                {/* Left Side: Input Items */}
                <div className="p-4">
                  <p className="mb-2.5 text-xs font-semibold text-slate-700">
                    Input Items (Production Issue / Consume)
                  </p>
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-1.5 text-left">Item Code</th>
                        <th className="py-1.5 text-left">Item Name</th>
                        <th className="py-1.5 text-right">Qty</th>
                        <th className="py-1.5 text-right">Rate</th>
                        <th className="py-1.5 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {b.inputs.map((inp) => (
                        <tr key={inp.id}>
                          <td className="py-2 font-mono font-semibold text-slate-800">{inp.item_code}</td>
                          <td className="py-2 text-slate-700">{inp.item_name}</td>
                          <td className="py-2 text-right font-mono">{formatNumber(inp.quantity)} {inp.unit_symbol}</td>
                          <td className="py-2 text-right font-mono">{formatNumber(inp.rate)}</td>
                          <td className="py-2 text-right font-mono font-semibold text-slate-900">{formatNumber(inp.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Right Side: Output Items */}
                <div className="p-4">
                  <p className="mb-2.5 text-xs font-semibold text-emerald-800">
                    Output Items (Production Receipt / Yield)
                  </p>
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-1.5 text-left">Item Code</th>
                        <th className="py-1.5 text-left">Item Name</th>
                        <th className="py-1.5 text-right">Qty</th>
                        <th className="py-1.5 text-right">Rate</th>
                        <th className="py-1.5 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {b.outputs.map((out) => (
                        <tr key={out.id}>
                          <td className="py-2 font-mono font-semibold text-slate-800">{out.item_code}</td>
                          <td className="py-2 text-slate-700">{out.item_name}</td>
                          <td className="py-2 text-right font-mono">{formatNumber(out.quantity)} {out.unit_symbol}</td>
                          <td className="py-2 text-right font-mono">{formatNumber(out.rate)}</td>
                          <td className="py-2 text-right font-mono font-semibold text-emerald-700">{formatNumber(out.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create BOM Modal with Left/Right Input/Output Builder */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Create Bill of Materials"
        subtitle="Define multi-input consumption (left) and multi-output yield (right) with automatic costing."
        maxWidthClass="max-w-5xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {/* Step 1: Ask BOM Type (WIP vs FG) to assign Routine-WIP-XXXX vs Routine-XXXX */}
          <div className="rounded-lg border border-cyan-200 bg-cyan-50/50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-slate-800">Step 1: Select BOM Voucher Type</p>
                <p className="text-[11px] text-slate-600">
                  Choose Work-in-Progress (WIP) or Finished Goods (FG) — voucher number generates automatically.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBomType('WIP');
                    fetchNextBomCode('WIP');
                  }}
                  className={`rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    bomType === 'WIP'
                      ? 'border-amber-600 bg-amber-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  WIP (Routine-WIP-...)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBomType('FG');
                    fetchNextBomCode('FG');
                  }}
                  className={`rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    bomType === 'FG'
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  FG (Routine-...)
                </button>
                <span className="ml-2 rounded border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-bold text-[#0B192C]">
                  {nextBomVoucher}
                </span>
              </div>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Unique BOM Name</label>
              <input type="text" required value={bomName} onChange={(e) => setBomName(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" placeholder="e.g. Surgical Gloves 1000 Pair Batch" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Primary Finished Item</label>
              <select
                required
                value={finishedItemId}
                onChange={(e) => {
                  const it = master?.items.find((m) => m.id === e.target.value);
                  setFinishedItemId(e.target.value);
                  if (it && !bomName) setBomName(`${it.item_name} — Standard Batch`);
                  if (it && outputs.length === 1 && !outputs[0].itemId) {
                    setOutputs([{ itemId: it.id, quantity: 1000, rate: it.standard_rate }]);
                  }
                }}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              >
                <option value="">Select Finished Good...</option>
                {master?.items.map((it) => (
                  <option key={it.id} value={it.id}>{it.item_code} — {it.item_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Notes</label>
              <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Left Side: Input Items */}
            <div className="rounded-lg border border-slate-200 p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">Left: Input Items (Production Issue)</span>
                <button
                  type="button"
                  onClick={() => setInputs([...inputs, { itemId: '', quantity: 1, rate: 0 }])}
                  className="text-xs font-semibold text-cyan-700"
                >
                  + Add Input
                </button>
              </div>
              <div className="space-y-2">
                {inputs.map((inp, idx) => (
                  <div key={idx} className="grid grid-cols-12 items-center gap-1.5 text-xs">
                    <select
                      required
                      value={inp.itemId}
                      onChange={(e) => {
                        const chosen = master?.items.find((m) => m.id === e.target.value);
                        const copy = [...inputs];
                        copy[idx] = { ...copy[idx], itemId: e.target.value, rate: chosen?.standard_rate || 0 };
                        setInputs(copy);
                      }}
                      className="col-span-5 rounded border border-slate-200 px-2 py-1.5"
                    >
                      <option value="">Item...</option>
                      {master?.items.map((m) => (
                        <option key={m.id} value={m.id}>{m.item_code} — {m.item_name}</option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="0.01"
                      step="any"
                      value={inp.quantity}
                      onChange={(e) => {
                        const copy = [...inputs];
                        copy[idx].quantity = Number(e.target.value);
                        setInputs(copy);
                      }}
                      className="col-span-2 rounded border border-slate-200 px-2 py-1.5 tabular-nums"
                      placeholder="Qty"
                    />
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={inp.rate}
                      onChange={(e) => {
                        const copy = [...inputs];
                        copy[idx].rate = Number(e.target.value);
                        setInputs(copy);
                      }}
                      className="col-span-2 rounded border border-slate-200 px-2 py-1.5 tabular-nums"
                      placeholder="Rate"
                    />
                    <span className="col-span-2 text-right font-mono font-semibold text-slate-800">
                      {formatNumber(inp.quantity * inp.rate)}
                    </span>
                    <button
                      type="button"
                      disabled={inputs.length === 1}
                      onClick={() => setInputs(inputs.filter((_, i) => i !== idx))}
                      className="col-span-1 text-slate-400 hover:text-red-600 disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="mt-3 border-t border-slate-100 pt-2 text-right font-mono text-xs font-bold text-slate-900">
                Total Input Cost: {formatCurrency(totalInputAmt)}
              </div>
            </div>

            {/* Right Side: Output Items */}
            <div className="rounded-lg border border-slate-200 p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-emerald-800">Right: Output Items (Production Receipt)</span>
                <button
                  type="button"
                  onClick={() => setOutputs([...outputs, { itemId: '', quantity: 1, rate: 0 }])}
                  className="text-xs font-semibold text-cyan-700"
                >
                  + Add Output
                </button>
              </div>
              <div className="space-y-2">
                {outputs.map((out, idx) => (
                  <div key={idx} className="grid grid-cols-12 items-center gap-1.5 text-xs">
                    <select
                      required
                      value={out.itemId}
                      onChange={(e) => {
                        const chosen = master?.items.find((m) => m.id === e.target.value);
                        const copy = [...outputs];
                        copy[idx] = { ...copy[idx], itemId: e.target.value, rate: chosen?.standard_rate || 0 };
                        setOutputs(copy);
                      }}
                      className="col-span-5 rounded border border-slate-200 px-2 py-1.5"
                    >
                      <option value="">Item...</option>
                      {master?.items.map((m) => (
                        <option key={m.id} value={m.id}>{m.item_code} — {m.item_name}</option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="0.01"
                      step="any"
                      value={out.quantity}
                      onChange={(e) => {
                        const copy = [...outputs];
                        copy[idx].quantity = Number(e.target.value);
                        setOutputs(copy);
                      }}
                      className="col-span-2 rounded border border-slate-200 px-2 py-1.5 tabular-nums"
                      placeholder="Qty"
                    />
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={out.rate}
                      onChange={(e) => {
                        const copy = [...outputs];
                        copy[idx].rate = Number(e.target.value);
                        setOutputs(copy);
                      }}
                      className="col-span-2 rounded border border-slate-200 px-2 py-1.5 tabular-nums"
                      placeholder="Rate"
                    />
                    <span className="col-span-2 text-right font-mono font-semibold text-emerald-700">
                      {formatNumber(out.quantity * out.rate)}
                    </span>
                    <button
                      type="button"
                      disabled={outputs.length === 1}
                      onClick={() => setOutputs(outputs.filter((_, i) => i !== idx))}
                      className="col-span-1 text-slate-400 hover:text-red-600 disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="mt-3 border-t border-slate-100 pt-2 text-right font-mono text-xs font-bold text-emerald-700">
                Total Output Value: {formatCurrency(totalOutputAmt)}
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700">Cancel</button>
            <button type="submit" className="rounded-lg bg-[#0B192C] px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800">Save BOM</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
