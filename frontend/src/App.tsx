import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { NotificationProvider } from './contexts/NotificationContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { AppErrorBoundary, ProtectedRoute } from './routes/ProtectedRoute';
import { ErpLayout } from './layouts/ErpLayout';
import { LoginPage } from './modules/auth/LoginPage';

const DashboardPage = lazy(() =>
  import('./modules/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const IndentsPage = lazy(() =>
  import('./modules/procurement/IndentsPage').then((m) => ({ default: m.IndentsPage }))
);
const SuppliersPage = lazy(() =>
  import('./modules/suppliers/SuppliersPage').then((m) => ({ default: m.SuppliersPage }))
);
const FreightForwardersPage = lazy(() =>
  import('./modules/freight-forwarders/FreightForwardersPage').then((m) => ({
    default: m.FreightForwardersPage,
  }))
);
const QuotationsPage = lazy(() =>
  import('./modules/quotations/QuotationsPage').then((m) => ({ default: m.QuotationsPage }))
);
const PurchaseOrdersPage = lazy(() =>
  import('./modules/purchase-orders/PurchaseOrdersPage').then((m) => ({
    default: m.PurchaseOrdersPage,
  }))
);
const PaymentsPage = lazy(() =>
  import('./modules/payments/PaymentsPage').then((m) => ({ default: m.PaymentsPage }))
);
const FreightForwarderQuotationsPage = lazy(() =>
  import('./modules/freight-forwarders/FreightForwarderQuotationsPage').then((m) => ({
    default: m.FreightForwarderQuotationsPage,
  }))
);
const ShipmentsPage = lazy(() =>
  import('./modules/shipments/ShipmentsPage').then((m) => ({ default: m.ShipmentsPage }))
);
const TendersPage = lazy(() =>
  import('./modules/tenders/TendersPage').then((m) => ({ default: m.TendersPage }))
);
const TenderTrackingPage = lazy(() =>
  import('./modules/tenders/TenderTrackingPage').then((m) => ({ default: m.TenderTrackingPage }))
);
const ItemsPage = lazy(() =>
  import('./modules/inventory/ItemsPage').then((m) => ({ default: m.ItemsPage }))
);
const BomPage = lazy(() =>
  import('./modules/bom/BomPage').then((m) => ({ default: m.BomPage }))
);
const ProductionPage = lazy(() =>
  import('./modules/production/ProductionPage').then((m) => ({ default: m.ProductionPage }))
);
const InventoryLedgerPage = lazy(() =>
  import('./modules/inventory/InventoryLedgerPage').then((m) => ({
    default: m.InventoryLedgerPage,
  }))
);
const ItemLedgerDetailPage = lazy(() =>
  import('./modules/inventory/ItemLedgerDetailPage').then((m) => ({
    default: m.ItemLedgerDetailPage,
  }))
);
const GrnPage = lazy(() =>
  import('./modules/grn/GrnPage').then((m) => ({ default: m.GrnPage }))
);
const DispatchPage = lazy(() =>
  import('./modules/dispatch/DispatchPage').then((m) => ({ default: m.DispatchPage }))
);
const ReportsPage = lazy(() =>
  import('./modules/reports/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
const UsersAdminPage = lazy(() =>
  import('./modules/users/UsersAdminPage').then((m) => ({ default: m.UsersAdminPage }))
);

const RouteLoadingFallback: React.FC = () => (
  <div className="flex min-h-[240px] items-center justify-center text-sm text-slate-600 dark:text-slate-300">
    Loading module...
  </div>
);

const DEFAULT_ROUTE_ORDER: Array<{ path: string; perms: string[] }> = [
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

const DefaultPermittedRedirect: React.FC = () => {
  const { hasPermission } = useAuth();
  const match = DEFAULT_ROUTE_ORDER.find((r) => hasPermission(...r.perms));
  return <Navigate to={match ? match.path : '/dashboard'} replace />;
};

export default function App() {
  return (
    <ThemeProvider>
      <AppErrorBoundary>
        <NotificationProvider>
        <AuthProvider>
          <BrowserRouter>
            <Suspense fallback={<RouteLoadingFallback />}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />

              <Route
                path="/"
                element={
                  <ProtectedRoute>
                    <ErpLayout />
                  </ProtectedRoute>
                }
              >
                <Route index element={<DefaultPermittedRedirect />} />
                <Route
                  path="dashboard"
                  element={
                    <ProtectedRoute perms={['DASHBOARD_VIEW']}>
                      <DashboardPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="indents"
                  element={
                    <ProtectedRoute perms={['INDENT_MANAGE', 'INDENT_APPROVE']}>
                      <IndentsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="suppliers"
                  element={
                    <ProtectedRoute perms={['SUPPLIER_MANAGE', 'PO_MANAGE']}>
                      <SuppliersPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="freight-forwarders"
                  element={
                    <ProtectedRoute perms={['SUPPLIER_MANAGE', 'SHIPMENT_MANAGE']}>
                      <FreightForwardersPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="quotations"
                  element={
                    <ProtectedRoute perms={['QUOTATION_MANAGE', 'QUOTATION_MD_APPROVE']}>
                      <QuotationsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="purchase-orders"
                  element={
                    <ProtectedRoute perms={['PO_MANAGE', 'PO_APPROVE', 'GRN_POST']}>
                      <PurchaseOrdersPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="payments"
                  element={
                    <ProtectedRoute perms={['PAYMENT_MANAGE', 'PO_MANAGE']}>
                      <PaymentsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="freight-quotations"
                  element={
                    <ProtectedRoute perms={['SHIPMENT_MANAGE', 'PAYMENT_MANAGE', 'PO_MANAGE']}>
                      <FreightForwarderQuotationsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="shipments"
                  element={
                    <ProtectedRoute perms={['SHIPMENT_MANAGE', 'PO_MANAGE']}>
                      <ShipmentsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="tenders"
                  element={
                    <ProtectedRoute perms={['TENDER_MANAGE']}>
                      <TendersPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="tender-tracking"
                  element={
                    <ProtectedRoute perms={['TENDER_MANAGE']}>
                      <TenderTrackingPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="items"
                  element={
                    <ProtectedRoute perms={['ITEM_MANAGE', 'INVENTORY_VIEW', 'BOM_MANAGE']}>
                      <ItemsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="bom"
                  element={
                    <ProtectedRoute perms={['BOM_MANAGE', 'PRODUCTION_MANAGE']}>
                      <BomPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="production"
                  element={
                    <ProtectedRoute perms={['PRODUCTION_MANAGE']}>
                      <ProductionPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="inventory"
                  element={
                    <ProtectedRoute perms={['INVENTORY_VIEW']}>
                      <InventoryLedgerPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="inventory/item/:itemId"
                  element={
                    <ProtectedRoute perms={['INVENTORY_VIEW']}>
                      <ItemLedgerDetailPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="grn"
                  element={
                    <ProtectedRoute perms={['GRN_POST', 'INVENTORY_VIEW']}>
                      <GrnPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="dispatch"
                  element={
                    <ProtectedRoute perms={['DISPATCH_MANAGE', 'INVENTORY_VIEW']}>
                      <DispatchPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="reports"
                  element={
                    <ProtectedRoute perms={['REPORT_VIEW']}>
                      <ReportsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="users"
                  element={
                    <ProtectedRoute perms={['USER_ADMIN']}>
                      <UsersAdminPage />
                    </ProtectedRoute>
                  }
                />
              </Route>

              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
            </Suspense>
          </BrowserRouter>
        </AuthProvider>
        </NotificationProvider>
      </AppErrorBoundary>
    </ThemeProvider>
  );
}
