import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { NotificationProvider } from './contexts/NotificationContext';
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

export default function App() {
  return (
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
                <Route index element={<Navigate to="/dashboard" replace />} />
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
  );
}
