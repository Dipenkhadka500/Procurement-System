import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  FileSpreadsheet,
  Building2,
  Ship,
  FileCheck2,
  ClipboardList,
  CreditCard,
  Anchor,
  Award,
  CheckSquare,
  Package,
  GitFork,
  Factory,
  Warehouse,
  ClipboardCheck,
  Truck,
  BarChart3,
  ShieldCheck,
  LogOut,
  Menu,
  X,
  Clock,
  Scale,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { OfflineStatusBanner } from '../components/ui/DesktopPwaControls';
import { ThemeToggle } from '../components/ui/ThemeToggle';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  perms?: string[];
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Overview',
    items: [{ to: '/dashboard', label: 'Executive Dashboard', icon: LayoutDashboard, perms: ['DASHBOARD_VIEW'] }],
  },
  {
    title: 'Procurement & Tenders',
    items: [
      { to: '/indents', label: 'Purchase Indents', icon: ClipboardList, perms: ['INDENT_MANAGE', 'INDENT_APPROVE'] },
      { to: '/suppliers', label: 'Suppliers', icon: Building2, perms: ['SUPPLIER_MANAGE', 'PO_MANAGE'] },
      { to: '/freight-forwarders', label: 'Freight Forwarders', icon: Ship, perms: ['SUPPLIER_MANAGE', 'SHIPMENT_MANAGE'] },
      { to: '/quotations', label: 'Quotations & PI', icon: FileCheck2, perms: ['QUOTATION_MANAGE', 'QUOTATION_MD_APPROVE'] },
      { to: '/purchase-orders', label: 'Purchase Orders', icon: FileSpreadsheet, perms: ['PO_MANAGE', 'PO_APPROVE', 'GRN_POST'] },
      { to: '/payments', label: 'LC / TT Payments', icon: CreditCard, perms: ['PAYMENT_MANAGE', 'PO_MANAGE'] },
      { to: '/freight-quotations', label: 'Freight Quotations', icon: Scale, perms: ['SHIPMENT_MANAGE', 'PAYMENT_MANAGE', 'PO_MANAGE'] },
      { to: '/shipments', label: 'Import Shipments', icon: Anchor, perms: ['SHIPMENT_MANAGE', 'PO_MANAGE'] },
      { to: '/tenders', label: 'Tender Management', icon: Award, perms: ['TENDER_MANAGE'] },
      { to: '/tender-tracking', label: 'Tender Tracking', icon: CheckSquare, perms: ['TENDER_MANAGE'] },
    ],
  },
  {
    title: 'Operations & Inventory',
    items: [
      { to: '/items', label: 'Item Master & UOM', icon: Package, perms: ['ITEM_MANAGE', 'INVENTORY_VIEW', 'BOM_MANAGE'] },
      { to: '/bom', label: 'Bill of Materials', icon: GitFork, perms: ['BOM_MANAGE', 'PRODUCTION_MANAGE'] },
      { to: '/production', label: 'Production Process', icon: Factory, perms: ['PRODUCTION_MANAGE'] },
      { to: '/inventory', label: 'Inventory Ledger', icon: Warehouse, perms: ['INVENTORY_VIEW'] },
      { to: '/grn', label: 'Goods Receipt (GRN)', icon: ClipboardCheck, perms: ['GRN_POST', 'INVENTORY_VIEW'] },
      { to: '/dispatch', label: 'Dispatch Management', icon: Truck, perms: ['DISPATCH_MANAGE', 'INVENTORY_VIEW'] },
    ],
  },
  {
    title: 'Analytics & Governance',
    items: [
      { to: '/reports', label: 'Reports & Exports', icon: BarChart3, perms: ['REPORT_VIEW'] },
      { to: '/users', label: 'Users, Roles & Rates', icon: ShieldCheck, perms: ['USER_ADMIN'] },
    ],
  },
];

