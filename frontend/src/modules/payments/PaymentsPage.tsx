import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, FileSpreadsheet, FileText } from 'lucide-react';
import { apiGet, apiPatch, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { exportVoucherToExcel, exportVoucherToPdf, formatCurrency, formatDate, todayIso } from '../../utils/formatters';

interface PaymentRow {
  id: string;
  payment_number: string;
  payment_direction: 'SUPPLIER' | 'CUSTOMER';
  po_id?: string;
  po_number?: string;
  supplier_name?: string;
  customer_name?: string;
  bank_name?: string;
  payment_type: 'LC' | 'TT' | 'Advance' | 'Balance' | 'Customer Receipt' | 'Others';
  currency: string;
  amount: number;
  amount_npr: number;
  lc_number?: string;
  lc_opening_date?: string;
  maturity_date?: string;
  payment_date: string;
  is_advance: number;
  status: 'Pending' | 'In Progress' | 'Completed';
  remarks?: string;
}

interface PoOption {
  id: string;
  po_number: string;
  supplier_name: string;
  currency: string;
  total_amount: number;
}

export const PaymentsPage: React.FC = () => {
  const { master, hasPermission } = useAuth();
  const { notifySuccess, notifyError } = useNotification();
  const [rows, setRows] = useState<PaymentRow[]>([]);
  const [pos, setPos] = useState<PoOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [form, setForm] = useState({
    paymentDirection: 'SUPPLIER' as 'SUPPLIER' | 'CUSTOMER',
    poId: '',
    customerId: '',
    bankId: '',
    paymentType: 'LC' as 'LC' | 'TT' | 'Advance' | 'Balance' | 'Customer Receipt' | 'Others',
    currency: 'USD',
    amount: 0,
    lcNumber: '',
    lcOpeningDate: todayIso(),
    maturityDate: todayIso(),
    paymentDate: todayIso(),
    isAdvance: false,
    status: 'In Progress' as 'Pending' | 'In Progress' | 'Completed',
    remarks: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [payData, poData] = await Promise.all([
        apiGet<PaymentRow[]>('/payments'),
        apiGet<PoOption[]>('/purchase-orders'),
      ]);
      setRows(payData);
      setPos(poData);
    } catch (err) {
      notifyError('Failed to load payments', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const summary = useMemo(() => {
    const supOutstanding = rows
      .filter((r) => r.payment_direction === 'SUPPLIER' && r.status !== 'Completed')
      .reduce((a, b) => a + b.amount_npr, 0);
    const custOutstanding = rows
      .filter((r) => r.payment_direction === 'CUSTOMER' && r.status !== 'Completed')
      .reduce((a, b) => a + b.amount_npr, 0);
    const completedTotal = rows
      .filter((r) => r.status === 'Completed')
      .reduce((a, b) => a + b.amount_npr, 0);
    return { supOutstanding, custOutstanding, completedTotal };
  }, [rows]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/payments', {
        ...form,
        poId: form.paymentDirection === 'SUPPLIER' ? form.poId || undefined : undefined,
        customerId: form.paymentDirection === 'CUSTOMER' ? form.customerId || undefined : undefined,
        bankId: form.bankId || undefined,
      });
      notifySuccess('Payment Saved', 'Financial record persisted to database');
      setModalOpen(false);
      loadData();
    } catch (err) {
      notifyError('Payment failed', err instanceof Error ? err.message : '');
    }
  };

  const handleStatusChange = async (row: PaymentRow, status: 'Pending' | 'In Progress' | 'Completed') => {
    try {
      await apiPatch(`/payments/${row.id}/status`, { status });
      notifySuccess('Payment Status Updated', `${row.payment_number} is now ${status}`);
      loadData();
    } catch (err) {
      notifyError('Status update failed', err instanceof Error ? err.message : '');
    }
  };

  const exportSinglePayment = (p: PaymentRow, format: 'excel' | 'pdf') => {
    const headers = [
      { label: 'Payment Voucher #', value: p.payment_number },
      { label: 'Direction', value: p.payment_direction },
      { label: 'PO Reference', value: p.po_number || '—' },
      { label: 'Party', value: p.supplier_name || p.customer_name || '—' },
      { label: 'Bank', value: p.bank_name || 'Direct' },
      { label: 'Payment Type', value: p.payment_type },
      { label: 'LC Number', value: p.lc_number || '—' },
      { label: 'Payment / Opening Date', value: formatDate(p.payment_date) },
      { label: 'Maturity Date', value: formatDate(p.maturity_date) },
      { label: 'Status', value: p.status },
      { label: 'Remarks', value: p.remarks || '—' },
    ];
    const lineItems = [
      {
        instrument: p.payment_type,
        lc_number: p.lc_number || '—',
        currency: p.currency,
        amount: p.amount,
        amount_npr: p.amount_npr,
      },
    ];
    const file = `payment_voucher_${p.payment_number.replace(/\//g, '-')}`;
    if (format === 'excel') exportVoucherToExcel(`LC / TT Payment — ${p.payment_number}`, headers, lineItems, file);
    else exportVoucherToPdf(`LC / TT Payment — ${p.payment_number}`, headers, lineItems, file);
  };

  const columns: ColumnDef<PaymentRow>[] = [
    {
      key: 'number',
      header: 'Payment / PO Ref',
      sortable: true,
      sortValue: (p) => p.payment_number,
      render: (p) => (
        <div>
          <span className="block font-mono text-xs font-semibold text-slate-900 dark:text-white">{p.payment_number}</span>
          <span className="block font-mono text-[11px] text-slate-500 dark:text-[#e2ebe6]">
            {p.po_number ? `PO: ${p.po_number}` : p.payment_direction}
          </span>
        </div>
      ),
    },
    {
      key: 'party',
      header: 'Party & Bank',
      render: (p) => (
        <div>
          <span className="block font-medium text-slate-900 dark:text-white">{p.supplier_name || p.customer_name || '—'}</span>
          <span className="block text-xs text-slate-500 dark:text-[#e2ebe6]">{p.bank_name || 'Direct'}</span>
        </div>
      ),
    },
    {
      key: 'instrument',
      header: 'Type / LC Details',
      render: (p) => (
        <div className="text-xs">
          <span className="font-semibold text-slate-800 dark:text-white">{p.payment_type}</span>
          {p.lc_number && <span className="block font-mono text-slate-500 dark:text-[#e2ebe6]">LC: {p.lc_number}</span>}
        </div>
      ),
    },
    {
      key: 'dates',
      header: 'Date / Maturity',
      render: (p) => (
        <div className="font-mono text-xs">
          <span className="block text-slate-900 dark:text-white">{formatDate(p.payment_date)}</span>
          <span className="block text-slate-500 dark:text-[#e2ebe6]">Mat: {formatDate(p.maturity_date)}</span>
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'Amount (Orig / NPR)',
      align: 'right',
      sortable: true,
      sortValue: (p) => p.amount_npr,
      render: (p) => (
        <div className="text-right font-mono text-xs">
          <span className="block font-semibold text-slate-900 dark:text-white">{formatCurrency(p.amount, p.currency)}</span>
          <span className="block text-slate-500 dark:text-[#e2ebe6]">{formatCurrency(p.amount_npr)}</span>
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
      header: 'Update Status',
      align: 'right',
      render: (p) => (
        <div className="inline-flex items-center gap-1.5">
          {hasPermission('PAYMENT_MANAGE') && (
            <select
              value={p.status}
              onChange={(e) => handleStatusChange(p, e.target.value as PaymentRow['status'])}
              className="rounded border border-[#d8e2dc] bg-white px-2 py-1 text-xs font-medium text-slate-700 dark:border-[#1f4236] dark:bg-[#0f221b] dark:text-[#f1f5f3]"
            >
              <option value="Pending">Pending</option>
              <option value="In Progress">In Progress</option>
              <option value="Completed">Completed</option>
            </select>
          )}
          <button
            type="button"
            onClick={() => exportSinglePayment(p, 'excel')}
            title="Export Payment Voucher Excel"
            className="rounded border border-[#d8e2dc] p-1 text-emerald-700 hover:bg-emerald-50 dark:border-[#1f4236] dark:text-green-300 dark:hover:bg-emerald-950/60"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => exportSinglePayment(p, 'pdf')}
            title="Export Payment Voucher PDF"
            className="rounded border border-[#d8e2dc] p-1 text-red-700 hover:bg-red-50 dark:border-[#1f4236] dark:text-red-300 dark:hover:bg-red-950/60"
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
        title="Import LC / TT & Payment Ledger"
        description="Track Letters of Credit, Telegraphic Transfers, advance/balance supplier payments, and customer receivables."
        actions={
          hasPermission('PAYMENT_MANAGE') && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" />
              Record Payment / LC
            </button>
          )
        }
      />

      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <p className="text-xs font-medium text-slate-500 dark:text-[#e2ebe6]">Outstanding Supplier Payables</p>
          <p className="mt-1 font-mono text-xl font-bold text-amber-700 tabular-nums dark:text-orange-300">
            {formatCurrency(summary.supOutstanding)}
          </p>
        </div>
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <p className="text-xs font-medium text-slate-500 dark:text-[#e2ebe6]">Outstanding Customer Receivables</p>
          <p className="mt-1 font-mono text-xl font-bold text-emerald-700 tabular-nums dark:text-green-300">
            {formatCurrency(summary.custOutstanding)}
          </p>
        </div>
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <p className="text-xs font-medium text-slate-500 dark:text-[#e2ebe6]">Settled & Completed Payments</p>
          <p className="mt-1 font-mono text-xl font-bold text-emerald-700 tabular-nums dark:text-green-300">
            {formatCurrency(summary.completedTotal)}
          </p>
        </div>
      </div>

      <DataTable
        data={rows}
        columns={columns}
        rowKey={(p) => p.id}
        loading={loading}
        searchPlaceholder="Search payment #, PO #, LC #, party..."
        dateFilter={{ getDate: (p) => p.payment_date, label: 'Payment Date' }}
        exportConfig={{
          fileName: 'payments_lc_tt_ledger',
          title: 'Payments & LC/TT Ledger',
          sheetName: 'Payments',
          mapRow: (p) => ({
            'Payment #': p.payment_number,
            Direction: p.payment_direction,
            'PO #': p.po_number || '',
            Party: p.supplier_name || p.customer_name || '',
            Bank: p.bank_name || '',
            Type: p.payment_type,
            'LC #': p.lc_number || '',
            Date: formatDate(p.payment_date),
            Maturity: formatDate(p.maturity_date),
            Currency: p.currency,
            Amount: p.amount,
            'Amount (NPR)': p.amount_npr,
            Status: p.status,
          }),
        }}
      />

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Record LC / TT / Payment">
        <form onSubmit={handleSave} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Payment Direction</label>
            <select
              value={form.paymentDirection}
              onChange={(e) => {
                const dir = e.target.value as 'SUPPLIER' | 'CUSTOMER';
                setForm({
                  ...form,
                  paymentDirection: dir,
                  paymentType: dir === 'CUSTOMER' ? 'Customer Receipt' : 'LC',
                });
              }}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            >
              <option value="SUPPLIER">Supplier Payable (LC / TT / Advance)</option>
              <option value="CUSTOMER">Customer Receivable</option>
            </select>
          </div>

          {form.paymentDirection === 'SUPPLIER' ? (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Linked Purchase Order</label>
              <select
                required
                value={form.poId}
                onChange={(e) => {
                  const po = pos.find((p) => p.id === e.target.value);
                  setForm({ ...form, poId: e.target.value, currency: po?.currency || 'USD', amount: po?.total_amount || 0 });
                }}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              >
                <option value="">Select PO...</option>
                {pos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.po_number} — {p.supplier_name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Customer</label>
              <select
                required
                value={form.customerId}
                onChange={(e) => setForm({ ...form, customerId: e.target.value })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              >
                <option value="">Select Customer...</option>
                {master?.customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Bank</label>
            <select value={form.bankId} onChange={(e) => setForm({ ...form, bankId: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]">
              <option value="">Select Bank...</option>
              {master?.banks.map((b) => (
                <option key={b.id} value={b.id}>{b.name} ({b.branch})</option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Payment Type</label>
            <select
              value={form.paymentType}
              onChange={(e) => setForm({ ...form, paymentType: e.target.value as PaymentRow['payment_type'] })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            >
              <option value="LC">LC</option>
              <option value="TT">TT</option>
              <option value="Advance">Advance</option>
              <option value="Balance">Balance</option>
              <option value="Customer Receipt">Customer Receipt</option>
              <option value="Others">Others</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Currency & Amount</label>
            <div className="grid grid-cols-3 gap-2">
              <select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]">
                <option value="USD">USD</option>
                <option value="INR">INR</option>
                <option value="NPR">NPR</option>
                <option value="EUR">EUR</option>
              </select>
              <input
                type="number"
                min="0.01"
                step="any"
                required
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}
                className="col-span-2 rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">LC Number (if LC)</label>
            <input type="text" value={form.lcNumber} onChange={(e) => setForm({ ...form, lcNumber: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Payment / Opening Date</label>
            <input type="date" required value={form.paymentDate} onChange={(e) => setForm({ ...form, paymentDate: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Maturity / Transmitted Date</label>
            <input type="date" value={form.maturityDate} onChange={(e) => setForm({ ...form, maturityDate: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
          </div>

          <div className="sm:col-span-2 flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]">Cancel</button>
            <button type="submit" className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600">Save Payment</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
