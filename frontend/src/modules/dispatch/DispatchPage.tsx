import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, FileSpreadsheet, FileText } from 'lucide-react';
import { apiGet, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import {
  exportVoucherToExcel,
  exportVoucherToPdf,
  formatCurrency,
  formatDate,
  formatNumber,
  todayIso,
} from '../../utils/formatters';

interface DispatchRow {
  id: string;
  dispatch_number: string;
  dispatch_date: string;
  customer_name: string;
  warehouse_name: string;
  vehicle_number: string;
  driver_name: string;
  driver_phone: string;
  delivery_challan_number: string;
  status: string;
  total_qty: number;
  total_value_npr: number;
  items: Array<{
    id: string;
    item_code: string;
    item_name: string;
    quantity: number;
    unit_symbol: string;
    total_value_npr: number;
  }>;
}

export const DispatchPage: React.FC = () => {
  const { master, hasPermission } = useAuth();
  const { notifySuccess, notifyError } = useNotification();
  const [rows, setRows] = useState<DispatchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [form, setForm] = useState({
    dispatchDate: todayIso(),
    customerId: '',
    warehouseId: '',
    vehicleNumber: '',
    driverName: '',
    driverPhone: '',
    deliveryChallanNumber: '',
    remarks: '',
  });
  const [lines, setLines] = useState<Array<{ itemId: string; quantity: number; unitRate: number; batchNumber: string }>>([
    { itemId: '', quantity: 100, unitRate: 0, batchNumber: '' },
  ]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiGet<DispatchRow[]>('/dispatch');
      setRows(data);
    } catch (err) {
      notifyError('Failed to load dispatches', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (master?.warehouses.length && !form.warehouseId) {
      const fgWh = master.warehouses.find((w) => w.code.includes('FG')) || master.warehouses[0];
      setForm((f) => ({ ...f, warehouseId: fgWh.id }));
    }
    if (master?.customers.length && !form.customerId) {
      setForm((f) => ({ ...f, customerId: master.customers[0].id }));
    }
  }, [master, form.warehouseId, form.customerId]);

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    const valid = lines.filter((l) => l.itemId && l.quantity > 0);
    if (!form.customerId || !form.warehouseId || valid.length === 0) {
      notifyError('Validation', 'Select customer, warehouse, and at least one item');
      return;
    }
    try {
      const res = await apiPost<{ dispatchNumber: string; challanNo: string }>('/dispatch', {
        ...form,
        items: valid,
      });
      notifySuccess('Dispatch Confirmed', `${res.data.dispatchNumber} (Challan: ${res.data.challanNo}) deducted finished goods`);
      setModalOpen(false);
      loadData();
    } catch (err) {
      notifyError('Dispatch Blocked', err instanceof Error ? err.message : '');
    }
  };

  const exportDispatchVoucher = (d: DispatchRow, format: 'excel' | 'pdf') => {
    const headerFields = [
      { label: 'Dispatch Voucher #', value: d.dispatch_number },
      { label: 'Delivery Challan #', value: d.delivery_challan_number },
      { label: 'Dispatch Date', value: formatDate(d.dispatch_date) },
      { label: 'Customer / Hospital', value: d.customer_name },
      { label: 'Dispatch Warehouse', value: d.warehouse_name },
      { label: 'Vehicle Number', value: d.vehicle_number },
      { label: 'Driver Name', value: d.driver_name },
      { label: 'Driver Phone', value: d.driver_phone },
      { label: 'Total Quantity', value: formatNumber(d.total_qty) },
      { label: 'Total Billing Value', value: formatCurrency(d.total_value_npr) },
      { label: 'Status', value: d.status },
    ];
    const lineItems = d.items.map((it) => ({
      item_code: it.item_code,
      item_name: it.item_name,
      qty: it.quantity,
      unit: it.unit_symbol,
      total_value_npr: it.total_value_npr,
    }));
    const safeFile = `dispatch_${d.dispatch_number.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    if (format === 'excel') {
      exportVoucherToExcel(`Dispatch Voucher — ${d.dispatch_number}`, headerFields, lineItems, safeFile);
    } else {
      exportVoucherToPdf(`Dispatch Voucher — ${d.dispatch_number}`, headerFields, lineItems, safeFile);
    }
  };

  const columns: ColumnDef<DispatchRow>[] = [
    {
      key: 'number',
      header: 'Dispatch / Challan',
      sortable: true,
      sortValue: (d) => d.dispatch_number,
      render: (d) => (
        <div>
          <span className="block font-mono text-xs font-semibold text-slate-900 dark:text-white">{d.dispatch_number}</span>
          <span className="block font-mono text-[11px] text-emerald-700 dark:text-green-300">Challan: {d.delivery_challan_number}</span>
        </div>
      ),
    },
    {
      key: 'customer',
      header: 'Customer & Warehouse',
      render: (d) => (
        <div>
          <span className="block font-medium text-slate-900 dark:text-white">{d.customer_name}</span>
          <span className="block text-xs text-slate-500 dark:text-[#e2ebe6]">{formatDate(d.dispatch_date)} · {d.warehouse_name}</span>
        </div>
      ),
    },
    {
      key: 'vehicle',
      header: 'Vehicle & Driver',
      render: (d) => (
        <div className="text-xs">
          <span className="block font-mono font-semibold text-slate-800 dark:text-white">{d.vehicle_number}</span>
          <span className="block text-slate-500 dark:text-[#e2ebe6]">{d.driver_name} · {d.driver_phone}</span>
        </div>
      ),
    },
    {
      key: 'items',
      header: 'Dispatched Goods',
      render: (d) => (
        <div className="space-y-0.5 text-xs">
          {d.items.map((it) => (
            <div key={it.id}>
              {it.item_code} — <strong className="font-mono">{formatNumber(it.quantity)} {it.unit_symbol}</strong>
            </div>
          ))}
        </div>
      ),
    },
    {
      key: 'value',
      header: 'Total Value',
      align: 'right',
      render: (d) => <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{formatCurrency(d.total_value_npr)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (d) => <StatusBadge status={d.status} />,
    },
    {
      key: 'voucher',
      header: 'Voucher',
      align: 'right',
      render: (d) => (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => exportDispatchVoucher(d, 'excel')}
            title="Export Dispatch Voucher (Excel)"
            className="rounded border border-emerald-200 bg-emerald-50 p-1.5 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => exportDispatchVoucher(d, 'pdf')}
            title="Export Dispatch Voucher (PDF)"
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
        title="Dispatch Management"
        description="Issue delivery challans, assign vehicles & drivers, and automatically deduct confirmed finished goods from warehouse stock."
        actions={
          hasPermission('DISPATCH_MANAGE') && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" />
              Confirm New Dispatch
            </button>
          )
        }
      />

      <DataTable
        data={rows}
        columns={columns}
        rowKey={(d) => d.id}
        loading={loading}
        searchPlaceholder="Search dispatch #, challan, customer, vehicle..."
        dateFilter={{ getDate: (d) => d.dispatch_date, label: 'Dispatch' }}
        exportConfig={{
          fileName: 'goods_dispatches',
          title: 'Goods Dispatch Register',
          sheetName: 'Dispatches',
          mapRow: (d) => ({
            'Dispatch #': d.dispatch_number,
            Challan: d.delivery_challan_number,
            Date: formatDate(d.dispatch_date),
            Customer: d.customer_name,
            Warehouse: d.warehouse_name,
            Vehicle: d.vehicle_number,
            Driver: d.driver_name,
            'Total Qty': d.total_qty,
            'Billing Value (NPR)': d.total_value_npr,
            Status: d.status,
          }),
        }}
      />

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Create & Confirm Dispatch">
        <form onSubmit={handleDispatch} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Customer / Hospital</label>
              <select required value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]">
                {master?.customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Dispatch Warehouse</label>
              <select required value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]">
                {master?.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Dispatch Date</label>
              <input type="date" required value={form.dispatchDate} onChange={(e) => setForm({ ...form, dispatchDate: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Vehicle Number</label>
              <input type="text" required value={form.vehicleNumber} onChange={(e) => setForm({ ...form, vehicleNumber: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" placeholder="KO 1 KHA 4492" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Driver Name</label>
              <input type="text" required value={form.driverName} onChange={(e) => setForm({ ...form, driverName: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Driver Phone</label>
              <input type="text" required value={form.driverPhone} onChange={(e) => setForm({ ...form, driverPhone: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
          </div>

          <div className="rounded-lg border border-[#d8e2dc] p-3.5 dark:border-[#1f4236]">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Dispatch Products</span>
              <button
                type="button"
                onClick={() => setLines([...lines, { itemId: '', quantity: 1, unitRate: 0, batchNumber: '' }])}
                className="text-xs font-semibold text-emerald-700 dark:text-green-300"
              >
                + Add Product
              </button>
            </div>
            <div className="space-y-2">
              {lines.map((line, idx) => (
                <div key={idx} className="grid grid-cols-12 items-center gap-2 text-xs">
                  <select
                    required
                    value={line.itemId}
                    onChange={(e) => {
                      const chosen = master?.items.find((i) => i.id === e.target.value);
                      const copy = [...lines];
                      copy[idx] = { ...copy[idx], itemId: e.target.value, unitRate: chosen?.standard_rate || 0 };
                      setLines(copy);
                    }}
                    className="col-span-6 rounded border border-[#d8e2dc] px-2 py-1.5 dark:border-[#1f4236]"
                  >
                    <option value="">Select Product...</option>
                    {master?.items.map((it) => (
                      <option key={it.id} value={it.id}>{it.item_code} — {it.item_name}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    required
                    value={line.quantity}
                    onChange={(e) => {
                      const copy = [...lines];
                      copy[idx].quantity = Number(e.target.value);
                      setLines(copy);
                    }}
                    className="col-span-3 rounded border border-[#d8e2dc] px-2 py-1.5 tabular-nums dark:border-[#1f4236]"
                    placeholder="Qty"
                  />
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={line.unitRate}
                    onChange={(e) => {
                      const copy = [...lines];
                      copy[idx].unitRate = Number(e.target.value);
                      setLines(copy);
                    }}
                    className="col-span-2 rounded border border-[#d8e2dc] px-2 py-1.5 tabular-nums dark:border-[#1f4236]"
                    placeholder="Billing Rate"
                    title="Billing rate per base unit (posted to Inventory Ledger)"
                  />
                  <button
                    type="button"
                    disabled={lines.length === 1}
                    onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                    className="col-span-1 text-slate-400 hover:text-red-600 disabled:opacity-30 dark:text-orange-200"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]">Cancel</button>
            <button type="submit" className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600">Confirm Dispatch & Deduct Stock</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
