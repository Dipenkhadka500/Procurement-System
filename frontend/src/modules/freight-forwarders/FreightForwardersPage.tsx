import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Pencil } from 'lucide-react';
import { apiGet, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import type { FreightForwarder } from '../../types/erp';

export const FreightForwardersPage: React.FC = () => {
  const { refreshMaster, hasPermission } = useAuth();
  const { notifySuccess, notifyError } = useNotification();
  const [rows, setRows] = useState<FreightForwarder[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [form, setForm] = useState({
    id: '',
    code: '',
    name: '',
    address: '',
    contactPerson: '',
    phone: '',
    email: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiGet<FreightForwarder[]>('/freight-forwarders');
      setRows(data);
    } catch (err) {
      notifyError('Failed to load forwarders', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/freight-forwarders', { ...form, id: form.id || undefined });
      notifySuccess('Freight Forwarder Saved', form.name);
      setModalOpen(false);
      await Promise.all([loadData(), refreshMaster()]);
    } catch (err) {
      notifyError('Save failed', err instanceof Error ? err.message : '');
    }
  };

  const columns: ColumnDef<FreightForwarder>[] = [
    {
      key: 'code',
      header: 'Code',
      sortable: true,
      sortValue: (r) => r.code,
      render: (r) => <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{r.code}</span>,
    },
    {
      key: 'name',
      header: 'Forwarder Name',
      sortable: true,
      sortValue: (r) => r.name,
      render: (r) => <span className="font-medium text-slate-900 dark:text-white">{r.name}</span>,
    },
    {
      key: 'address',
      header: 'Address',
      render: (r) => <span className="text-xs text-slate-600 dark:text-[#e2ebe6]">{r.address}</span>,
    },
    {
      key: 'contact',
      header: 'Contact & Email',
      render: (r) => (
        <div className="text-xs">
          <span className="block font-medium text-slate-800 dark:text-white">{r.contact_person} · {r.phone}</span>
          <span className="block text-slate-500 dark:text-[#e2ebe6]">{r.email}</span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) =>
        hasPermission('SUPPLIER_MANAGE', 'SHIPMENT_MANAGE') ? (
          <button
            type="button"
            onClick={() => {
              setForm({
                id: r.id,
                code: r.code,
                name: r.name,
                address: r.address,
                contactPerson: r.contact_person,
                phone: r.phone,
                email: r.email,
              });
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1 rounded border border-[#d8e2dc] px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]"
          >
            <Pencil className="h-3.5 w-3.5" /> Edit
          </button>
        ) : null,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Freight Forwarder Master"
        description="Clearing agents, port logistics partners, and customs brokers for import shipments."
        actions={
          hasPermission('SUPPLIER_MANAGE', 'SHIPMENT_MANAGE') && (
            <button
              type="button"
              onClick={async () => {
                let nextCode = '';
                try {
                  const res = await apiGet<{ code: string }>('/next-code/freight_forwarder');
                  nextCode = res?.code || '';
                } catch {
                  // backend auto-generates
                }
                setForm({ id: '', code: nextCode, name: '', address: '', contactPerson: '', phone: '', email: '' });
                setModalOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" />
              Add Forwarder
            </button>
          )
        }
      />

      <DataTable
        data={rows}
        columns={columns}
        rowKey={(r) => r.id}
        loading={loading}
        searchPlaceholder="Search forwarder code, name, contact..."
        dateFilter={{ getDate: (r) => (r as unknown as { created_at?: string }).created_at, label: 'Created' }}
        exportConfig={{
          fileName: 'freight_forwarders',
          title: 'Freight Forwarders',
          sheetName: 'Forwarders',
          mapRow: (r) => ({
            Code: r.code,
            Name: r.name,
            Address: r.address,
            Contact: r.contact_person,
            Phone: r.phone,
            Email: r.email,
          }),
        }}
      />

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={form.id ? 'Edit Freight Forwarder' : 'New Freight Forwarder'}>
        <form onSubmit={handleSave} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Code (Auto)</label>
            <input type="text" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] bg-slate-50 px-3 py-2 font-mono text-sm font-semibold dark:border-[#1f4236] dark:bg-[#142d24]" placeholder="FF-0001" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Forwarder Name</label>
            <input type="text" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Address</label>
            <input type="text" required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Contact Person</label>
            <input type="text" required value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Phone</label>
            <input type="text" required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Email</label>
            <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]">Cancel</button>
            <button type="submit" className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600">Save Forwarder</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