export const ErpLayout: React.FC = () => {
  const { user, logout, hasPermission } = useAuth();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const currentTitle =
    NAV_GROUPS.flatMap((g) => g.items).find((i) => location.pathname.startsWith(i.to))?.label ||
    'Yantra';

  const formattedDateTime = now.toLocaleString('en-US', {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

  const renderNav = () => (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
      {NAV_GROUPS.map((group) => {
        const visibleItems = group.items.filter(
          (item) => !item.perms || hasPermission(...item.perms)
        );
        if (visibleItems.length === 0) return null;
        return (
          <div key={group.title}>
            <p className="mb-1.5 px-3 text-[11px] font-semibold tracking-wider text-emerald-200/55">
              {group.title}
            </p>
            <div className="space-y-0.5">
              {visibleItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setSidebarOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/35'
                          : 'text-emerald-50/75 hover:bg-white/6 hover:text-white'
                      }`
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-[#f4f7f5] text-[#0f241d] dark:bg-[#081410] dark:text-white">
      {/* Desktop Deep Forest Green Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col bg-gradient-to-b from-[#091e17] via-[#0d2b22] to-[#0a231b] text-emerald-50 lg:flex dark:border-r dark:border-[#1a382d]">
        <div className="flex h-16 items-center gap-3 border-b border-white/10 px-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white p-0.5 shadow-sm">
            <img
              src="/assets/aistudio/image_d251e63e.png"
              alt="Yantra logo"
              referrerPolicy="no-referrer"
              className="h-full w-full rounded-[10px] object-contain"
            />
          </div>
          <div className="min-w-0">
            <span className="font-brand block bg-gradient-to-r from-white via-emerald-100 to-emerald-300 bg-clip-text text-[22px] leading-none text-transparent whitespace-nowrap">
              Yantra
            </span>
            <span className="mt-1 block text-[10.5px] font-medium tracking-wide text-emerald-300/85 whitespace-nowrap">
              Manufacturing ERP
            </span>
          </div>
        </div>
        {renderNav()}
        <div className="border-t border-white/10 p-3.5">
          <div className="mb-2.5 px-2">
            <p className="truncate text-xs font-semibold text-white">{user?.fullName}</p>
            <p className="truncate text-[11px] text-emerald-300/90">{user?.roleNames.join(', ')}</p>
          </div>
          <button
            type="button"
            onClick={() => logout()}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/6 px-3 py-2 text-xs font-medium text-emerald-50/90 transition-colors hover:bg-white/12 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer Sidebar */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-[#091e17]/65 backdrop-blur-[1px]" onClick={() => setSidebarOpen(false)} />
          <aside className="relative z-10 flex w-64 flex-col bg-gradient-to-b from-[#091e17] via-[#0d2b22] to-[#0a231b] text-emerald-50">
            <div className="flex h-16 items-center justify-between border-b border-white/10 px-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white p-0.5 shadow-sm">
                  <img
                    src="/assets/aistudio/image_d251e63e.png"
                    alt="Yantra logo"
                    referrerPolicy="no-referrer"
                    className="h-full w-full rounded-[9px] object-contain"
                  />
                </div>
                <span className="font-brand bg-gradient-to-r from-white to-emerald-200 bg-clip-text text-xl text-transparent truncate">
                  Yantra
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                className="rounded-lg p-1 text-emerald-100/75 hover:bg-white/10 hover:text-white"
                aria-label="Close navigation"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderNav()}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-[#d8e2dc] bg-white/95 px-4 backdrop-blur-sm lg:px-7 dark:border-[#1f4236] dark:bg-[#0b1b15]/95">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg border border-[#d8e2dc] p-2 text-[#1b5241] hover:bg-[#e9efeb] lg:hidden dark:border-[#244c3d] dark:text-green-200 dark:hover:bg-[#142d24]"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-brand text-base text-[#0d2b22] hidden sm:inline dark:text-green-300">
                Yantra
              </span>
              <span className="text-[#becdc4] hidden sm:inline dark:text-[#2f5d4c]">/</span>
              <span className="truncate font-semibold text-[#0f241d] dark:text-white">
                {currentTitle}
              </span>
            </div>
          </div>

          {/* Theme Switcher & Live Date and Time on Top-Right of Every Page */}
          <div className="flex items-center gap-2.5 shrink-0">
            <ThemeToggle />
            <div className="hidden items-center gap-2 rounded-lg border border-[#d8e2dc] bg-[#f4f7f5] px-3 py-1.5 text-xs font-medium text-[#1b5241] sm:flex dark:border-[#244c3d] dark:bg-[#142d24] dark:text-emerald-100">
              <Clock className="h-3.5 w-3.5 text-emerald-700 dark:text-green-300" />
              <span className="font-mono tabular-nums whitespace-nowrap">{formattedDateTime}</span>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-7">
          <Outlet />
        </main>
      </div>
      <OfflineStatusBanner />
    </div>
  );
};
