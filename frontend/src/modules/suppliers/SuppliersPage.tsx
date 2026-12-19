import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Pencil, BarChart2 } from 'lucide-react';
import { apiGet, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import type { Supplier } from '../../types/erp';
import { formatCurrency, formatDate } from '../../utils/formatters';

interface SupplierPerf {
  supplier: Supplier;
  orders: Array<{
    po_number: string;
    po_date: string;
    expected_delivery_date: string;
    currency: string;
    total_amount: number;
    total_amount_npr: number;
    status: string;
  }>;
  grns: Array<{
    grn_number: string;
    grn_date: string;
    invoice_number: string;
    total_value_npr: number;
    po_number: string;
  }>;
}

export const SuppliersPage: React.FC = () => {
  const { refreshMaster, hasPermission } = useAuth();
  const { notifySuccess, notifyError } = useNotification();
  const [rows, setRows] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [perfData, setPerfData] = useState<SupplierPerf | null>(null);

  const [form, setForm] = useState({
    id: '',
    supplierCode: '',
    name: '',
    panNumber: '',
    gstNumber: '',
    contactPerson: '',
    phone: '',
    email: '',
    country: 'Nepal',
    address: '',
    paymentTerms: 'Net 30 Days',
    currency: 'NPR',
    leadTimeDays: 15,
  });

  const loadSuppliers = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiGet<Supplier[]>('/suppliers');
      setRows(data);
    } catch (err) {
      notifyError('Failed to load suppliers', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadSuppliers();
  }, [loadSuppliers]);

  const openNew = async () => {
    let nextCode = '';
    try {
      const res = await apiGet<{ code: string }>('/next-code/supplier');
      nextCode = res?.code || '';
    } catch {
      // backend auto-generates
    }
    setForm({
      id: '',
      supplierCode: nextCode,
      name: '',
      panNumber: '',
      gstNumber: '',
      contactPerson: '',
      phone: '',
      email: '',
      country: 'India',
      address: '',
      paymentTerms: '30 Days TT',
      currency: 'INR',
      leadTimeDays: 15,
    });
    setModalOpen(true);
  };

  const openEdit = (s: Supplier) => {
    setForm({
      id: s.id,
      supplierCode: s.supplier_code,
      name: s.name,
      panNumber: s.pan_number || '',
      gstNumber: s.gst_number || '',
      contactPerson: s.contact_person,
      phone: s.phone,
      email: s.email || '',
      country: s.country,
      address: s.address,
      paymentTerms: s.payment_terms,
      currency: s.currency,
      leadTimeDays: s.lead_time_days,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/suppliers', {
        ...form,
        id: form.id || undefined,
      });
      notifySuccess('Supplier Saved', `${form.name} persisted to master database`);
      setModalOpen(false);
      await Promise.all([loadSuppliers(), refreshMaster()]);
    } catch (err) {
      notifyError('Failed to save supplier', err instanceof Error ? err.message : '');
    }
  };

  const viewPerformance = async (supplierId: string) => {
    try {
      const perf = await apiGet<SupplierPerf>(`/suppliers/${supplierId}/performance`);
      setPerfData(perf);
    } catch (err) {
      notifyError('Unable to load supplier history', err instanceof Error ? err.message : '');
    }
  };

  const columns: ColumnDef<Supplier>[] = [
    {
      key: 'code',
      header: 'Code',
      sortable: true,
      sortValue: (s) => s.supplier_code,
      render: (s) => <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{s.supplier_code}</span>,
    },
    {
      key: 'name',
      header: 'Supplier & Tax IDs',
      sortable: true,
      sortValue: (s) => s.name,
      render: (s) => (
        <div>
          <span className="block font-medium text-slate-900 dark:text-white">{s.name}</span>
          <span className="block text-xs text-slate-500 dark:text-[#e2ebe6]">
            PAN: {s.pan_number || '—'} · GST: {s.gst_number || '—'}
          </span>
        </div>
      ),
    },
    {
      key: 'contact',
      header: 'Contact & Country',
      render: (s) => (
        <div className="text-xs">
          <span className="block font-medium text-slate-800 dark:text-white">{s.contact_person} · {s.country}</span>
          <span className="block text-slate-500 dark:text-[#e2ebe6]">{s.phone}</span>
        </div>
      ),
    },
    {
      key: 'terms',
      header: 'Terms / Currency',
      render: (s) => (
        <div className="text-xs">
          <span className="font-semibold text-slate-800 dark:text-white">{s.currency}</span> · {s.payment_terms}
          <span className="block text-slate-500 dark:text-[#e2ebe6]">Lead Time: {s.lead_time_days} days</span>
        </div>
      ),
    },
    {
      key: 'business',
      header: 'PO Volume (NPR)',
      align: 'right',
      sortable: true,
      sortValue: (s) => s.total_business_npr || 0,
      render: (s) => (
        <div className="text-right">
          <span className="block font-mono text-xs font-semibold text-slate-900 dark:text-white">
            {formatCurrency(s.total_business_npr || 0)}
          </span>
          <span className="block text-[11px] text-slate-500 dark:text-[#e2ebe6]">
            {s.total_orders || 0} POs ({s.completed_orders || 0} completed)
          </span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (s) => (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => viewPerformance(s.id)}
            className="inline-flex items-center gap-1 rounded border border-[#d8e2dc] px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]"
          >
            <BarChart2 className="h-3.5 w-3.5 text-emerald-600 dark:text-green-300" /> History
          </button>
          {hasPermission('SUPPLIER_MANAGE') && (
            <button
              type="button"
              onClick={() => openEdit(s)}
              className="inline-flex items-center gap-1 rounded border border-[#d8e2dc] px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]"
            >
              <Pencil className="h-3.5 w-3.5" /> Edit
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Supplier Master Database"
        description="Registered domestic and international vendors, tax compliance (PAN/GST), payment terms, and order performance."
        actions={
          hasPermission('SUPPLIER_MANAGE') && (
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" />
              Add Supplier
            </button>
          )
        }
      />

      <DataTable
        data={rows}
        columns={columns}
        rowKey={(s) => s.id}
        loading={loading}
        searchPlaceholder="Search supplier name, code, PAN/GST, or country..."
        dateFilter={{ getDate: (s) => (s as unknown as { created_at?: string }).created_at, label: 'Created' }}
        exportConfig={{
          fileName: 'suppliers_master',
          title: 'Supplier Master Database',
          sheetName: 'Suppliers',
          mapRow: (s) => ({
            Code: s.supplier_code,
            Name: s.name,
            PAN: s.pan_number || '',
            'GST/VAT': s.gst_number || '',
            Contact: s.contact_person,
            Phone: s.phone,
            Country: s.country,
            Currency: s.currency,
            'Payment Terms': s.payment_terms,
            'Lead Time (Days)': s.lead_time_days,
            'PO Volume (NPR)': s.total_business_npr || 0,
            Orders: s.total_orders || 0,
          }),
        }}
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={form.id ? 'Update Supplier' : 'Register New Supplier'}
      >
        <form onSubmit={handleSave} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Supplier Code (Auto)</label>
            <input
              type="text"
              value={form.supplierCode}
              onChange={(e) => setForm({ ...form, supplierCode: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] bg-slate-50 px-3 py-2 font-mono text-sm font-semibold dark:border-[#1f4236] dark:bg-[#142d24]"
              placeholder="SUP-0001"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Supplier Name</label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">PAN Number</label>
            <input
              type="text"
              value={form.panNumber}
              onChange={(e) => setForm({ ...form, panNumber: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">GST / VAT Number</label>
            <input
              type="text"
              value={form.gstNumber}
              onChange={(e) => setForm({ ...form, gstNumber: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Contact Person</label>
            <input
              type="text"
              required
              value={form.contactPerson}
              onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Phone</label>
            <input
              type="text"
              required
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Email</label>
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Country</label>
            <input
              type="text"
              required
              value={form.country}
              onChange={(e) => setForm({ ...form, country: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Full Address</label>
            <input
              type="text"
              required
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Payment Terms</label>
            <input
              type="text"
              required
              value={form.paymentTerms}
              onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Currency</label>
              <select
                value={form.currency}
                onChange={(e) => setForm({ ...form, currency: e.target.value })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              >
                <option value="NPR">NPR</option>
                <option value="INR">INR</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="CNY">CNY</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Lead Time (Days)</label>
              <input
                type="number"
                min="1"
                required
                value={form.leadTimeDays}
                onChange={(e) => setForm({ ...form, leadTimeDays: Number(e.target.value) })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]"
              />
            </div>
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600"
            >
              Save Supplier
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(perfData)}
        onClose={() => setPerfData(null)}
        title={perfData ? `Performance History — ${perfData.supplier.name}` : ''}
        subtitle={perfData ? `${perfData.supplier.country} · Lead time: ${perfData.supplier.lead_time_days} days` : ''}
      >
        {perfData && (
          <div className="space-y-5">
            <div>
              <h3 className="mb-2 text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Purchase Orders</h3>
              {perfData.orders.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-[#e2ebe6]">No purchase orders recorded yet.</p>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#d8e2dc] text-slate-500 dark:border-[#1f4236] dark:text-[#e2ebe6]">
                      <th className="py-2 text-left">PO #</th>
                      <th className="py-2 text-left">Date</th>
                      <th className="py-2 text-right">Amount (NPR)</th>
                      <th className="py-2 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef3f0] dark:divide-[#1a382d]">
                    {perfData.orders.map((o) => (
                      <tr key={o.po_number}>
                        <td className="py-2 font-mono font-semibold">{o.po_number}</td>
                        <td className="py-2 font-mono">{formatDate(o.po_date)}</td>
                        <td className="py-2 text-right font-mono">{formatCurrency(o.total_amount_npr)}</td>
                        <td className="py-2 text-right"><StatusBadge status={o.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div>
              <h3 className="mb-2 text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Goods Receipts (GRN)</h3>
              {perfData.grns.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-[#e2ebe6]">No GRNs posted yet.</p>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#d8e2dc] text-slate-500 dark:border-[#1f4236] dark:text-[#e2ebe6]">
                      <th className="py-2 text-left">GRN #</th>
                      <th className="py-2 text-left">PO #</th>
                      <th className="py-2 text-left">Invoice #</th>
                      <th className="py-2 text-right">Value (NPR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef3f0] dark:divide-[#1a382d]">
                    {perfData.grns.map((g) => (
                      <tr key={g.grn_number}>
                        <td className="py-2 font-mono font-semibold">{g.grn_number}</td>
                        <td className="py-2 font-mono">{g.po_number}</td>
                        <td className="py-2 font-mono">{g.invoice_number}</td>
                        <td className="py-2 text-right font-mono">{formatCurrency(g.total_value_npr)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
