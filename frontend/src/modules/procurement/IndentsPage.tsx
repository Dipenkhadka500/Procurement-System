import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Check, X, Trash2, FileSpreadsheet, FileText } from 'lucide-react';
import { apiGet, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { exportVoucherToExcel, exportVoucherToPdf, formatDate, formatNumber, todayIso } from '../../utils/formatters';

interface IndentRow {
  id: string;
  indent_number: string;
  indent_date: string;
  department_name: string;
  requester_name: string;
  required_delivery_date: string;
  priority: 'Low' | 'Medium' | 'High' | 'Urgent';
  status: string;
  remarks?: string;
  items: Array<{
    id: string;
    item_code: string;
    item_name: string;
    required_qty: number;
    unit_symbol: string;
    specification?: string;
  }>;
}

export const IndentsPage: React.FC = () => {
  const { master, hasPermission } = useAuth();
  const { notifySuccess, notifyError, confirmAction } = useNotification();
  const [rows, setRows] = useState<IndentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [indentDate, setIndentDate] = useState(todayIso());
  const [departmentId, setDepartmentId] = useState('');
  const [requiredDeliveryDate, setRequiredDeliveryDate] = useState(todayIso());
  const [priority, setPriority] = useState<'Low' | 'Medium' | 'High' | 'Urgent'>('Medium');
  const [remarks, setRemarks] = useState('');
  const [lines, setLines] = useState<Array<{ itemId: string; requiredQty: number; unitId: string; specification: string }>>([
    { itemId: '', requiredQty: 100, unitId: '', specification: '' },
  ]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiGet<IndentRow[]>('/indents');
      setRows(data);
    } catch (err) {
      notifyError('Failed to load indents', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (master?.departments.length && !departmentId) {
      setDepartmentId(master.departments[0].id);
    }
  }, [master, departmentId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const validLines = lines.filter((l) => l.itemId && l.requiredQty > 0);
    if (validLines.length === 0) {
      notifyError('Validation', 'Add at least one valid item line');
      return;
    }
    try {
      await apiPost('/indents', {
        indentDate,
        departmentId,
        requiredDeliveryDate,
        priority,
        remarks,
        items: validLines,
      });
      notifySuccess('Purchase Indent Created', 'Submitted for procurement approval');
      setModalOpen(false);
      setRemarks('');
      setLines([{ itemId: '', requiredQty: 100, unitId: '', specification: '' }]);
      loadData();
    } catch (err) {
      notifyError('Creation failed', err instanceof Error ? err.message : '');
    }
  };

  const handleDecision = async (row: IndentRow, action: 'APPROVED' | 'REJECTED') => {
    const ok = await confirmAction({
      title: `${action === 'APPROVED' ? 'Approve' : 'Reject'} ${row.indent_number}?`,
      message: `Confirm ${action.toLowerCase()} decision for purchase indent ${row.indent_number}.`,
      confirmLabel: action === 'APPROVED' ? 'Approve Indent' : 'Reject Indent',
      tone: action === 'REJECTED' ? 'danger' : 'primary',
    });
    if (!ok) return;
    try {
      await apiPost(`/indents/${row.id}/decision`, { action });
      notifySuccess('Indent Updated', `${row.indent_number} marked ${action}`);
      loadData();
    } catch (err) {
      notifyError('Decision failed', err instanceof Error ? err.message : '');
    }
  };

  const exportSingleIndent = (r: IndentRow, format: 'excel' | 'pdf') => {
    const headers = [
      { label: 'Indent Voucher #', value: r.indent_number },
      { label: 'Indent Date', value: formatDate(r.indent_date) },
      { label: 'Department', value: r.department_name },
      { label: 'Requester', value: r.requester_name },
      { label: 'Required Delivery', value: formatDate(r.required_delivery_date) },
      { label: 'Priority', value: r.priority },
      { label: 'Status', value: r.status },
      { label: 'Remarks', value: r.remarks || '—' },
    ];
    const lineItems = r.items.map((it) => ({
      item_code: it.item_code,
      item_name: it.item_name,
      qty: it.required_qty,
      unit: it.unit_symbol,
      specification: it.specification || '',
    }));
    const file = `indent_voucher_${r.indent_number.replace(/\//g, '-')}`;
    if (format === 'excel') exportVoucherToExcel(`Purchase Indent — ${r.indent_number}`, headers, lineItems, file);
    else exportVoucherToPdf(`Purchase Indent — ${r.indent_number}`, headers, lineItems, file);
  };

  const columns: ColumnDef<IndentRow>[] = [
    {
      key: 'indent_number',
      header: 'Indent No.',
      sortable: true,
      sortValue: (r) => r.indent_number,
      render: (r) => <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{r.indent_number}</span>,
    },
    {
      key: 'indent_date',
      header: 'Date',
      sortable: true,
      sortValue: (r) => r.indent_date,
      render: (r) => <span className="font-mono text-xs">{formatDate(r.indent_date)}</span>,
    },
    {
      key: 'department',
      header: 'Department / Requester',
      render: (r) => (
        <div>
          <span className="block font-medium text-slate-900 dark:text-white">{r.department_name}</span>
          <span className="block text-xs text-slate-500 dark:text-[#e2ebe6]">{r.requester_name}</span>
        </div>
      ),
    },
    {
      key: 'items',
      header: 'Requested Items',
      render: (r) => (
        <div className="space-y-0.5 text-xs">
          {r.items.map((it) => (
            <div key={it.id} className="flex items-center justify-between gap-3">
              <span className="text-slate-700 dark:text-[#f1f5f3]">
                <span className="font-mono text-slate-500 dark:text-[#e2ebe6]">{it.item_code}</span> · {it.item_name}
              </span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums dark:text-white">
                {formatNumber(it.required_qty)} {it.unit_symbol}
              </span>
            </div>
          ))}
        </div>
      ),
    },
    {
      key: 'delivery',
      header: 'Required By',
      sortable: true,
      sortValue: (r) => r.required_delivery_date,
      render: (r) => <span className="font-mono text-xs">{formatDate(r.required_delivery_date)}</span>,
    },
    {
      key: 'priority',
      header: 'Priority',
      render: (r) => <StatusBadge status={r.priority} />,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: 'actions',
      header: 'Workflow',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center gap-1">
          {r.status === 'Pending' && hasPermission('INDENT_APPROVE') && (
            <>
              <button
                type="button"
                onClick={() => handleDecision(r, 'APPROVED')}
                className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
              >
                <Check className="h-3.5 w-3.5" /> Approve
              </button>
              <button
                type="button"
                onClick={() => handleDecision(r, 'REJECTED')}
                className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100 dark:border-red-800/70 dark:bg-red-950/40 dark:text-red-300"
              >
                <X className="h-3.5 w-3.5" /> Reject
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => exportSingleIndent(r, 'excel')}
            title="Export Indent Voucher Excel"
            className="rounded border border-[#d8e2dc] p-1 text-emerald-700 hover:bg-emerald-50 dark:border-[#1f4236] dark:text-green-300 dark:hover:bg-emerald-950/60"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => exportSingleIndent(r, 'pdf')}
            title="Export Indent Voucher PDF"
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
        title="Purchase Indent Management"
        description="Departmental material requisitions, delivery deadlines, and procurement approval tracking."
        actions={
          hasPermission('INDENT_MANAGE') && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              New Purchase Indent
            </button>
          )
        }
      />

      <DataTable
        data={rows}
        columns={columns}
        rowKey={(r) => r.id}
        loading={loading}
        searchPlaceholder="Search indent number, department, or item..."
        dateFilter={{ getDate: (r) => r.indent_date, label: 'Indent Date' }}
        exportConfig={{
          fileName: 'purchase_indents',
          title: 'Purchase Indents',
          sheetName: 'Indents',
          mapRow: (r) => ({
            'Indent #': r.indent_number,
            Date: formatDate(r.indent_date),
            Department: r.department_name,
            Requester: r.requester_name,
            'Required By': formatDate(r.required_delivery_date),
            Priority: r.priority,
            Items: r.items.map((it) => `${it.item_code}(${it.required_qty} ${it.unit_symbol})`).join(', '),
            Status: r.status,
          }),
        }}
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Create Purchase Indent"
        subtitle="Request raw materials, packing supplies, or store spares for procurement."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Indent Date</label>
              <input
                type="date"
                required
                value={indentDate}
                onChange={(e) => setIndentDate(e.target.value)}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Department</label>
              <select
                required
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              >
                {master?.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Required Delivery Date</label>
              <input
                type="date"
                required
                value={requiredDeliveryDate}
                onChange={(e) => setRequiredDeliveryDate(e.target.value)}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as 'Low' | 'Medium' | 'High' | 'Urgent')}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              >
                <option value="Low">Low</option>
                <option value="Medium">Medium</option>
                <option value="High">High</option>
                <option value="Urgent">Urgent</option>
              </select>
            </div>
          </div>

          <div className="rounded-lg border border-[#d8e2dc] p-3.5 dark:border-[#1f4236]">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Indent Line Items</span>
              <button
                type="button"
                onClick={() => setLines([...lines, { itemId: '', requiredQty: 1, unitId: '', specification: '' }])}
                className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 dark:text-green-300"
              >
                + Add Item Row
              </button>
            </div>
            <div className="space-y-2.5">
              {lines.map((line, idx) => (
                <div key={idx} className="grid gap-2 sm:grid-cols-12 items-center">
                  <select
                    required
                    value={line.itemId}
                    onChange={(e) => {
                      const chosen = master?.items.find((i) => i.id === e.target.value);
                      const copy = [...lines];
                      copy[idx] = {
                        ...copy[idx],
                        itemId: e.target.value,
                        unitId: chosen?.unit_id || '',
                      };
                      setLines(copy);
                    }}
                    className="sm:col-span-5 rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-sm dark:border-[#1f4236]"
                  >
                    <option value="">Select Item...</option>
                    {master?.items.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.item_code} — {it.item_name} ({it.unit_symbol})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    required
                    value={line.requiredQty}
                    onChange={(e) => {
                      const copy = [...lines];
                      copy[idx].requiredQty = Number(e.target.value);
                      setLines(copy);
                    }}
                    className="sm:col-span-2 rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-sm tabular-nums dark:border-[#1f4236]"
                    placeholder="Qty"
                  />
                  <input
                    type="text"
                    value={line.specification}
                    onChange={(e) => {
                      const copy = [...lines];
                      copy[idx].specification = e.target.value;
                      setLines(copy);
                    }}
                    className="sm:col-span-4 rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-sm dark:border-[#1f4236]"
                    placeholder="Specification / Grade"
                  />
                  <button
                    type="button"
                    disabled={lines.length === 1}
                    onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                    className="sm:col-span-1 flex justify-center text-slate-400 hover:text-red-600 disabled:opacity-30 dark:text-orange-200"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Remarks</label>
            <textarea
              rows={2}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              placeholder="Purpose or production batch justification"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600"
            >
              Submit Indent
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
