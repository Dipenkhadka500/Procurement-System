import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, User, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { OfflineStatusBanner } from '../../components/ui/DesktopPwaControls';
import { ThemeToggle } from '../../components/ui/ThemeToggle';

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
      notifySuccess('Signed in', `Welcome to Yantra (${loggedInUser.username})`);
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
    <div className="flex min-h-screen bg-[#0d2b22] dark:bg-[#081410]">
      {/* Left Enterprise Brand Panel */}
      <div className="hidden w-1/2 flex-col justify-between bg-gradient-to-br from-[#091e17] via-[#0d2b22] to-[#143c30] p-12 text-white lg:flex dark:border-r dark:border-[#1a382d]">
        <div className="flex items-center gap-4">
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-white p-1 shadow-lg">
            <img
              src="/assets/aistudio/image_d251e63e.png"
              alt="Yantra logo"
              referrerPolicy="no-referrer"
              className="h-full w-full rounded-xl object-contain"
            />
          </div>
          <div>
            <span className="font-brand block bg-gradient-to-r from-white via-emerald-100 to-emerald-300 bg-clip-text text-[34px] leading-none text-transparent">
              Yantra
            </span>
            <span className="mt-1 block text-xs font-medium tracking-wide text-emerald-300/90">
              Enterprise Manufacturing ERP
            </span>
          </div>
        </div>

        <div className="max-w-lg">
          <h1 className="text-4xl font-bold leading-tight tracking-tight text-white [text-wrap:balance]">
            Integrated Procurement, Production, and Inventory Control.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-emerald-100/80">
            End-to-end relational workflow linking Purchase Indents, Supplier Quotations, MD Approvals,
            Purchase Orders, Import LC/TT &amp; Shipments, GRN, Bill of Materials, Production Ledger,
            Tender Tracking, and Dispatch Operations.
          </p>
        </div>

        <p className="text-xs text-emerald-200/65">
          Birat Healthcare Industries Pvt. Ltd. · Biratnagar Industrial Corridor
        </p>
      </div>

      {/* Right Login Card */}
      <div className="relative flex flex-1 items-center justify-center bg-[#f4f7f5] p-6 lg:p-12 dark:bg-[#081410]">
        <div className="absolute top-5 right-5">
          <ThemeToggle />
        </div>
        <div className="w-full max-w-md rounded-xl border border-[#d8e2dc] bg-white p-7 shadow-sm dark:border-[#1f4236] dark:bg-[#0f221b]">
          <div className="mb-6">
            <div className="mb-4 flex items-center gap-3 lg:hidden">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#d8e2dc] bg-white p-0.5 shadow-sm">
                <img
                  src="/assets/aistudio/image_d251e63e.png"
                  alt="Yantra logo"
                  referrerPolicy="no-referrer"
                  className="h-full w-full rounded-lg object-contain"
                />
              </div>
              <div>
                <span className="font-brand block text-2xl leading-none text-[#0d2b22] dark:text-green-300">
                  Yantra
                </span>
                <span className="mt-0.5 block text-[11px] font-medium text-emerald-700 dark:text-green-300">
                  Enterprise Manufacturing ERP
                </span>
              </div>
            </div>
            <h2 className="text-xl font-bold text-[#0f241d] dark:text-white">
              Sign in to <span className="font-brand text-emerald-800 dark:text-green-300">Yantra</span>
            </h2>
            <p className="mt-1 text-sm text-[#5e7368] dark:text-[#e2ebe6]">
              Authenticate with your enterprise role credentials.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#1b3a30] dark:text-emerald-100">
                Username or Email
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#738a7e] dark:text-orange-200" />
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full rounded-lg border border-[#d8e2dc] bg-white py-2.5 pr-3 pl-9 text-sm text-[#0f241d] focus:border-emerald-600 focus:outline-none dark:border-[#244c3d] dark:bg-[#142d24] dark:text-white dark:placeholder:text-[#d5e3dc]"
                  placeholder="Enter username"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#1b3a30] dark:text-emerald-100">
                Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#738a7e] dark:text-orange-200" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-[#d8e2dc] bg-white py-2.5 pr-3 pl-9 text-sm text-[#0f241d] focus:border-emerald-600 focus:outline-none dark:border-[#244c3d] dark:bg-[#142d24] dark:text-white dark:placeholder:text-[#d5e3dc]"
                  placeholder="Enter password"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-[#0d2b22] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#143c30] disabled:opacity-60 dark:bg-emerald-700 dark:hover:bg-emerald-600"
            >
              {submitting ? 'Authenticating...' : 'Sign In'}
            </button>
          </form>

          <div className="mt-6 border-t border-[#e9efeb] pt-5 dark:border-[#1f4236]">
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-[#1b3a30] dark:text-emerald-100">
              <ShieldCheck className="h-4 w-4 text-emerald-700 dark:text-green-300" />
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
                      ? 'border-emerald-600 bg-emerald-50/80 text-[#0f241d] dark:border-emerald-500 dark:bg-emerald-950/60 dark:text-white'
                      : 'border-[#d8e2dc] bg-[#f4f7f5]/60 text-[#28473c] hover:bg-[#e9efeb] dark:border-[#1f4236] dark:bg-[#142d24]/70 dark:text-emerald-100/85 dark:hover:bg-[#19382d]'
                  }`}
                >
                  <div>
                    <span className="font-semibold">{acc.role}</span>
                    <span className="block text-[11px] text-[#5e7368] dark:text-[#e2ebe6]">{acc.desc}</span>
                  </div>
                  <span className="font-mono text-[11px] font-medium text-emerald-800 dark:text-green-300">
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
