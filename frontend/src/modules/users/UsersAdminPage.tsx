import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  Edit2,
  FileDown,
  FileSpreadsheet,
  History,
  KeyRound,
  Plus,
  Printer,
  Save,
  Search,
  Shield,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { exportRowsToExcel, exportRowsToPdf, todayIso } from '../../utils/formatters';

interface UserRow {
  id: string;
  username: string;
  email: string;
  full_name: string;
  phone?: string;
  department_id?: string;
  department_name?: string;
  roles: string;
  roleIds: string[];
  roleCodes: string[];
  is_active: number;
  last_login_at?: string;
  totp_enabled?: number;
  totp_period?: number;
  totp_verified_at?: string | null;
  backup_codes_remaining?: number;
}

interface RoleRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  user_count?: number;
  permissionIds: string[];
}

interface PermissionRow {
  id: string;
  code: string;
  module: string;
  action: string;
  description: string;
}

interface AuditRow {
  id: string;
  username: string;
  action: string;
  module: string;
  details: string;
  created_at: string;
}

interface ExchangeRateHistoryRow {
  id: string;
  effective_date: string;
  usd_rate: number;
  inr_rate: number;
  eur_rate: number;
  gbp_rate: number;
  cny_rate: number;
  remarks: string | null;
  updated_by: string | null;
  updated_by_name: string | null;
  created_at: string;
  updated_at: string;
}

interface ExchangeRateLookupResponse {
  effectiveDate: string;
  isExact: boolean;
  sourceDate: string | null;
  record: ExchangeRateHistoryRow | null;
}

const MODULE_LABELS: Record<string, string> = {
  dashboard: 'Executive Dashboard',
  procurement: 'Purchase Indents',
  suppliers: 'Suppliers & Freight Forwarders',
  quotations: 'Quotations & PI',
  'purchase-orders': 'Purchase Orders',
  payments: 'LC / TT Payments',
  shipments: 'Freight Quotations & Import Shipments',
  tenders: 'Tender Management & Tracking',
  items: 'Item Master, UOM & Warehouses',
  inventory: 'Inventory Ledger',
  grn: 'Goods Receipt (GRN)',
  bom: 'Bill of Materials',
  production: 'Production Process',
  dispatch: 'Dispatch Management',
  reports: 'Reports & Exports',
  users: 'Users, Roles & Settings',
};

