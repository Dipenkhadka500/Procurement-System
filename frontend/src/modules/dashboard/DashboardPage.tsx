import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { Line, Bar, Doughnut } from 'react-chartjs-2';
import { ArrowUpRight, Calendar, RefreshCw, FileSpreadsheet, FileText } from 'lucide-react';
import { apiGet } from '../../services/api';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { StatusBadge } from '../../components/ui/StatusBadge';
import {
  daysAgoIso,
  exportRowsToExcel,
  exportRowsToPdf,
  formatCurrency,
  formatDate,
  formatNumber,
  todayIso,
} from '../../utils/formatters';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

interface DashboardPayload {
  kpis: {
    totalPoValueNpr: number;
    pendingPoCount: number;
    outstandingSupplierPaymentsNpr: number;
    outstandingCustomerPaymentsNpr: number;
    indiaShipmentsInTransit: number;
    thirdCountryShipmentsInTransit: number;
    totalInventoryValueNpr: number;
    lowStockCount: number;
    productionQtyPcs: number;
    dispatchQtyPcs: number;
  };
  charts: {
    procurementChart: Array<{ label: string; value_npr: number }>;
    dispatchChart: Array<{ label: string; qty_pcs: number; value_npr: number }>;
    productionByCategory: Array<{ category: string; qty_pcs: number }>;
    tenderAnalysisByItem: Array<{ item_name: string; total_qty: number; total_amount: number; won_amount: number }>;
  };
  recentPurchaseItems: Array<{
    po_number: string;
    po_date: string;
    supplier_name: string;
    item_code: string;
    item_name: string;
    ordered_qty: number;
    unit_symbol: string;
    line_total_npr: number;
  }>;
  lowStockItems: Array<{
    id: string;
    item_code: string;
    item_name: string;
    warehouse_name: string;
    closing_qty: number;
    reorder_level: number;
    unit_symbol: string;
  }>;
  recentTransactions: Array<{
    txn_number: string;
    txn_date: string;
    txn_type: string;
    reference_number: string;
    item_code: string;
    item_name: string;
    in_qty: number;
    out_qty: number;
    total_value_npr: number;
  }>;
}

