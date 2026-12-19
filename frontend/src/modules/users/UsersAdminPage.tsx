import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import { apiGet, apiPatch, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { formatDate } from '../../utils/formatters';

interface UserRow {
  id: string;
  username: string;
  email: string;
  full_name: string;
  department_name?: string;
  roles: string;
  is_active: number;
  last_login_at?: string;
}

interface RoleRow {
  id: string;
  code: string;
  name: string;
  description: string;
  permissionIds: string[];
}

interface AuditRow {
  id: string;
  username: string;
  action: string;
  module: string;
  details: string;
  created_at: string;
}

export const UsersAdminPage: React.FC = () => {
  const { master, refreshMaster } = useAuth();
  const { notifySuccess, notifyError } = useNotification();
  const [tab, setTab] = useState<'users' | 'rates' | 'audit'>('users');
  const [users, setUsers] = useState<UserRow[]>([]);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [form, setForm] = useState({
    username: '',
    email: '',
    fullName: '',
    password: '',
    departmentId: '',
    phone: '',
    roleId: '',
  });

  const [rateEdits, setRateEdits] = useState<Record<string, number>>({});

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [urData, aData] = await Promise.all([
        apiGet<{ users: UserRow[]; roles: RoleRow[] }>('/users'),
        apiGet<AuditRow[]>('/audit-logs'),
      ]);
      setUsers(urData.users);
      setRoles(urData.roles);
      setAuditLogs(aData);
      if (urData.roles.length && !form.roleId) {
        setForm((f) => ({ ...f, roleId: urData.roles[0].id }));
      }
    } catch (err) {
      notifyError('Failed to load security settings', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError, form.roleId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (master?.exchangeRates) {
      const next: Record<string, number> = {};
      master.exchangeRates.forEach((r) => {
        next[r.currency_code] = r.rate_to_npr;
      });
      setRateEdits(next);
    }
  }, [master]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/users', form);
      notifySuccess('User Created', `${form.username} added with BCrypt hashed credentials`);
      setModalOpen(false);
      setForm({ username: '', email: '', fullName: '', password: '', departmentId: '', phone: '', roleId: roles[0]?.id || '' });
      loadData();
    } catch (err) {
      notifyError('User creation failed', err instanceof Error ? err.message : '');
    }
  };

  const handleToggleUser = async (u: UserRow) => {
    try {
      await apiPatch(`/users/${u.id}/status`, { isActive: u.is_active !== 1 });
      notifySuccess('User Updated', `${u.username} status changed`);
      loadData();
    } catch (err) {
      notifyError('Update failed', err instanceof Error ? err.message : '');
    }
  };

  const handleSaveRate = async (currencyCode: string) => {
    try {
      await apiPatch(`/settings/exchange-rates/${currencyCode}`, {
        rateToNpr: Number(rateEdits[currencyCode]),
      });
      notifySuccess('Exchange Rate Updated', `${currencyCode} → NPR updated`);
      refreshMaster();
    } catch (err) {
      notifyError('Rate update failed', err instanceof Error ? err.message : '');
    }
  };

  const userCols: ColumnDef<UserRow>[] = [
    {
      key: 'username',
      header: 'Username / Full Name',
      render: (u) => (
        <div>
          <span className="font-mono text-xs font-semibold text-slate-900">{u.username}</span> ·{' '}
          <span className="font-medium text-slate-900">{u.full_name}</span>
          <span className="block text-xs text-slate-500">{u.email}</span>
        </div>
      ),
    },
    {
      key: 'roles',
      header: 'Assigned Role',
      render: (u) => <span className="text-xs font-semibold text-cyan-800">{u.roles}</span>,
    },
    {
      key: 'dept',
      header: 'Department',
      render: (u) => <span className="text-xs text-slate-600">{u.department_name || '—'}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (u) => <StatusBadge status={u.is_active === 1 ? 'Approved' : 'Cancelled'} />,
    },
    {
      key: 'actions',
      header: 'Action',
      align: 'right',
      render: (u) => (
        <button
          type="button"
          onClick={() => handleToggleUser(u)}
          className="rounded border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          {u.is_active === 1 ? 'Deactivate' : 'Activate'}
        </button>
      ),
    },
  ];

  const auditCols: ColumnDef<AuditRow>[] = [
    {
      key: 'time',
      header: 'Timestamp',
      render: (a) => <span className="font-mono text-xs">{a.created_at}</span>,
    },
    {
      key: 'user',
      header: 'Actor',
      render: (a) => <span className="font-mono text-xs font-semibold">{a.username}</span>,
    },
    {
      key: 'action',
      header: 'Module / Action',
      render: (a) => <span className="text-xs font-medium text-slate-800">{a.module} · {a.action}</span>,
    },
    {
      key: 'details',
      header: 'Details',
      render: (a) => <span className="text-xs text-slate-600">{a.details}</span>,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Users, RBAC Roles, FX Rates & Audit Trail"
        description="Manage role-based access control, NPR currency conversion rates, and immutable system audit logs."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
              <button
                type="button"
                onClick={() => setTab('users')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold ${tab === 'users' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
              >
                Users & Roles
              </button>
              <button
                type="button"
                onClick={() => setTab('rates')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold ${tab === 'rates' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
              >
                Exchange Rates
              </button>
              <button
                type="button"
                onClick={() => setTab('audit')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold ${tab === 'audit' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
              >
                Audit Logs
              </button>
            </div>
            {tab === 'users' && (
              <button
                type="button"
                onClick={() => setModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-cyan-700"
              >
                <Plus className="h-4 w-4" /> Add User
              </button>
            )}
          </div>
        }
      />

      {tab === 'users' && (
        <DataTable
          data={users}
          columns={userCols}
          rowKey={(u) => u.id}
          loading={loading}
          searchPlaceholder="Search username, email, role..."
          dateFilter={{ getDate: (u) => u.last_login_at, label: 'Last Login' }}
          exportConfig={{
            fileName: 'erp_users',
            title: 'ERP Users & Roles',
            sheetName: 'Users',
            mapRow: (u) => ({
              Username: u.username,
              'Full Name': u.full_name,
              Email: u.email,
              Role: u.roles,
              Department: u.department_name || '',
              Status: u.is_active === 1 ? 'Active' : 'Inactive',
              'Last Login': u.last_login_at || '',
            }),
          }}
        />
      )}

      {tab === 'rates' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="mb-3 text-sm font-semibold text-slate-900">Currency Exchange Rates to NPR</h3>
          <div className="divide-y divide-slate-100">
            {master?.exchangeRates.map((er) => (
              <div key={er.id} className="flex flex-wrap items-center justify-between gap-4 py-3 text-sm">
                <div>
                  <span className="font-mono font-bold text-slate-900">{er.currency_code}</span> · {er.currency_name}
                  <span className="block text-xs text-slate-500">Effective: {formatDate(er.effective_date)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="0.0001"
                    disabled={er.currency_code === 'NPR'}
                    value={rateEdits[er.currency_code] ?? er.rate_to_npr}
                    onChange={(e) => setRateEdits({ ...rateEdits, [er.currency_code]: Number(e.target.value) })}
                    className="w-32 rounded-lg border border-slate-200 px-3 py-1.5 text-right font-mono text-sm tabular-nums"
                  />
                  {er.currency_code !== 'NPR' && (
                    <button
                      type="button"
                      onClick={() => handleSaveRate(er.currency_code)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#0B192C] px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      <RefreshCw className="h-3 w-3" /> Update
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <DataTable
          data={auditLogs}
          columns={auditCols}
          rowKey={(a) => a.id}
          loading={loading}
          searchPlaceholder="Search actor, module, action..."
          dateFilter={{ getDate: (a) => a.created_at, label: 'Log Date' }}
          exportConfig={{
            fileName: 'system_audit_logs',
            title: 'System Audit Logs',
            sheetName: 'Audit Logs',
            mapRow: (a) => ({
              Timestamp: a.created_at,
              Actor: a.username,
              Module: a.module,
              Action: a.action,
              Details: a.details,
            }),
          }}
        />
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Create ERP User Account">
        <form onSubmit={handleCreateUser} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Username</label>
            <input type="text" required value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Full Name</label>
            <input type="text" required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Email</label>
            <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Initial Password</label>
            <input type="password" required minLength={6} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Role</label>
            <select required value={form.roleId} onChange={(e) => setForm({ ...form, roleId: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
              {roles.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Department</label>
            <select value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
              <option value="">Select Department...</option>
              {master?.departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700">Cancel</button>
            <button type="submit" className="rounded-lg bg-[#0B192C] px-4 py-2 text-sm font-semibold text-white">Create User</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