function formatDateTimeDisplay(raw?: string | null): string {
  if (!raw) return '—';
  const normalized = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString('en-US', {
    month: 'numeric',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

function formatFxRate(val: number, decimals: number): string {
  return Number(val || 0).toFixed(decimals);
}

export const UsersAdminPage: React.FC = () => {
  const { user: currentUser, master, refreshMaster } = useAuth();
  const { notifySuccess, notifyError } = useNotification();
  const [tab, setTab] = useState<'users' | 'roles' | 'rates' | 'audit'>('users');

  const [users, setUsers] = useState<UserRow[]>([]);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [permissions, setPermissions] = useState<PermissionRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [fxHistory, setFxHistory] = useState<ExchangeRateHistoryRow[]>([]);
  const [loading, setLoading] = useState(true);

  // User Create / Edit Modal
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [userForm, setUserForm] = useState({
    username: '',
    email: '',
    fullName: '',
    password: '',
    departmentId: '',
    phone: '',
    roleIds: [] as string[],
    isActive: true,
  });

  // Role Create / Edit Modal
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [reset2faTarget, setReset2faTarget] = useState<UserRow | null>(null);
  const [resetting2fa, setResetting2fa] = useState(false);
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [editingRoleCode, setEditingRoleCode] = useState<string>('');
  const [roleForm, setRoleForm] = useState({
    name: '',
    code: '',
    description: '',
    permissionIds: [] as string[],
  });

  // Date-wise Exchange Rate Form State
  const [fxDate, setFxDate] = useState<string>(todayIso());
  const [fxLookupMeta, setFxLookupMeta] = useState<{
    isExact: boolean;
    sourceDate: string | null;
  }>({ isExact: false, sourceDate: null });
  const [fxForm, setFxForm] = useState({
    usdRate: '135.5',
    inrRate: '1.6015',
    eurRate: '146.2',
    gbpRate: '172.8',
    cnyRate: '18.6',
    remarks: '',
    recalculateExisting: true,
  });
  const [fxSearch, setFxSearch] = useState('');
  const [savingFx, setSavingFx] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [urData, aData, fxData] = await Promise.all([
        apiGet<{ users: UserRow[]; roles: RoleRow[]; permissions: PermissionRow[] }>('/users'),
        apiGet<AuditRow[]>('/audit-logs'),
        apiGet<ExchangeRateHistoryRow[]>('/settings/exchange-rate-history'),
      ]);
      setUsers(urData.users);
      setRoles(urData.roles);
      setPermissions(urData.permissions || []);
      setAuditLogs(aData);
      setFxHistory(fxData);
    } catch (err) {
      notifyError('Failed to load administration data', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const loadFxForDate = useCallback(
    async (targetDate: string) => {
      if (!targetDate) return;
      try {
        const res = await apiGet<ExchangeRateLookupResponse>('/settings/exchange-rate-history', {
          date: targetDate,
        });
        setFxLookupMeta({ isExact: res.isExact, sourceDate: res.sourceDate });
        if (res.record) {
          setFxForm((prev) => ({
            ...prev,
            usdRate: String(res.record!.usd_rate),
            inrRate: String(res.record!.inr_rate),
            eurRate: String(res.record!.eur_rate),
            gbpRate: String(res.record!.gbp_rate),
            cnyRate: String(res.record!.cny_rate),
            remarks: res.isExact ? res.record!.remarks || '' : '',
          }));
        }
      } catch (err) {
        notifyError('Failed to load date rate', err instanceof Error ? err.message : '');
      }
    },
    [notifyError]
  );

  useEffect(() => {
    if (tab === 'rates') {
      loadFxForDate(fxDate);
    }
  }, [tab, fxDate, loadFxForDate]);

  // Group permissions by module for matrix checkboxes
  const permissionsByModule = useMemo(() => {
    const map = new Map<string, PermissionRow[]>();
    permissions.forEach((p) => {
      const list = map.get(p.module) || [];
      list.push(p);
      map.set(p.module, list);
    });
    return Array.from(map.entries());
  }, [permissions]);

  const permissionById = useMemo(() => {
    const map = new Map<string, PermissionRow>();
    permissions.forEach((p) => map.set(p.id, p));
    return map;
  }, [permissions]);

  // Preview of granted modules for the currently selected role(s) in the User modal
  const userModalGrantedModules = useMemo(() => {
    const permIds = new Set<string>();
    let isSuper = false;
    userForm.roleIds.forEach((rid) => {
      const r = roles.find((item) => item.id === rid);
      if (!r) return;
      if (r.code === 'SUPER_ADMIN') isSuper = true;
      r.permissionIds.forEach((pid) => permIds.add(pid));
    });
    if (isSuper) return ['All Modules (Full Super Admin Access)'];
    const modules = new Set<string>();
    permIds.forEach((pid) => {
      const p = permissionById.get(pid);
      if (p) modules.add(MODULE_LABELS[p.module] || p.module);
    });
    return Array.from(modules);
  }, [userForm.roleIds, roles, permissionById]);

  const filteredFxHistory = useMemo(() => {
    const q = fxSearch.trim().toLowerCase();
    if (!q) return fxHistory;
    return fxHistory.filter(
      (r) =>
        r.effective_date.toLowerCase().includes(q) ||
        String(r.usd_rate).includes(q) ||
        String(r.inr_rate).includes(q) ||
        String(r.eur_rate).includes(q) ||
        String(r.gbp_rate).includes(q) ||
        String(r.cny_rate).includes(q) ||
        (r.remarks || '').toLowerCase().includes(q) ||
        (r.updated_by_name || '').toLowerCase().includes(q)
    );
  }, [fxHistory, fxSearch]);

  // ======================== USER HANDLERS ========================

  const openCreateUser = () => {
    setEditingUserId(null);
    const nonSuper = roles.find((r) => r.code !== 'SUPER_ADMIN') || roles[0];
    setUserForm({
      username: '',
      email: '',
      fullName: '',
      password: '',
      departmentId: '',
      phone: '',
      roleIds: nonSuper ? [nonSuper.id] : [],
      isActive: true,
    });
    setUserModalOpen(true);
  };

  const openEditUser = (u: UserRow) => {
    setEditingUserId(u.id);
    setUserForm({
      username: u.username,
      email: u.email,
      fullName: u.full_name,
      password: '',
      departmentId: u.department_id || '',
      phone: u.phone || '',
      roleIds: u.roleIds || [],
      isActive: u.is_active === 1,
    });
    setUserModalOpen(true);
  };

  const handleConfirmReset2fa = async () => {
    if (!reset2faTarget) return;
    setResetting2fa(true);
    try {
      await apiPost(`/users/${reset2faTarget.id}/reset-2fa`);
      notifySuccess(
        'Authenticator Reset',
        `${reset2faTarget.username} will scan a new QR code on next sign-in.`
      );
      setReset2faTarget(null);
      await loadData();
    } catch (err) {
      notifyError('Reset 2FA failed', err instanceof Error ? err.message : '');
    } finally {
      setResetting2fa(false);
    }
  };

  const toggleUserRoleSelection = (roleId: string) => {
    setUserForm((prev) => {
      const exists = prev.roleIds.includes(roleId);
      const next = exists ? prev.roleIds.filter((id) => id !== roleId) : [...prev.roleIds, roleId];
      return { ...prev, roleIds: next };
    });
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (userForm.roleIds.length === 0) {
      notifyError('Role required', 'Select at least one role to define module access.');
      return;
    }
    try {
      if (editingUserId) {
        await apiPatch(`/users/${editingUserId}`, {
          username: userForm.username.trim(),
          email: userForm.email.trim(),
          fullName: userForm.fullName.trim(),
          password: userForm.password.trim() || undefined,
          departmentId: userForm.departmentId || undefined,
          phone: userForm.phone.trim() || undefined,
          roleIds: userForm.roleIds,
          isActive: userForm.isActive,
        });
        notifySuccess(
          'User Updated',
          `${userForm.username}${userForm.password.trim() ? ' updated with new password' : ' access & profile saved'}`
        );
      } else {
        await apiPost('/users', {
          username: userForm.username.trim(),
          email: userForm.email.trim(),
          fullName: userForm.fullName.trim(),
          password: userForm.password,
          departmentId: userForm.departmentId || undefined,
          phone: userForm.phone.trim() || undefined,
          roleIds: userForm.roleIds,
        });
        notifySuccess('User Created', `${userForm.username} can now sign in with assigned module access`);
      }
      setUserModalOpen(false);
      loadData();
    } catch (err) {
      notifyError(editingUserId ? 'Update failed' : 'User creation failed', err instanceof Error ? err.message : '');
    }
  };

  const handleToggleUser = async (u: UserRow) => {
    try {
      await apiPatch(`/users/${u.id}/status`, { isActive: u.is_active !== 1 });
      notifySuccess('User Updated', `${u.username} is now ${u.is_active === 1 ? 'Inactive' : 'Active'}`);
      loadData();
    } catch (err) {
      notifyError('Update failed', err instanceof Error ? err.message : '');
    }
  };

  // ======================== ROLE HANDLERS ========================

  const openCreateRole = () => {
    setEditingRoleId(null);
    setEditingRoleCode('');
    setRoleForm({
      name: '',
      code: '',
      description: '',
      permissionIds: [],
    });
    setRoleModalOpen(true);
  };

  const openEditRole = (r: RoleRow) => {
    setEditingRoleId(r.id);
    setEditingRoleCode(r.code);
    setRoleForm({
      name: r.name,
      code: r.code,
      description: r.description || '',
      permissionIds: [...r.permissionIds],
    });
    setRoleModalOpen(true);
  };

  const toggleRolePermission = (permId: string) => {
    setRoleForm((prev) => {
      const exists = prev.permissionIds.includes(permId);
      return {
        ...prev,
        permissionIds: exists ? prev.permissionIds.filter((id) => id !== permId) : [...prev.permissionIds, permId],
      };
    });
  };

  const toggleModulePermissions = (perms: PermissionRow[]) => {
    const ids = perms.map((p) => p.id);
    setRoleForm((prev) => {
      const allSelected = ids.every((id) => prev.permissionIds.includes(id));
      if (allSelected) {
        return { ...prev, permissionIds: prev.permissionIds.filter((id) => !ids.includes(id)) };
      }
      return { ...prev, permissionIds: Array.from(new Set([...prev.permissionIds, ...ids])) };
    });
  };

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingRoleId) {
        await apiPatch(`/roles/${editingRoleId}`, {
          name: roleForm.name.trim(),
          description: roleForm.description.trim() || undefined,
          permissionIds: roleForm.permissionIds,
        });
        notifySuccess('Role Updated', `${roleForm.name} permissions saved`);
      } else {
        await apiPost('/roles', {
          name: roleForm.name.trim(),
          code: roleForm.code.trim() || undefined,
          description: roleForm.description.trim() || undefined,
          permissionIds: roleForm.permissionIds,
        });
        notifySuccess('Role Created', `${roleForm.name} created with ${roleForm.permissionIds.length} permissions`);
      }
      setRoleModalOpen(false);
      loadData();
    } catch (err) {
      notifyError('Role save failed', err instanceof Error ? err.message : '');
    }
  };

  const handleDeleteRole = async (r: RoleRow) => {
    try {
      await apiDelete(`/roles/${r.id}`);
      notifySuccess('Role Deleted', `${r.name} removed`);
      loadData();
    } catch (err) {
      notifyError('Cannot delete role', err instanceof Error ? err.message : '');
    }
  };

  // ======================== DATE-WISE EXCHANGE RATE HANDLERS ========================

  const handleSaveDateRate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingFx(true);
    try {
      const res = await apiPost<{
        record: ExchangeRateHistoryRow;
        recalculated: {
          posUpdated: number;
          paymentsUpdated: number;
          freightQuotesUpdated: number;
          grnsUpdated: number;
        };
      }>('/settings/exchange-rate-history', {
        effectiveDate: fxDate,
        usdRate: Number(fxForm.usdRate),
        inrRate: Number(fxForm.inrRate),
        eurRate: Number(fxForm.eurRate),
        gbpRate: Number(fxForm.gbpRate),
        cnyRate: Number(fxForm.cnyRate),
        remarks: fxForm.remarks.trim() || undefined,
        recalculateExisting: fxForm.recalculateExisting,
      });
      const rec = res.data.recalculated;
      const totalRecalc = rec.posUpdated + rec.paymentsUpdated + rec.freightQuotesUpdated + rec.grnsUpdated;
      notifySuccess(
        'Exchange Rate Saved',
        totalRecalc > 0
          ? `Rates locked for ${fxDate}. Recalculated ${totalRecalc} existing record(s).`
          : `Rates locked for ${fxDate}.`
      );
      setFxLookupMeta({ isExact: true, sourceDate: fxDate });
      await Promise.all([loadData(), refreshMaster()]);
    } catch (err) {
      notifyError('Failed to save exchange rate', err instanceof Error ? err.message : '');
    } finally {
      setSavingFx(false);
    }
  };

  const handleEditFxRow = (row: ExchangeRateHistoryRow) => {
    setFxDate(row.effective_date);
    setFxLookupMeta({ isExact: true, sourceDate: row.effective_date });
    setFxForm((prev) => ({
      ...prev,
      usdRate: String(row.usd_rate),
      inrRate: String(row.inr_rate),
      eurRate: String(row.eur_rate),
      gbpRate: String(row.gbp_rate),
      cnyRate: String(row.cny_rate),
      remarks: row.remarks || '',
    }));
  };

  const handleDeleteFxRow = async (row: ExchangeRateHistoryRow) => {
    try {
      await apiDelete(`/settings/exchange-rate-history/${row.effective_date}`);
      notifySuccess('Rate Deleted', `Removed exchange rate entry for ${row.effective_date}`);
      await Promise.all([loadData(), refreshMaster()]);
      if (fxDate === row.effective_date) {
        loadFxForDate(fxDate);
      }
    } catch (err) {
      notifyError('Delete failed', err instanceof Error ? err.message : '');
    }
  };

  const mapFxExportRow = (r: ExchangeRateHistoryRow) => ({
    'Effective Date': r.effective_date,
    '1 USD (NPR)': formatFxRate(r.usd_rate, 2),
    '1 INR (NPR)': formatFxRate(r.inr_rate, 4),
    '1 EUR (NPR)': formatFxRate(r.eur_rate, 2),
    '1 GBP (NPR)': formatFxRate(r.gbp_rate, 2),
    '1 CNY (NPR)': formatFxRate(r.cny_rate, 2),
    Remarks: r.remarks || '',
    'Updated By': r.updated_by_name || 'system',
    'Updated At': formatDateTimeDisplay(r.updated_at),
  });

  const handleExportFxExcel = () => {
    exportRowsToExcel(filteredFxHistory.map(mapFxExportRow), 'date_wise_exchange_rates', 'Exchange Rates');
  };

  const handleExportFxPdf = () => {
    exportRowsToPdf(
      'Date–Wise Currency Exchange Rate Register (Base: NPR)',
      filteredFxHistory.map(mapFxExportRow),
      'date_wise_exchange_rates'
    );
  };

  // ======================== TABLE COLUMNS ========================

  const userCols: ColumnDef<UserRow>[] = [
    {
      key: 'username',
      header: 'Username / Full Name',
      render: (u) => (
        <div>
          <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{u.username}</span> ·{' '}
          <span className="font-medium text-slate-900 dark:text-white">{u.full_name}</span>
          <span className="block text-xs text-slate-500 dark:text-[#e2ebe6]">{u.email}</span>
        </div>
      ),
    },
    {
      key: 'roles',
      header: 'Assigned Role(s)',
      render: (u) => (
        <div className="flex flex-wrap gap-1">
          {(u.roles || '').split(', ').filter(Boolean).map((roleName) => (
            <span
              key={roleName}
              className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
            >
              {roleName}
            </span>
          ))}
        </div>
      ),
    },
    {
      key: 'dept',
      header: 'Department',
      render: (u) => <span className="text-xs text-slate-600 dark:text-[#e2ebe6]">{u.department_name || '—'}</span>,
    },
    {
      key: 'totp',
      header: 'Authenticator (2FA)',
      render: (u) =>
        u.totp_enabled === 1 ? (
          <div className="text-xs">
            <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300">
              Active ({u.totp_period === 60 ? '60s' : '30s'})
            </span>
            <span className="mt-0.5 block text-[10px] text-slate-500 dark:text-[#d5e3dc]">
              {u.backup_codes_remaining ?? 0} backup code(s) left
            </span>
          </div>
        ) : (
          <span className="inline-flex items-center rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
            Setup on login
          </span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (u) => <StatusBadge status={u.is_active === 1 ? 'Approved' : 'Cancelled'} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (u) => (
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => openEditUser(u)}
            className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50/60 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-green-300"
          >
            <Edit2 className="h-3 w-3" /> Edit / Access
          </button>
          {u.totp_enabled === 1 && (
            <button
              type="button"
              onClick={() => setReset2faTarget(u)}
              className="rounded border border-amber-200 bg-amber-50/60 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200"
            >
              Reset 2FA
            </button>
          )}
          <button
            type="button"
            disabled={u.id === currentUser?.id}
            onClick={() => handleToggleUser(u)}
            className="rounded border border-[#d8e2dc] px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-[#1f4236] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]"
          >
            {u.is_active === 1 ? 'Deactivate' : 'Activate'}
          </button>
        </div>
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
      render: (a) => (
        <span className="text-xs font-medium text-slate-800 dark:text-white">
          {a.module} · {a.action}
        </span>
      ),
    },
    {
      key: 'details',
      header: 'Details',
      render: (a) => <span className="text-xs text-slate-600 dark:text-[#e2ebe6]">{a.details}</span>,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Users, Roles, Exchange Rates & Audit Trail"
        description="Manage login credentials, custom role-based module access, date-wise NPR exchange rates, and system audit logs."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
              <button
                type="button"
                onClick={() => setTab('users')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  tab === 'users' ? 'bg-white text-slate-900 shadow-sm dark:bg-[#0f221b] dark:text-white' : 'text-slate-600 hover:text-slate-900 dark:text-[#e2ebe6] dark:hover:text-[#ebf5f0]'
                }`}
              >
                Users
              </button>
              <button
                type="button"
                onClick={() => setTab('roles')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  tab === 'roles' ? 'bg-white text-slate-900 shadow-sm dark:bg-[#0f221b] dark:text-white' : 'text-slate-600 hover:text-slate-900 dark:text-[#e2ebe6] dark:hover:text-[#ebf5f0]'
                }`}
              >
                Roles & Permissions
              </button>
              <button
                type="button"
                onClick={() => setTab('rates')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  tab === 'rates' ? 'bg-white text-slate-900 shadow-sm dark:bg-[#0f221b] dark:text-white' : 'text-slate-600 hover:text-slate-900 dark:text-[#e2ebe6] dark:hover:text-[#ebf5f0]'
                }`}
              >
                Exchange Rates
              </button>
              <button
                type="button"
                onClick={() => setTab('audit')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  tab === 'audit' ? 'bg-white text-slate-900 shadow-sm dark:bg-[#0f221b] dark:text-white' : 'text-slate-600 hover:text-slate-900 dark:text-[#e2ebe6] dark:hover:text-[#ebf5f0]'
                }`}
              >
                Audit Logs
              </button>
            </div>

            {tab === 'users' && (
              <button
                type="button"
                onClick={openCreateUser}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <UserPlus className="h-4 w-4" /> Add User
              </button>
            )}
            {tab === 'roles' && (
              <button
                type="button"
                onClick={openCreateRole}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0d2b22] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600"
              >
                <Plus className="h-4 w-4" /> Create Role
              </button>
            )}
          </div>
        }
      />

      {/* ======================== TAB: USERS ======================== */}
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
              Phone: u.phone || '',
              Roles: u.roles,
              Department: u.department_name || '',
              Status: u.is_active === 1 ? 'Active' : 'Inactive',
              'Last Login': u.last_login_at || '',
            }),
          }}
        />
      )}

      {/* ======================== TAB: ROLES & PERMISSIONS ======================== */}
      {tab === 'roles' && (
        <div className="grid gap-4 md:grid-cols-2">
          {roles.map((role) => {
            const isSuper = role.code === 'SUPER_ADMIN';
            const grantedModules = isSuper
              ? ['All Modules']
              : Array.from(
                  new Set(
                    role.permissionIds
                      .map((pid) => permissionById.get(pid)?.module)
                      .filter(Boolean)
                      .map((m) => MODULE_LABELS[m as string] || (m as string))
                  )
                );

            return (
              <div
                key={role.id}
                className="flex flex-col justify-between rounded-xl border border-[#d8e2dc] bg-white p-5 shadow-xs dark:border-[#1f4236] dark:bg-[#0f221b]"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Shield className="h-4 w-4 shrink-0 text-emerald-600 dark:text-green-300" />
                        <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">{role.name}</h3>
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-[#e2ebe6]">{role.code}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditRole(role)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]"
                      >
                        <Edit2 className="h-3.5 w-3.5" /> Edit Permissions
                      </button>
                      {!isSuper && (
                        <button
                          type="button"
                          onClick={() => handleDeleteRole(role)}
                          title="Delete role"
                          className="rounded-lg border border-red-200 p-1.5 text-red-600 hover:bg-red-50 dark:border-red-800/70 dark:hover:bg-red-950/60 dark:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="mt-2.5 text-xs leading-relaxed text-slate-600 dark:text-[#e2ebe6]">
                    {role.description || 'Custom role with tailored module access.'}
                  </p>

                  <div className="mt-3.5 flex flex-wrap gap-1.5">
                    {grantedModules.slice(0, 6).map((mod) => (
                      <span
                        key={mod}
                        className="rounded border border-[#d8e2dc] bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-[#f1f5f3]"
                      >
                        {mod}
                      </span>
                    ))}
                    {grantedModules.length > 6 && (
                      <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300">
                        +{grantedModules.length - 6} more
                      </span>
                    )}
                    {grantedModules.length === 0 && (
                      <span className="text-[11px] text-amber-700 dark:text-orange-300">No module permissions selected yet</span>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-[#e9efeb] pt-3 text-xs text-slate-500 dark:border-[#1b3a30] dark:text-[#e2ebe6]">
                  <span>
                    <strong className="font-semibold text-slate-800 dark:text-white">{role.permissionIds.length}</strong> /{' '}
                    {permissions.length} permissions enabled
                  </span>
                  <span>
                    <strong className="font-semibold text-slate-800 dark:text-white">{role.user_count || 0}</strong> assigned user(s)
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ======================== TAB: DATE-WISE EXCHANGE RATES ======================== */}
      {tab === 'rates' && (
        <div className="space-y-5">
          {/* Top Setup Card (matching reference design) */}
          <form
            onSubmit={handleSaveDateRate}
            className="rounded-xl border border-[#d8e2dc] bg-white p-6 shadow-xs dark:border-[#1f4236] dark:bg-[#0f221b]"
          >
            <div className="mb-3">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Date–Wise Currency Exchange Rate Setup (Base: NPR)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-[#e2ebe6]">
                Configure exchange rates per effective date. Quotations, Purchase Orders, and Import LC/TT entries
                automatically apply the rate for their transaction date (or the latest prior configured date).
              </p>
            </div>

            {/* Print / Excel / PDF Action Buttons */}
            <div className="mb-5 flex flex-wrap items-center gap-2 print:hidden">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#2b5747] dark:bg-[#0f221b] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]"
              >
                <Printer className="h-3.5 w-3.5" /> Print
              </button>
              <button
                type="button"
                onClick={handleExportFxExcel}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500 bg-white px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:bg-[#0f221b] dark:text-green-300 dark:hover:bg-emerald-950/60"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
              </button>
              <button
                type="button"
                onClick={handleExportFxPdf}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400 bg-white px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:bg-[#0f221b] dark:border-red-500/80 dark:text-red-300 dark:hover:bg-red-950/60"
              >
                <FileDown className="h-3.5 w-3.5" /> PDF
              </button>
            </div>

            {/* Effective Date + Status Banner */}
            <div className="mb-5 grid gap-3 lg:grid-cols-[260px_1fr] lg:items-end">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                  Effective Date <span className="text-rose-500 dark:text-red-400">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={fxDate}
                  onChange={(e) => setFxDate(e.target.value)}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-[#1f4236] dark:text-white"
                />
              </div>

              <div className="rounded-lg border border-[#d8e2dc] bg-slate-50/70 px-3.5 py-2.5 text-xs dark:border-[#1f4236]">
                {fxLookupMeta.isExact ? (
                  <div className="flex items-center gap-2 text-emerald-700 dark:text-green-300">
                    <Check className="h-4 w-4 shrink-0" />
                    <span>
                      <strong className="font-semibold">Custom rate saved for {fxDate}</strong>{' '}
                      <span className="text-slate-600 dark:text-[#e2ebe6]">
                        Adjust values below and click Save to update locked rates for this date.
                      </span>
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-orange-300">
                      <History className="h-3.5 w-3.5 shrink-0" />
                      No custom rate saved for {fxDate}
                    </span>
                    <span className="text-slate-600 dark:text-[#e2ebe6]">
                      {fxLookupMeta.sourceDate
                        ? `Pre-filled from Effective Prior Date (${fxLookupMeta.sourceDate}). Adjust and save to lock rates for this date.`
                        : 'Enter rates and save to establish the baseline for this date.'}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* 6-Column Currency Rate Inputs */}
            <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                  1 USD (NPR) <span className="text-rose-500 dark:text-red-400">*</span>
                </label>
                <input
                  type="number"
                  step="0.0001"
                  min="0.0001"
                  required
                  value={fxForm.usdRate}
                  onChange={(e) => setFxForm({ ...fxForm, usdRate: e.target.value })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none dark:border-[#1f4236] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                  1 INR (NPR) <span className="text-rose-500 dark:text-red-400">*</span>
                </label>
                <input
                  type="number"
                  step="0.0001"
                  min="0.0001"
                  required
                  value={fxForm.inrRate}
                  onChange={(e) => setFxForm({ ...fxForm, inrRate: e.target.value })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none dark:border-[#1f4236] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                  1 EUR (NPR) <span className="text-rose-500 dark:text-red-400">*</span>
                </label>
                <input
                  type="number"
                  step="0.0001"
                  min="0.0001"
                  required
                  value={fxForm.eurRate}
                  onChange={(e) => setFxForm({ ...fxForm, eurRate: e.target.value })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none dark:border-[#1f4236] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                  1 GBP (NPR) <span className="text-rose-500 dark:text-red-400">*</span>
                </label>
                <input
                  type="number"
                  step="0.0001"
                  min="0.0001"
                  required
                  value={fxForm.gbpRate}
                  onChange={(e) => setFxForm({ ...fxForm, gbpRate: e.target.value })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none dark:border-[#1f4236] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                  1 CNY (NPR) <span className="text-rose-500 dark:text-red-400">*</span>
                </label>
                <input
                  type="number"
                  step="0.0001"
                  min="0.0001"
                  required
                  value={fxForm.cnyRate}
                  onChange={(e) => setFxForm({ ...fxForm, cnyRate: e.target.value })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none dark:border-[#1f4236] dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Base (NPR)</label>
                <input
                  type="text"
                  readOnly
                  value="1.0000"
                  className="w-full cursor-not-allowed rounded-lg border border-[#d8e2dc] bg-slate-50 px-3 py-2 font-mono text-sm font-semibold text-slate-800 tabular-nums dark:border-[#1f4236] dark:bg-[#142d24] dark:text-white"
                />
              </div>
            </div>

            {/* Bottom Row: Remarks + Recalculate Checkbox + Load Today + Save */}
            <div className="grid gap-4 lg:grid-cols-2 lg:items-end">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                  Remarks / NRB Reference Note
                </label>
                <input
                  type="text"
                  value={fxForm.remarks}
                  onChange={(e) => setFxForm({ ...fxForm, remarks: e.target.value })}
                  placeholder="e.g. Nepal Rastra Bank Selling Rate"
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none dark:border-[#1f4236] dark:text-white dark:placeholder:text-[#d5e3dc]"
                />
              </div>

              <div className="flex flex-col items-start gap-2.5 lg:items-end">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-[#f1f5f3]">
                  <input
                    type="checkbox"
                    checked={fxForm.recalculateExisting}
                    onChange={(e) => setFxForm({ ...fxForm, recalculateExisting: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 dark:border-[#2b5747] dark:text-green-300"
                  />
                  <span>
                    Also recalculate existing Quotations, POs, LC/TT & Stock entries dated{' '}
                    <span className="font-mono font-semibold text-emerald-700 dark:text-green-300">{fxDate}</span>
                  </span>
                </label>

                <div className="flex flex-wrap items-center gap-2 print:hidden">
                  <button
                    type="button"
                    onClick={() => setFxDate(todayIso())}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#2b5747] dark:bg-[#0f221b] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]"
                  >
                    <Calendar className="h-3.5 w-3.5" /> Load Today
                  </button>
                  <button
                    type="submit"
                    disabled={savingFx}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {savingFx ? 'Saving...' : 'Save Exchange Rate for Date'}
                  </button>
                </div>
              </div>
            </div>
          </form>

          {/* Bottom Register Card */}
          <div className="rounded-xl border border-[#d8e2dc] bg-white p-6 shadow-xs dark:border-[#1f4236] dark:bg-[#0f221b]">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Configured Date–Wise Exchange Rate Register
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-[#e2ebe6]">
                  Sorted latest date first. Click Edit to load or modify any date&apos;s rates.
                </p>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-orange-200" />
                <input
                  type="text"
                  value={fxSearch}
                  onChange={(e) => setFxSearch(e.target.value)}
                  placeholder="Search by date, rate or remarks..."
                  className="w-full rounded-lg border border-[#d8e2dc] py-2 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none dark:border-[#1f4236] dark:text-white dark:placeholder:text-[#d5e3dc]"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-y border-[#d8e2dc] bg-slate-50/70 text-[11px] font-semibold text-slate-600 dark:border-[#1f4236] dark:text-[#e2ebe6]">
                    <th className="px-3 py-2.5">Effective Date</th>
                    <th className="px-3 py-2.5 text-right">1 USD</th>
                    <th className="px-3 py-2.5 text-right">1 INR</th>
                    <th className="px-3 py-2.5 text-right">1 EUR</th>
                    <th className="px-3 py-2.5 text-right">1 GBP</th>
                    <th className="px-3 py-2.5 text-right">1 CNY</th>
                    <th className="px-3 py-2.5">Remarks</th>
                    <th className="px-3 py-2.5">Updated By</th>
                    <th className="px-3 py-2.5">Updated At</th>
                    <th className="px-3 py-2.5 text-right print:hidden">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f0] dark:divide-[#1a382d]">
                  {filteredFxHistory.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-3 py-8 text-center text-xs text-slate-400 dark:text-orange-200">
                        No exchange rate entries matched your search.
                      </td>
                    </tr>
                  ) : (
                    filteredFxHistory.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-3 font-mono font-semibold text-emerald-700 whitespace-nowrap dark:text-green-300">
                          {row.effective_date}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums dark:text-white">
                          {formatFxRate(row.usd_rate, 2)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums dark:text-white">
                          {formatFxRate(row.inr_rate, 4)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums dark:text-white">
                          {formatFxRate(row.eur_rate, 2)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums dark:text-white">
                          {formatFxRate(row.gbp_rate, 2)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums dark:text-white">
                          {formatFxRate(row.cny_rate, 2)}
                        </td>
                        <td className="px-3 py-3 text-slate-700 dark:text-[#f1f5f3]">{row.remarks || '—'}</td>
                        <td className="px-3 py-3 font-mono text-slate-600 dark:text-[#e2ebe6]">
                          {row.updated_by_name || 'system'}
                        </td>
                        <td className="px-3 py-3 font-mono text-[11px] text-slate-500 whitespace-nowrap dark:text-[#e2ebe6]">
                          {formatDateTimeDisplay(row.updated_at)}
                        </td>
                        <td className="px-3 py-3 text-right print:hidden">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleEditFxRow(row)}
                              title={`Edit rates for ${row.effective_date}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-600 text-emerald-700 hover:bg-emerald-50 dark:text-green-300 dark:hover:bg-emerald-950/60"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={fxHistory.length <= 1}
                              onClick={() => handleDeleteFxRow(row)}
                              title={`Delete rates for ${row.effective_date}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-400 text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-red-500/80 dark:text-red-300 dark:hover:bg-red-950/60"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ======================== TAB: AUDIT LOGS ======================== */}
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

      {/* ======================== USER CREATE / EDIT MODAL ======================== */}
      <Modal
        open={userModalOpen}
        onClose={() => setUserModalOpen(false)}
        title={editingUserId ? 'Edit User Credentials & Module Access' : 'Create ERP User Account'}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSaveUser} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
              Username (Login ID) <span className="text-rose-500 dark:text-red-400">*</span>
            </label>
            <input
              type="text"
              required
              minLength={3}
              value={userForm.username}
              onChange={(e) => setUserForm({ ...userForm, username: e.target.value })}
              placeholder="e.g. ramesh.store"
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
              Full Name <span className="text-rose-500 dark:text-red-400">*</span>
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={userForm.fullName}
              onChange={(e) => setUserForm({ ...userForm, fullName: e.target.value })}
              placeholder="e.g. Ramesh Shrestha"
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
              Email <span className="text-rose-500 dark:text-red-400">*</span>
            </label>
            <input
              type="email"
              required
              value={userForm.email}
              onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
              placeholder="user@company.com"
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
              <KeyRound className="h-3.5 w-3.5 text-emerald-600 dark:text-green-300" />
              {editingUserId ? 'New Password (leave blank to keep)' : 'Login Password *'}
            </label>
            <input
              type="password"
              required={!editingUserId}
              minLength={6}
              value={userForm.password}
              onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
              placeholder={editingUserId ? 'Enter new password to reset' : 'Min. 6 characters'}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Phone</label>
            <input
              type="text"
              value={userForm.phone}
              onChange={(e) => setUserForm({ ...userForm, phone: e.target.value })}
              placeholder="+977-98..."
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Department</label>
            <select
              value={userForm.departmentId}
              onChange={(e) => setUserForm({ ...userForm, departmentId: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none dark:border-[#1f4236]"
            >
              <option value="">Select Department...</option>
              {master?.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
              Assign Role(s) <span className="text-rose-500 dark:text-red-400">*</span>
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              {roles.map((r) => {
                const checked = userForm.roleIds.includes(r.id);
                return (
                  <label
                    key={r.id}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-xs transition-colors ${
                      checked
                        ? 'border-emerald-600 bg-emerald-50/70 text-slate-900 dark:bg-emerald-950/45 dark:text-white'
                        : 'border-[#d8e2dc] bg-white text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:bg-[#0f221b] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleUserRoleSelection(r.id)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600 dark:border-[#2b5747] dark:text-green-300"
                    />
                    <div className="min-w-0">
                      <span className="block font-semibold">{r.name}</span>
                      <span className="block text-[11px] text-slate-500 dark:text-[#e2ebe6]">
                        {r.permissionIds.length} permission(s)
                      </span>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="sm:col-span-2 rounded-lg border border-[#d8e2dc] bg-slate-50 px-3.5 py-2.5 dark:border-[#1f4236] dark:bg-[#142d24]">
            <span className="block text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">
              Granted Module Access Preview
            </span>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {userModalGrantedModules.length > 0 ? (
                userModalGrantedModules.map((mod) => (
                  <span
                    key={mod}
                    className="rounded border border-emerald-200 bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:border-emerald-800/70 dark:bg-[#0f221b] dark:text-green-300"
                  >
                    {mod}
                  </span>
                ))
              ) : (
                <span className="text-[11px] text-amber-700 dark:text-orange-300">
                  Select a role above to preview permitted modules.
                </span>
              )}
            </div>
          </div>

          {editingUserId && (
            <div className="sm:col-span-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-[#f1f5f3]">
                <input
                  type="checkbox"
                  disabled={editingUserId === currentUser?.id}
                  checked={userForm.isActive}
                  onChange={(e) => setUserForm({ ...userForm, isActive: e.target.checked })}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600 dark:border-[#2b5747] dark:text-green-300"
                />
                Account Active (allow sign in)
              </label>
            </div>
          )}

          <div className="sm:col-span-2 flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setUserModalOpen(false)}
              className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600"
            >
              {editingUserId ? 'Save Changes' : 'Create User'}
            </button>
          </div>
        </form>
      </Modal>

      {/* ======================== ROLE CREATE / EDIT PERMISSION MATRIX MODAL ======================== */}
      <Modal
        open={roleModalOpen}
        onClose={() => setRoleModalOpen(false)}
        title={editingRoleId ? `Edit Role & Module Access (${editingRoleCode})` : 'Create Custom Role & Module Access'}
        maxWidthClass="max-w-3xl"
      >
        <form onSubmit={handleSaveRole} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
                Role Name <span className="text-rose-500 dark:text-red-400">*</span>
              </label>
              <input
                type="text"
                required
                minLength={2}
                value={roleForm.name}
                onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })}
                placeholder="e.g. Accounts Officer"
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none dark:border-[#1f4236]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Role Code (optional)</label>
              <input
                type="text"
                disabled={Boolean(editingRoleId)}
                value={roleForm.code}
                onChange={(e) => setRoleForm({ ...roleForm, code: e.target.value })}
                placeholder="Auto-generated e.g. ACCOUNTS_OFFICER"
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 font-mono text-sm focus:border-emerald-600 focus:outline-none disabled:bg-slate-50 dark:border-[#1f4236]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Description</label>
              <input
                type="text"
                value={roleForm.description}
                onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })}
                placeholder="Briefly describe which department or tasks use this role"
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none dark:border-[#1f4236]"
              />
            </div>
          </div>

          <div className="rounded-xl border border-[#d8e2dc] dark:border-[#1f4236]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#d8e2dc] bg-slate-50 px-4 py-2.5 dark:border-[#1f4236] dark:bg-[#142d24]">
              <span className="text-xs font-bold text-slate-800 dark:text-white">
                Choose Modules & Actions Allowed ({roleForm.permissionIds.length} / {permissions.length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRoleForm((p) => ({ ...p, permissionIds: permissions.map((x) => x.id) }))}
                  className="text-xs font-semibold text-emerald-700 hover:underline dark:text-green-300"
                >
                  Select All
                </button>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={() => setRoleForm((p) => ({ ...p, permissionIds: [] }))}
                  className="text-xs font-semibold text-slate-600 hover:underline dark:text-[#e2ebe6]"
                >
                  Clear All
                </button>
              </div>
            </div>

            <div className="max-h-[340px] divide-y divide-[#eef3f0] overflow-y-auto px-4 py-2 dark:divide-[#1a382d]">
              {permissionsByModule.map(([modKey, perms]) => {
                const allChecked = perms.every((p) => roleForm.permissionIds.includes(p.id));
                return (
                  <div key={modKey} className="py-2.5">
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {MODULE_LABELS[modKey] || modKey}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleModulePermissions(perms)}
                        className="text-[11px] font-semibold text-emerald-700 hover:underline dark:text-green-300"
                      >
                        {allChecked ? 'Uncheck module' : 'Check module'}
                      </button>
                    </div>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {perms.map((p) => {
                        const checked = roleForm.permissionIds.includes(p.id);
                        return (
                          <label
                            key={p.id}
                            className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                              checked
                                ? 'border-emerald-600 bg-emerald-50/60 text-slate-900 dark:bg-emerald-950/40 dark:text-white'
                                : 'border-[#d8e2dc] bg-white text-slate-600 hover:bg-slate-50 dark:border-[#1f4236] dark:bg-[#0f221b] dark:text-[#e2ebe6] dark:hover:bg-[#19382d]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleRolePermission(p.id)}
                              className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600 dark:border-[#2b5747] dark:text-green-300"
                            />
                            <div className="min-w-0">
                              <span className="block font-mono text-[11px] font-semibold text-slate-800 dark:text-white">
                                {p.code}
                              </span>
                              <span className="block text-[11px] text-slate-500 dark:text-[#e2ebe6]">{p.description}</span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => setRoleModalOpen(false)}
              className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600"
            >
              {editingRoleId ? 'Save Role Permissions' : 'Create Role'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(reset2faTarget)}
        onClose={() => !resetting2fa && setReset2faTarget(null)}
        title="Reset Authenticator App (2FA)"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-700 dark:text-[#e2ebe6]">
            Reset two-step verification for{' '}
            <span className="font-mono font-semibold text-slate-900 dark:text-white">
              {reset2faTarget?.username}
            </span>{' '}
            ({reset2faTarget?.full_name})? Their current authenticator key and backup codes will be
            cleared, and they will set up a new authenticator app on next sign-in.
          </p>
          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              disabled={resetting2fa}
              onClick={() => setReset2faTarget(null)}
              className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:text-[#f1f5f3]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={resetting2fa}
              onClick={handleConfirmReset2fa}
              className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
            >
              {resetting2fa ? 'Resetting...' : 'Confirm Reset 2FA'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
