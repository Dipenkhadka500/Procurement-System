import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { NotificationProvider } from './contexts/NotificationContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { AppErrorBoundary, ProtectedRoute } from './routes/ProtectedRoute';
import { ErpLayout } from './layouts/ErpLayout';
import { LoginPage } from './modules/auth/LoginPage';
import { DashboardPage } from './modules/dashboard/DashboardPage';
import { IndentsPage } from './modules/procurement/IndentsPage';
import { SuppliersPage } from './modules/suppliers/SuppliersPage';
import { FreightForwardersPage } from './modules/freight-forwarders/FreightForwardersPage';
import { QuotationsPage } from './modules/quotations/QuotationsPage';
import { PurchaseOrdersPage } from './modules/purchase-orders/PurchaseOrdersPage';
import { PaymentsPage } from './modules/payments/PaymentsPage';
import { FreightForwarderQuotationsPage } from './modules/freight-forwarders/FreightForwarderQuotationsPage';
import { ShipmentsPage } from './modules/shipments/ShipmentsPage';
import { TendersPage } from './modules/tenders/TendersPage';
import { TenderTrackingPage } from './modules/tenders/TenderTrackingPage';
import { ItemsPage } from './modules/inventory/ItemsPage';
import { BomPage } from './modules/bom/BomPage';
import { ProductionPage } from './modules/production/ProductionPage';
import { InventoryLedgerPage } from './modules/inventory/InventoryLedgerPage';
import { ItemLedgerDetailPage } from './modules/inventory/ItemLedgerDetailPage';
import { GrnPage } from './modules/grn/GrnPage';
import { DispatchPage } from './modules/dispatch/DispatchPage';
import { ReportsPage } from './modules/reports/ReportsPage';
import { UsersAdminPage } from './modules/users/UsersAdminPage';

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
          </BrowserRouter>
        </AuthProvider>
        </NotificationProvider>
      </AppErrorBoundary>
    </ThemeProvider>
  );
}
