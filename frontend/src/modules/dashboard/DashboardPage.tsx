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
import { useTheme } from '../../contexts/ThemeContext';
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
  const { isDark } = useTheme();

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

  const chartTickColor = isDark ? '#f1f5f3' : '#475569';
  const chartGridColor = isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(15, 36, 29, 0.08)';
  const chartLegendColor = isDark ? '#ffffff' : '#1b3a30';

  const baseAxisOptions = {
    responsive: true,
    maintainAspectRatio: false,
    scales: {
      x: {
        ticks: { color: chartTickColor },
        grid: { color: chartGridColor },
      },
      y: {
        ticks: { color: chartTickColor },
        grid: { color: chartGridColor },
      },
    },
  };

  const procurementChartData = {
    labels: data?.charts.procurementChart.map((d) => d.label) || [],
    datasets: [
      {
        label: 'PO Value (NPR)',
        data: data?.charts.procurementChart.map((d) => d.value_npr) || [],
        borderColor: isDark ? '#34D399' : '#059669',
        backgroundColor: isDark ? 'rgba(52, 211, 153, 0.18)' : 'rgba(5, 150, 105, 0.14)',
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
        backgroundColor: isDark ? '#10B981' : '#0D2B22',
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
        backgroundColor: isDark
          ? ['#34D399', '#10B981', '#0F766E', '#F59E0B', '#64748B']
          : ['#059669', '#0D2B22', '#2E7D5B', '#C98A1A', '#64746B'],
        borderColor: isDark ? '#0f221b' : '#ffffff',
        borderWidth: 2,
      },
    ],
  };

  const tenderItemData = {
    labels: data?.charts.tenderAnalysisByItem.map((t) => t.item_name) || [],
    datasets: [
      {
        label: 'Total Quoted (NPR)',
        data: data?.charts.tenderAnalysisByItem.map((t) => t.total_amount) || [],
        backgroundColor: isDark ? '#4B6B5F' : '#94A89E',
        borderRadius: 4,
      },
      {
        label: 'Won Value (NPR)',
        data: data?.charts.tenderAnalysisByItem.map((t) => t.won_amount) || [],
        backgroundColor: isDark ? '#34D399' : '#059669',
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
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#d8e2dc] bg-white px-3 py-1.5 text-xs dark:border-[#1f4236] dark:bg-[#0f221b]">
            <Calendar className="h-3.5 w-3.5 text-emerald-600 dark:text-green-300" />
            <span className="text-slate-500 dark:text-[#e2ebe6]">From</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="rounded border border-[#d8e2dc] px-2 py-1 text-xs dark:border-[#1f4236]"
            />
            <span className="text-slate-500 dark:text-[#e2ebe6]">To</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="rounded border border-[#d8e2dc] px-2 py-1 text-xs dark:border-[#1f4236]"
            />
            <button
              type="button"
              onClick={loadDashboard}
              className="inline-flex items-center gap-1 rounded bg-[#0d2b22] px-2.5 py-1 font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600"
            >
              <RefreshCw className="h-3 w-3" /> Apply
            </button>
            <div className="flex items-center gap-1 border-l border-[#d8e2dc] pl-2 dark:border-[#1f4236]">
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
                className="inline-flex items-center gap-1 rounded border border-[#d8e2dc] px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-40 dark:border-[#1f4236] dark:text-green-300 dark:hover:bg-emerald-950/60"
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
                className="inline-flex items-center gap-1 rounded border border-[#d8e2dc] px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-40 dark:border-[#1f4236] dark:text-red-300 dark:hover:bg-red-950/60"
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
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <p className="text-xs font-medium text-slate-500 dark:text-[#e2ebe6]">Total Purchase Order Value (NPR)</p>
          <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-white">
            {loading ? '...' : formatCurrency(kpis?.totalPoValueNpr)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-[#e2ebe6]">
            Pending POs: <strong className="font-mono text-amber-700 dark:text-orange-300">{kpis?.pendingPoCount ?? 0}</strong>
          </p>
        </div>

        {/* Outstanding Supplier & Customer Payments Side by Side with Daily/Monthly/Yearly Filter */}
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500 dark:text-[#e2ebe6]">Outstanding Supplier Payables</p>
            <select
              value={paymentPeriod}
              onChange={(e) => setPaymentPeriod(e.target.value as 'daily' | 'monthly' | 'yearly')}
              className="rounded border border-[#d8e2dc] bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-700 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-[#f1f5f3]"
            >
              <option value="daily">Daily</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold text-amber-700 tabular-nums dark:text-orange-300">
            {loading ? '...' : formatCurrency(kpis?.outstandingSupplierPaymentsNpr)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-[#e2ebe6]">Pending & In-Progress LC / TT</p>
        </div>

        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500 dark:text-[#e2ebe6]">Outstanding Customer Receivables</p>
            <span className="text-[11px] font-medium text-slate-400 capitalize dark:text-orange-200">{paymentPeriod}</span>
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold text-emerald-700 tabular-nums dark:text-green-300">
            {loading ? '...' : formatCurrency(kpis?.outstandingCustomerPaymentsNpr)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-[#e2ebe6]">Institutional & trade receivables</p>
        </div>

        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <p className="text-xs font-medium text-slate-500 dark:text-[#e2ebe6]">Import Shipments in Transit</p>
          <div className="mt-2 grid grid-cols-2 gap-3 border-t border-[#e9efeb] pt-2 dark:border-[#1b3a30]">
            <div>
              <span className="block text-[11px] text-slate-500 dark:text-[#e2ebe6]">India</span>
              <span className="font-mono text-xl font-bold text-slate-900 tabular-nums dark:text-white">
                {kpis?.indiaShipmentsInTransit ?? 0}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-slate-500 dark:text-[#e2ebe6]">Third Country</span>
              <span className="font-mono text-xl font-bold text-emerald-700 tabular-nums dark:text-green-300">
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
          className="group rounded-xl border border-[#d8e2dc] bg-white p-4 text-left transition-colors hover:border-emerald-600 dark:border-[#1f4236] dark:bg-[#0f221b]"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-[#e2ebe6]">Total Inventory Value (NPR)</p>
            <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-emerald-600 dark:text-orange-200" />
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-white">
            {loading ? '...' : formatCurrency(kpis?.totalInventoryValueNpr)}
          </p>
          <p className="mt-1 text-xs text-emerald-700 font-medium dark:text-green-300">Open Inventory Valuation Report</p>
        </button>

        <button
          type="button"
          onClick={() => navigate('/inventory?lowStock=true')}
          className="group rounded-xl border border-[#d8e2dc] bg-white p-4 text-left transition-colors hover:border-red-400 dark:border-[#1f4236] dark:bg-[#0f221b]"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-[#e2ebe6]">Low-Stock Alerts</p>
            <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-red-600 dark:text-orange-200" />
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold text-red-700 tabular-nums dark:text-red-300">
            {kpis?.lowStockCount ?? 0} Items
          </p>
          <p className="mt-1 text-xs text-red-700 font-medium dark:text-red-300">Inspect Low-Stock Item List</p>
        </button>

        <button
          type="button"
          onClick={() => navigate('/reports?type=production-reports')}
          className="group rounded-xl border border-[#d8e2dc] bg-white p-4 text-left transition-colors hover:border-emerald-600 dark:border-[#1f4236] dark:bg-[#0f221b]"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-[#e2ebe6]">Production Quantity (PCS)</p>
            <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-emerald-600 dark:text-orange-200" />
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold text-emerald-700 tabular-nums dark:text-green-300">
            {formatNumber(kpis?.productionQtyPcs)} PCS
          </p>
          <p className="mt-1 text-xs text-emerald-700 font-medium dark:text-green-300">Open Production Reports</p>
        </button>

        <button
          type="button"
          onClick={() => navigate('/reports?type=dispatch-reports')}
          className="group rounded-xl border border-[#d8e2dc] bg-white p-4 text-left transition-colors hover:border-emerald-600 dark:border-[#1f4236] dark:bg-[#0f221b]"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-[#e2ebe6]">Dispatch Quantity (PCS)</p>
            <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-emerald-600 dark:text-orange-200" />
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-white">
            {formatNumber(kpis?.dispatchQtyPcs)} PCS
          </p>
          <p className="mt-1 text-xs text-emerald-700 font-medium dark:text-green-300">Open Dispatch Reports</p>
        </button>
      </div>

      {/* Charts Grid */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-5 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Procurement Value Trend (NPR)</h3>
          <div className="h-64">
            <Line
              data={procurementChartData}
              options={{ ...baseAxisOptions, plugins: { legend: { display: false } } }}
            />
          </div>
        </div>

        <div className="rounded-xl border border-[#d8e2dc] bg-white p-5 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Dispatch Quantity (PCS)</h3>
          <div className="h-64">
            <Bar
              data={dispatchChartData}
              options={{ ...baseAxisOptions, plugins: { legend: { display: false } } }}
            />
          </div>
        </div>

        <div className="rounded-xl border border-[#d8e2dc] bg-white p-5 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Production by Category</h3>
          <div className="h-64 flex items-center justify-center">
            <Doughnut
              data={productionCatData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { labels: { color: chartLegendColor } } },
              }}
            />
          </div>
        </div>

        <div className="rounded-xl border border-[#d8e2dc] bg-white p-5 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Tender Analysis by Item (NPR)</h3>
          <div className="h-64">
            <Bar
              data={tenderItemData}
              options={{
                ...baseAxisOptions,
                plugins: { legend: { labels: { color: chartLegendColor } } },
              }}
            />
          </div>
        </div>
      </div>

      {/* Operational Lists: Recent Purchases, Low-Stock Items, Recent Inventory Transactions */}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Recent Purchase Items</h3>
          <div className="divide-y divide-[#eef3f0] text-xs dark:divide-[#1a382d]">
            {(data?.recentPurchaseItems || []).map((item, i) => (
              <div key={i} className="flex items-center justify-between py-2">
                <div className="min-w-0 pr-2">
                  <p className="truncate font-medium text-slate-900 dark:text-white">{item.item_name}</p>
                  <p className="truncate text-[11px] text-slate-500 dark:text-[#e2ebe6]">
                    {item.po_number} · {item.supplier_name}
                  </p>
                </div>
                <div className="text-right font-mono shrink-0">
                  <span className="block font-semibold text-slate-900 dark:text-white">{formatCurrency(item.line_total_npr)}</span>
                  <span className="block text-[11px] text-slate-500 dark:text-[#e2ebe6]">{formatNumber(item.ordered_qty)} {item.unit_symbol}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Low-Stock Alerts</h3>
            <button
              type="button"
              onClick={() => navigate('/inventory?lowStock=true')}
              className="text-xs font-semibold text-emerald-700 hover:underline dark:text-green-300"
            >
              View All
            </button>
          </div>
          <div className="divide-y divide-[#eef3f0] text-xs dark:divide-[#1a382d]">
            {(data?.lowStockItems || []).map((item) => (
              <div key={item.id} className="flex items-center justify-between py-2">
                <div className="min-w-0 pr-2">
                  <p className="truncate font-medium text-slate-900 dark:text-white">{item.item_name}</p>
                  <p className="truncate text-[11px] text-slate-500 dark:text-[#e2ebe6]">{item.item_code} · {item.warehouse_name}</p>
                </div>
                <div className="text-right font-mono shrink-0">
                  <span className="block font-bold text-red-700 dark:text-red-300">{formatNumber(item.closing_qty)} {item.unit_symbol}</span>
                  <span className="block text-[11px] text-slate-500 dark:text-[#e2ebe6]">Min: {formatNumber(item.reorder_level)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Recent Inventory Ledger Txns</h3>
          <div className="divide-y divide-[#eef3f0] text-xs dark:divide-[#1a382d]">
            {(data?.recentTransactions || []).slice(0, 6).map((t) => (
              <div key={t.txn_number} className="flex items-center justify-between py-2">
                <div className="min-w-0 pr-2">
                  <p className="truncate font-medium text-slate-900 dark:text-white">{t.item_name}</p>
                  <p className="text-[11px] text-slate-500 dark:text-[#e2ebe6]">
                    <span className="font-mono">{t.reference_number}</span> · {formatDate(t.txn_date)}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <StatusBadge status={t.txn_type} />
                  <span className="mt-0.5 block font-mono text-[11px] font-semibold text-slate-800 dark:text-white">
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
