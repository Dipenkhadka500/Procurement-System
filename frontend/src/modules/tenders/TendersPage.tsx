import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, FileSpreadsheet, FileText } from 'lucide-react';
import { apiGet, apiPatch, apiPost } from '../../services/api';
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

interface TenderRow {
  id: string;
  tender_number: string;
  tender_name: string;
  organization_name: string;
  address: string;
  contact_info: string;
  publication_date: string;
  submission_deadline: string;
  bid_security_amount: number;
  bid_security_status: 'Pending' | 'Submitted' | 'Released' | 'Forfeited';
  tender_result: 'Pending' | 'Win' | 'Lose';
  items: Array<{ id: string; item_name: string; unit_name: string; quantity: number; rate: number; amount: number }>;
}

export const TendersPage: React.FC = () => {
  const { master, hasPermission } = useAuth();
  const { notifySuccess, notifyError } = useNotification();
  const [rows, setRows] = useState<TenderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [form, setForm] = useState({
    tenderNumber: '',
    tenderName: '',
    organizationName: '',
    address: '',
    contactInfo: '',
    publicationDate: todayIso(),
    submissionDeadline: todayIso(),
    bidSecurityAmount: 0,
    bidSecurityStatus: 'Submitted' as TenderRow['bid_security_status'],
    tenderResult: 'Pending' as TenderRow['tender_result'],
    remarks: '',
  });
  const [items, setItems] = useState<Array<{ itemId?: string; itemName: string; unitName: string; quantity: number; rate: number }>>([
    { itemName: '', unitName: 'PCS', quantity: 1000, rate: 0 },
  ]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiGet<TenderRow[]>('/tenders');
      setRows(data);
    } catch (err) {
      notifyError('Failed to load tenders', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openCreateModal = async () => {
    try {
      const res = await apiGet<{ code: string }>('/next-code/tender');
      if (res?.code) setForm((prev) => ({ ...prev, tenderNumber: res.code }));
    } catch {
      // backend will auto-generate on save
    }
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiPost<{ tenderNumber: string }>('/tenders', { ...form, items });
      notifySuccess(
        'Tender Registered',
        form.tenderResult === 'Win'
          ? `${res.data.tenderNumber} won — synced to Tender Tracking`
          : `Voucher ${res.data.tenderNumber} saved`
      );
      setModalOpen(false);
      loadData();
    } catch (err) {
      notifyError('Save failed', err instanceof Error ? err.message : '');
    }
  };

  const exportSingleTender = (t: TenderRow, format: 'excel' | 'pdf') => {
    const headers = [
      { label: 'Tender Voucher #', value: t.tender_number },
      { label: 'Tender Title', value: t.tender_name },
      { label: 'Organization', value: t.organization_name },
      { label: 'Address', value: t.address },
      { label: 'Contact Info', value: t.contact_info },
      { label: 'Publication Date', value: formatDate(t.publication_date) },
      { label: 'Submission Deadline', value: formatDate(t.submission_deadline) },
      { label: 'Bid Security (NPR)', value: formatCurrency(t.bid_security_amount) },
      { label: 'Security Status', value: t.bid_security_status },
      { label: 'Result', value: t.tender_result },
    ];
    const lines = t.items.map((it) => ({
      item_name: it.item_name,
      unit: it.unit_name,
      quantity: it.quantity,
      rate: it.rate,
      amount: it.amount,
    }));
    const file = `tender_voucher_${t.tender_number.replace(/\//g, '-')}`;
    if (format === 'excel') exportVoucherToExcel(`Tender Voucher — ${t.tender_number}`, headers, lines, file);
    else exportVoucherToPdf(`Tender Voucher — ${t.tender_number}`, headers, lines, file);
  };

  const handleResultUpdate = async (row: TenderRow, tenderResult: 'Pending' | 'Win' | 'Lose') => {
    try {
      await apiPatch(`/tenders/${row.id}/result`, { tenderResult });
      notifySuccess(
        'Tender Result Updated',
        tenderResult === 'Win'
          ? `${row.tender_number} won — automatically added to Tender Tracking`
          : `${row.tender_number} marked ${tenderResult}`
      );
      loadData();
    } catch (err) {
      notifyError('Update failed', err instanceof Error ? err.message : '');
    }
  };

  const columns: ColumnDef<TenderRow>[] = [
    {
      key: 'number',
      header: 'Tender No.',
      sortable: true,
      sortValue: (t) => t.tender_number,
      render: (t) => <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{t.tender_number}</span>,
    },
    {
      key: 'name',
      header: 'Tender & Authority',
      render: (t) => (
        <div>
          <span className="block font-medium text-slate-900 dark:text-white">{t.tender_name}</span>
          <span className="block text-xs text-slate-500 dark:text-[#e2ebe6]">
            {t.organization_name} · {t.address}
          </span>
        </div>
      ),
    },
    {
      key: 'dates',
      header: 'Pub / Deadline',
      render: (t) => (
        <div className="font-mono text-xs">
          <span className="block text-slate-500 dark:text-[#e2ebe6]">Pub: {formatDate(t.publication_date)}</span>
          <span className="block font-semibold text-slate-900 dark:text-white">Due: {formatDate(t.submission_deadline)}</span>
        </div>
      ),
    },
    {
      key: 'items',
      header: 'Quoted Items',
      render: (t) => (
        <div className="text-xs">
          {t.items.map((it) => (
            <div key={it.id}>
              {it.item_name} — <span className="font-mono">{formatNumber(it.quantity)} {it.unit_name}</span> @ {formatCurrency(it.rate)}
            </div>
          ))}
        </div>
      ),
    },
    {
      key: 'security',
      header: 'Bid Security',
      align: 'right',
      render: (t) => (
        <div className="text-right text-xs">
          <span className="block font-mono font-semibold text-slate-900 dark:text-white">{formatCurrency(t.bid_security_amount)}</span>
          <StatusBadge status={t.bid_security_status} />
        </div>
      ),
    },
    {
      key: 'result',
      header: 'Tender Result',
      render: (t) =>
        hasPermission('TENDER_MANAGE') ? (
          <select
            value={t.tender_result}
            onChange={(e) => handleResultUpdate(t, e.target.value as TenderRow['tender_result'])}
            className="rounded border border-[#d8e2dc] bg-white px-2.5 py-1 text-xs font-semibold dark:border-[#1f4236] dark:bg-[#0f221b]"
          >
            <option value="Pending">Pending</option>
            <option value="Win">Win (Sync Tracking)</option>
            <option value="Lose">Lose</option>
          </select>
        ) : (
          <StatusBadge status={t.tender_result} />
        ),
    },
    {
      key: 'voucher',
      header: 'Voucher',
      align: 'right',
      render: (t) => (
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => exportSingleTender(t, 'excel')}
            title="Export Tender Voucher Excel"
            className="rounded border border-[#d8e2dc] p-1 text-emerald-700 hover:bg-emerald-50 dark:border-[#1f4236] dark:text-green-300 dark:hover:bg-emerald-950/60"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => exportSingleTender(t, 'pdf')}
            title="Export Tender Voucher PDF"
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
        title="Tender Management"
        description="Register institutional bids, bid securities, and tender outcomes. Won tenders automatically populate Tender Tracking."
        actions={
          hasPermission('TENDER_MANAGE') && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" />
              Register Tender
            </button>
          )
        }
      />

      <DataTable
        data={rows}
        columns={columns}
        rowKey={(t) => t.id}
        loading={loading}
        searchPlaceholder="Search tender #, title, organization..."
        dateFilter={{ getDate: (t) => t.publication_date, label: 'Published' }}
        exportConfig={{
          fileName: 'tenders_register',
          title: 'Tender Register',
          sheetName: 'Tenders',
          mapRow: (t) => ({
            'Tender #': t.tender_number,
            Name: t.tender_name,
            Organization: t.organization_name,
            Address: t.address,
            Published: formatDate(t.publication_date),
            Deadline: formatDate(t.submission_deadline),
            'Bid Security (NPR)': t.bid_security_amount,
            'Security Status': t.bid_security_status,
            Result: t.tender_result,
          }),
        }}
      />

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Register New Tender">
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Tender Number (Auto)</label>
              <input type="text" value={form.tenderNumber} onChange={(e) => setForm({ ...form, tenderNumber: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] bg-slate-50 px-3 py-2 font-mono text-sm font-semibold dark:border-[#1f4236] dark:bg-[#142d24]" placeholder="TND-83/84-0001" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Tender Title</label>
              <input type="text" required value={form.tenderName} onChange={(e) => setForm({ ...form, tenderName: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Procuring Entity / Organization</label>
              <input type="text" required value={form.organizationName} onChange={(e) => setForm({ ...form, organizationName: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Contact Info</label>
              <input type="text" required value={form.contactInfo} onChange={(e) => setForm({ ...form, contactInfo: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Address</label>
              <input type="text" required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Publication Date</label>
              <input type="date" required value={form.publicationDate} onChange={(e) => setForm({ ...form, publicationDate: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Submission Deadline</label>
              <input type="date" required value={form.submissionDeadline} onChange={(e) => setForm({ ...form, submissionDeadline: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Bid Security Amount (NPR)</label>
              <input type="number" min="0" step="any" value={form.bidSecurityAmount} onChange={(e) => setForm({ ...form, bidSecurityAmount: Number(e.target.value) })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Bid Security & Result</label>
              <div className="grid grid-cols-2 gap-2">
                <select value={form.bidSecurityStatus} onChange={(e) => setForm({ ...form, bidSecurityStatus: e.target.value as TenderRow['bid_security_status'] })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]">
                  <option value="Pending">Pending</option>
                  <option value="Submitted">Submitted</option>
                  <option value="Released">Released</option>
                </select>
                <select value={form.tenderResult} onChange={(e) => setForm({ ...form, tenderResult: e.target.value as TenderRow['tender_result'] })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]">
                  <option value="Pending">Pending</option>
                  <option value="Win">Win</option>
                  <option value="Lose">Lose</option>
                </select>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-[#d8e2dc] p-3.5 dark:border-[#1f4236]">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Tender Items</span>
              <button
                type="button"
                onClick={() => setItems([...items, { itemName: '', unitName: 'PCS', quantity: 100, rate: 0 }])}
                className="text-xs font-semibold text-emerald-700 dark:text-green-300"
              >
                + Add Item
              </button>
            </div>
            <div className="space-y-2">
              {items.map((it, idx) => (
                <div key={idx} className="grid grid-cols-12 items-center gap-2 text-xs">
                  <select
                    value={it.itemId || ''}
                    onChange={(e) => {
                      const chosen = master?.items.find((m) => m.id === e.target.value);
                      const copy = [...items];
                      if (chosen) {
                        copy[idx] = {
                          ...copy[idx],
                          itemId: chosen.id,
                          itemName: chosen.item_name,
                          unitName: chosen.unit_symbol,
                          rate: chosen.standard_rate,
                        };
                      }
                      setItems(copy);
                    }}
                    className="col-span-4 rounded border border-[#d8e2dc] px-2 py-1.5 dark:border-[#1f4236]"
                  >
                    <option value="">Custom / Pick Item...</option>
                    {master?.items.map((m) => (
                      <option key={m.id} value={m.id}>{m.item_name}</option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    placeholder="Item Name"
                    value={it.itemName}
                    onChange={(e) => {
                      const copy = [...items];
                      copy[idx].itemName = e.target.value;
                      setItems(copy);
                    }}
                    className="col-span-3 rounded border border-[#d8e2dc] px-2 py-1.5 dark:border-[#1f4236]"
                  />
                  <input
                    type="number"
                    min="1"
                    required
                    placeholder="Qty"
                    value={it.quantity}
                    onChange={(e) => {
                      const copy = [...items];
                      copy[idx].quantity = Number(e.target.value);
                      setItems(copy);
                    }}
                    className="col-span-2 rounded border border-[#d8e2dc] px-2 py-1.5 tabular-nums dark:border-[#1f4236]"
                  />
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    placeholder="Rate"
                    value={it.rate}
                    onChange={(e) => {
                      const copy = [...items];
                      copy[idx].rate = Number(e.target.value);
                      setItems(copy);
                    }}
                    className="col-span-2 rounded border border-[#d8e2dc] px-2 py-1.5 tabular-nums dark:border-[#1f4236]"
                  />
                  <button
                    type="button"
                    disabled={items.length === 1}
                    onClick={() => setItems(items.filter((_, i) => i !== idx))}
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
            <button type="submit" className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600">Register Tender</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