export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const { notifyError } = useNotification();

  const [dateFrom, setDateFrom] = useState(daysAgoIso(60));
  const [dateTo, setDateTo] = useState(todayIso());
  const [paymentPeriod, setPaymentPeriod] = useState<'daily' | 'monthly' | 'yearly'>('monthly');
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<DashboardPayload>('/dashboard', {
        dateFrom,
        dateTo,
        paymentPeriod,
      });
      setData(res);
    } catch (err) {
      notifyError('Dashboard error', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo, paymentPeriod, notifyError]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const kpis = data?.kpis;

  const procurementChartData = {
    labels: data?.charts.procurementChart.map((d) => d.label) || [],
    datasets: [
      {
        label: 'PO Value (NPR)',
        data: data?.charts.procurementChart.map((d) => d.value_npr) || [],
        borderColor: '#0891B2',
        backgroundColor: 'rgba(8, 145, 178, 0.14)',
        fill: true,
        tension: 0.3,
      },
    ],
  };

  const dispatchChartData = {
    labels: data?.charts.dispatchChart.map((d) => d.label) || [],
    datasets: [
      {
        label: 'Dispatched Qty (PCS)',
        data: data?.charts.dispatchChart.map((d) => d.qty_pcs) || [],
        backgroundColor: '#0B192C',
        borderRadius: 4,
      },
    ],
  };

  const productionCatData = {
    labels: data?.charts.productionByCategory.map((c) => c.category) || ['No Production'],
    datasets: [
      {
        data: data?.charts.productionByCategory.length
          ? data.charts.productionByCategory.map((c) => c.qty_pcs)
          : [1],
        backgroundColor: ['#0891B2', '#0B192C', '#16A34A', '#D97706', '#64748B'],
      },
    ],
  };

  const tenderItemData = {
    labels: data?.charts.tenderAnalysisByItem.map((t) => t.item_name) || [],
    datasets: [
      {
        label: 'Total Quoted (NPR)',
        data: data?.charts.tenderAnalysisByItem.map((t) => t.total_amount) || [],
        backgroundColor: '#94A3B8',
        borderRadius: 4,
      },
      {
        label: 'Won Value (NPR)',
        data: data?.charts.tenderAnalysisByItem.map((t) => t.won_amount) || [],
        backgroundColor: '#0891B2',
        borderRadius: 4,
      },
    ],
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Executive Operations Dashboard"
        description="Real-time database-driven KPIs across procurement, import logistics, inventory, manufacturing, and dispatch."
        actions={
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs">
            <Calendar className="h-3.5 w-3.5 text-cyan-600" />
            <span className="text-slate-500">From</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="rounded border border-slate-200 px-2 py-1 text-xs"
            />
            <span className="text-slate-500">To</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="rounded border border-slate-200 px-2 py-1 text-xs"
            />
            <button
              type="button"
              onClick={loadDashboard}
              className="inline-flex items-center gap-1 rounded bg-[#0B192C] px-2.5 py-1 font-semibold text-white hover:bg-slate-800"
            >
              <RefreshCw className="h-3 w-3" /> Apply
            </button>
            <div className="flex items-center gap-1 border-l border-slate-200 pl-2">
              <button
                type="button"
                disabled={!kpis}
                onClick={() => {
                  if (!kpis) return;
                  const summary = [
                    { Metric: 'Date Range', Value: `${dateFrom} to ${dateTo}` },
                    { Metric: 'Total PO Value (NPR)', Value: kpis.totalPoValueNpr },
                    { Metric: 'Pending PO Count', Value: kpis.pendingPoCount },
                    { Metric: 'Outstanding Supplier Payables (NPR)', Value: kpis.outstandingSupplierPaymentsNpr },
                    { Metric: 'Outstanding Customer Receivables (NPR)', Value: kpis.outstandingCustomerPaymentsNpr },
                    { Metric: 'India Shipments In Transit', Value: kpis.indiaShipmentsInTransit },
                    { Metric: 'Third Country Shipments In Transit', Value: kpis.thirdCountryShipmentsInTransit },
                    { Metric: 'Total Inventory Value (NPR)', Value: kpis.totalInventoryValueNpr },
                    { Metric: 'Low Stock Items Count', Value: kpis.lowStockCount },
                    { Metric: 'Production Quantity (PCS)', Value: kpis.productionQtyPcs },
                    { Metric: 'Dispatch Quantity (PCS)', Value: kpis.dispatchQtyPcs },
                  ];
                  exportRowsToExcel(summary, 'dashboard_kpi_summary', 'Dashboard KPIs');
                }}
                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-40"
                title="Export KPI summary to Excel"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
              </button>
              <button
                type="button"
                disabled={!kpis}
                onClick={() => {
                  if (!kpis) return;
                  const summary = [
                    { Metric: 'Date Range', Value: `${dateFrom} to ${dateTo}` },
                    { Metric: 'Total PO Value (NPR)', Value: formatCurrency(kpis.totalPoValueNpr) },
                    { Metric: 'Pending PO Count', Value: kpis.pendingPoCount },
                    { Metric: 'Outstanding Supplier Payables (NPR)', Value: formatCurrency(kpis.outstandingSupplierPaymentsNpr) },
                    { Metric: 'Outstanding Customer Receivables (NPR)', Value: formatCurrency(kpis.outstandingCustomerPaymentsNpr) },
                    { Metric: 'India Shipments In Transit', Value: kpis.indiaShipmentsInTransit },
                    { Metric: 'Third Country Shipments In Transit', Value: kpis.thirdCountryShipmentsInTransit },
                    { Metric: 'Total Inventory Value (NPR)', Value: formatCurrency(kpis.totalInventoryValueNpr) },
                    { Metric: 'Low Stock Items Count', Value: kpis.lowStockCount },
                    { Metric: 'Production Quantity (PCS)', Value: formatNumber(kpis.productionQtyPcs) },
                    { Metric: 'Dispatch Quantity (PCS)', Value: formatNumber(kpis.dispatchQtyPcs) },
                  ];
                  exportRowsToPdf(`Executive Dashboard KPIs (${dateFrom} to ${dateTo})`, summary, 'dashboard_kpi_summary');
                }}
                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-40"
                title="Export KPI summary to PDF"
              >
                <FileText className="h-3.5 w-3.5" /> PDF
              </button>
            </div>
          </div>
        }
      />

      {/* Row 1: Primary Procurement, Payables/Receivables & Transit KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Total Purchase Order Value (NPR)</p>
          <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {loading ? '...' : formatCurrency(kpis?.totalPoValueNpr)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Pending POs: <strong className="font-mono text-amber-700">{kpis?.pendingPoCount ?? 0}</strong>
          </p>
        </div>

        {/* Outstanding Supplier & Customer Payments Side by Side with Daily/Monthly/Yearly Filter */}
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Outstanding Supplier Payables</p>
            <select
              value={paymentPeriod}
              onChange={(e) => setPaymentPeriod(e.target.value as 'daily' | 'monthly' | 'yearly')}
              className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-700"
            >
              <option value="daily">Daily</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold text-amber-700 tabular-nums">
            {loading ? '...' : formatCurrency(kpis?.outstandingSupplierPaymentsNpr)}
          </p>
          <p className="mt-1 text-xs text-slate-500">Pending & In-Progress LC / TT</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Outstanding Customer Receivables</p>
            <span className="text-[11px] font-medium text-slate-400 capitalize">{paymentPeriod}</span>
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold text-cyan-700 tabular-nums">
            {loading ? '...' : formatCurrency(kpis?.outstandingCustomerPaymentsNpr)}
          </p>
          <p className="mt-1 text-xs text-slate-500">Institutional & trade receivables</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Import Shipments in Transit</p>
          <div className="mt-2 grid grid-cols-2 gap-3 border-t border-slate-100 pt-2">
            <div>
              <span className="block text-[11px] text-slate-500">India</span>
              <span className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                {kpis?.indiaShipmentsInTransit ?? 0}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-slate-500">Third Country</span>
              <span className="font-mono text-xl font-bold text-cyan-700 tabular-nums">
                {kpis?.thirdCountryShipmentsInTransit ?? 0}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Clickable Operational KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <button
          type="button"
          onClick={() => navigate('/reports?type=stock-balances')}
          className="group rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-cyan-600"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Total Inventory Value (NPR)</p>
            <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-cyan-600" />
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {loading ? '...' : formatCurrency(kpis?.totalInventoryValueNpr)}
          </p>
          <p className="mt-1 text-xs text-cyan-700 font-medium">Open Inventory Valuation Report</p>
        </button>

        <button
          type="button"
          onClick={() => navigate('/inventory?lowStock=true')}
          className="group rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-red-400"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Low-Stock Alerts</p>
            <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-red-600" />
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold text-red-700 tabular-nums">
            {kpis?.lowStockCount ?? 0} Items
          </p>
          <p className="mt-1 text-xs text-red-700 font-medium">Inspect Low-Stock Item List</p>
        </button>

        <button
          type="button"
          onClick={() => navigate('/reports?type=production-reports')}
          className="group rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-cyan-600"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Production Quantity (PCS)</p>
            <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-cyan-600" />
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {formatNumber(kpis?.productionQtyPcs)} PCS
          </p>
          <p className="mt-1 text-xs text-cyan-700 font-medium">Open Production Reports</p>
        </button>

        <button
          type="button"
          onClick={() => navigate('/reports?type=dispatch-reports')}
          className="group rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-cyan-600"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Dispatch Quantity (PCS)</p>
            <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-cyan-600" />
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {formatNumber(kpis?.dispatchQtyPcs)} PCS
          </p>
          <p className="mt-1 text-xs text-cyan-700 font-medium">Open Dispatch Reports</p>
        </button>
      </div>

      {/* Charts Grid */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="mb-3 text-sm font-semibold text-slate-900">Procurement Value Trend (NPR)</h3>
          <div className="h-64">
            <Line
              data={procurementChartData}
              options={{ responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }}
            />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="mb-3 text-sm font-semibold text-slate-900">Dispatch Quantity (PCS)</h3>
          <div className="h-64">
            <Bar
              data={dispatchChartData}
              options={{ responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }}
            />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="mb-3 text-sm font-semibold text-slate-900">Production by Category</h3>
          <div className="h-64 flex items-center justify-center">
            <Doughnut
              data={productionCatData}
              options={{ responsive: true, maintainAspectRatio: false }}
            />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="mb-3 text-sm font-semibold text-slate-900">Tender Analysis by Item (NPR)</h3>
          <div className="h-64">
            <Bar
              data={tenderItemData}
              options={{ responsive: true, maintainAspectRatio: false }}
            />
          </div>
        </div>
      </div>

      {/* Operational Lists: Recent Purchases, Low-Stock Items, Recent Inventory Transactions */}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="mb-3 text-sm font-semibold text-slate-900">Recent Purchase Items</h3>
          <div className="divide-y divide-slate-100 text-xs">
            {(data?.recentPurchaseItems || []).map((item, i) => (
              <div key={i} className="flex items-center justify-between py-2">
                <div className="min-w-0 pr-2">
                  <p className="truncate font-medium text-slate-900">{item.item_name}</p>
                  <p className="truncate text-[11px] text-slate-500">
                    {item.po_number} · {item.supplier_name}
                  </p>
                </div>
                <div className="text-right font-mono shrink-0">
                  <span className="block font-semibold text-slate-900">{formatCurrency(item.line_total_npr)}</span>
                  <span className="block text-[11px] text-slate-500">{formatNumber(item.ordered_qty)} {item.unit_symbol}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Low-Stock Alerts</h3>
            <button
              type="button"
              onClick={() => navigate('/inventory?lowStock=true')}
              className="text-xs font-semibold text-cyan-700 hover:underline"
            >
              View All
            </button>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {(data?.lowStockItems || []).map((item) => (
              <div key={item.id} className="flex items-center justify-between py-2">
                <div className="min-w-0 pr-2">
                  <p className="truncate font-medium text-slate-900">{item.item_name}</p>
                  <p className="truncate text-[11px] text-slate-500">{item.item_code} · {item.warehouse_name}</p>
                </div>
                <div className="text-right font-mono shrink-0">
                  <span className="block font-bold text-red-700">{formatNumber(item.closing_qty)} {item.unit_symbol}</span>
                  <span className="block text-[11px] text-slate-500">Min: {formatNumber(item.reorder_level)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="mb-3 text-sm font-semibold text-slate-900">Recent Inventory Ledger Txns</h3>
          <div className="divide-y divide-slate-100 text-xs">
            {(data?.recentTransactions || []).slice(0, 6).map((t) => (
              <div key={t.txn_number} className="flex items-center justify-between py-2">
                <div className="min-w-0 pr-2">
                  <p className="truncate font-medium text-slate-900">{t.item_name}</p>
                  <p className="text-[11px] text-slate-500">
                    <span className="font-mono">{t.reference_number}</span> · {formatDate(t.txn_date)}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <StatusBadge status={t.txn_type} />
                  <span className="mt-0.5 block font-mono text-[11px] font-semibold text-slate-800">
                    {t.in_qty > 0 ? `+${formatNumber(t.in_qty)}` : `-${formatNumber(t.out_qty)}`}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
