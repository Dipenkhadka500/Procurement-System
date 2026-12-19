import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, User, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { OfflineStatusBanner, PWAInstallButton } from '../../components/ui/DesktopPwaControls';

const ROLE_QUICK_ACCOUNTS = [
  { role: 'Super Admin (MD)', username: 'admin', desc: 'Full system access & MD approvals' },
  { role: 'Procurement Officer', username: 'procurement', desc: 'Indents, Quotations, POs, LC/TT, Shipments, Tenders' },
  { role: 'Store Officer', username: 'store', desc: 'Item Master, GRN Posting, Inventory Ledger' },
  { role: 'Production Officer', username: 'production', desc: 'BOM, Production Planning, Issue & Receipt' },
  { role: 'Dispatch Officer', username: 'dispatch', desc: 'Customers, Delivery Challans, Dispatch' },
];

const ROUTE_PERMISSION_ORDER: Array<{ path: string; perms: string[] }> = [
  { path: '/dashboard', perms: ['DASHBOARD_VIEW'] },
  { path: '/indents', perms: ['INDENT_MANAGE', 'INDENT_APPROVE'] },
  { path: '/suppliers', perms: ['SUPPLIER_MANAGE', 'PO_MANAGE'] },
  { path: '/freight-forwarders', perms: ['SUPPLIER_MANAGE', 'SHIPMENT_MANAGE'] },
  { path: '/quotations', perms: ['QUOTATION_MANAGE', 'QUOTATION_MD_APPROVE'] },
  { path: '/purchase-orders', perms: ['PO_MANAGE', 'PO_APPROVE', 'GRN_POST'] },
  { path: '/payments', perms: ['PAYMENT_MANAGE', 'PO_MANAGE'] },
  { path: '/freight-quotations', perms: ['SHIPMENT_MANAGE', 'PAYMENT_MANAGE', 'PO_MANAGE'] },
  { path: '/shipments', perms: ['SHIPMENT_MANAGE', 'PO_MANAGE'] },
  { path: '/tenders', perms: ['TENDER_MANAGE'] },
  { path: '/items', perms: ['ITEM_MANAGE', 'INVENTORY_VIEW', 'BOM_MANAGE'] },
  { path: '/bom', perms: ['BOM_MANAGE', 'PRODUCTION_MANAGE'] },
  { path: '/production', perms: ['PRODUCTION_MANAGE'] },
  { path: '/inventory', perms: ['INVENTORY_VIEW'] },
  { path: '/grn', perms: ['GRN_POST', 'INVENTORY_VIEW'] },
  { path: '/dispatch', perms: ['DISPATCH_MANAGE', 'INVENTORY_VIEW'] },
  { path: '/reports', perms: ['REPORT_VIEW'] },
  { path: '/users', perms: ['USER_ADMIN'] },
];

export const LoginPage: React.FC = () => {
  const { login } = useAuth();
  const { notifyError, notifySuccess } = useNotification();
  const navigate = useNavigate();

  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('Dipen@2026');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const loggedInUser = await login(username.trim(), password);
      notifySuccess('Signed in', `Welcome to DIPEN SYSTEM (${loggedInUser.username})`);
      const target =
        loggedInUser.roles.includes('SUPER_ADMIN')
          ? '/dashboard'
          : ROUTE_PERMISSION_ORDER.find((r) =>
              r.perms.some((p) => loggedInUser.permissions.includes(p))
            )?.path || '/dashboard';
      navigate(target);
    } catch (err) {
      notifyError('Authentication failed', err instanceof Error ? err.message : 'Invalid credentials');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-[#0B192C]">
      {/* Left Enterprise Brand Panel */}
      <div className="hidden w-1/2 flex-col justify-between p-12 text-white lg:flex">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-cyan-500 text-base font-bold text-slate-950">
              DS
            </div>
            <div>
              <span className="block text-lg font-bold tracking-tight">DIPEN SYSTEM</span>
              <span className="block text-xs text-cyan-400">Enterprise Manufacturing ERP</span>
            </div>
          </div>
          <PWAInstallButton variant="dark" />
        </div>

        <div className="max-w-lg">
          <h1 className="text-4xl font-bold leading-tight tracking-tight text-white">
            Integrated Procurement, Production, and Inventory Control.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-slate-300">
            End-to-end relational workflow linking Purchase Indents, Supplier Quotations, MD Approvals,
            Purchase Orders, Import LC/TT & Shipments, GRN, Bill of Materials, Production Ledger,
            Tender Tracking, and Dispatch Operations.
          </p>
        </div>

        <p className="text-xs text-slate-400">
          DIPEN MANUFACTURING INDUSTRIES PVT. LTD. · Biratnagar Industrial Corridor
        </p>
      </div>

      {/* Right Login Card */}
      <div className="flex flex-1 items-center justify-center bg-slate-50 p-6 lg:p-12">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-7 shadow-sm">
          <div className="mb-6">
            <h2 className="text-xl font-bold text-slate-900">Sign in to DIPEN SYSTEM</h2>
            <p className="mt-1 text-sm text-slate-500">
              Authenticate with your enterprise role credentials.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Username or Email
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 py-2.5 pr-3 pl-9 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  placeholder="Enter username"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">Password</label>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 py-2.5 pr-3 pl-9 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none"
                  placeholder="Enter password"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-[#0B192C] px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {submitting ? 'Authenticating...' : 'Sign In'}
            </button>
          </form>

          <div className="mt-6 border-t border-slate-200 pt-5">
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <ShieldCheck className="h-4 w-4 text-cyan-600" />
              <span>RBAC Role Accounts (Password: Dipen@2026)</span>
            </div>
            <div className="grid gap-1.5">
              {ROLE_QUICK_ACCOUNTS.map((acc) => (
                <button
                  key={acc.username}
                  type="button"
                  onClick={() => {
                    setUsername(acc.username);
                    setPassword('Dipen@2026');
                  }}
                  className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                    username === acc.username
                      ? 'border-cyan-600 bg-cyan-50/70 text-slate-900'
                      : 'border-slate-200 bg-slate-50/50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div>
                    <span className="font-semibold">{acc.role}</span>
                    <span className="block text-[11px] text-slate-500">{acc.desc}</span>
                  </div>
                  <span className="font-mono text-[11px] font-medium text-cyan-700">
                    {acc.username}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <OfflineStatusBanner />
    </div>
  );
};
