import React, { useMemo } from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js';
import { Bar } from 'react-chartjs-2';
import { CalendarClock, CheckCircle2, FileWarning } from 'lucide-react';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { formatCurrency, formatDate } from '../../utils/formatters';
import type { TenderRow } from './tenderTypes';

ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend);

interface TenderOverviewAnalyticsTabProps {
  rows: TenderRow[];
  onOpenTender: (id: string) => void;
}

export const TenderOverviewAnalyticsTab: React.FC<TenderOverviewAnalyticsTabProps> = ({
  rows,
  onOpenTender,
}) => {
  const analytics = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const totalBudget = rows.reduce((s, r) => s + Number(r.estimated_budget || 0), 0);
    const verified = rows.filter((r) => r.verification_status === 'Verified').length;
    const totalAmendments = rows.reduce((s, r) => s + Number(r.amendment_count || 0), 0);

    const byMonth = new Map<string, number>();
    const byCategory = new Map<string, { count: number; budget: number }>();
    const byEntity = new Map<string, { count: number; budget: number }>();
    const byRegion = new Map<string, { count: number; budget: number }>();

    const deadlines: Array<{ row: TenderRow; daysLeft: number }> = [];

    for (const r of rows) {
      const m = (r.publication_date || '').slice(0, 7) || 'Unknown';
      byMonth.set(m, (byMonth.get(m) || 0) + 1);

      const cat = r.product_category || 'Others';
      const curCat = byCategory.get(cat) || { count: 0, budget: 0 };
      curCat.count += 1;
      curCat.budget += Number(r.estimated_budget || 0);
      byCategory.set(cat, curCat);

      const ent = r.organization_name || 'Unspecified';
      const curEnt = byEntity.get(ent) || { count: 0, budget: 0 };
      curEnt.count += 1;
      curEnt.budget += Number(r.estimated_budget || 0);
      byEntity.set(ent, curEnt);

      const region = [r.district, r.province].filter(Boolean).join(', ') || r.address || 'Unspecified';
      const curReg = byRegion.get(region) || { count: 0, budget: 0 };
      curReg.count += 1;
      curReg.budget += Number(r.estimated_budget || 0);
      byRegion.set(region, curReg);

      if (r.submission_deadline) {
        const dl = Math.ceil(
          (new Date(r.submission_deadline).getTime() - new Date(today).getTime()) / 86_400_000
        );
        deadlines.push({ row: r, daysLeft: dl });
      }
    }

    const dueSoon = deadlines
      .filter((d) => d.daysLeft >= 0 && d.daysLeft <= 30)
      .sort((a, b) => a.daysLeft - b.daysLeft);

    const monthLabels = Array.from(byMonth.keys()).sort();
    const categoryEntries = Array.from(byCategory.entries()).sort((a, b) => b[1].count - a[1].count);
    const entityEntries = Array.from(byEntity.entries()).sort((a, b) => b[1].budget - a[1].budget).slice(0, 8);
    const regionEntries = Array.from(byRegion.entries()).sort((a, b) => b[1].count - a[1].count).slice(0, 8);
    const amendedRows = rows.filter((r) => Number(r.amendment_count || 0) > 0);

    return {
      totalBudget,
      verified,
      unverified: rows.length - verified,
      dueIn7: dueSoon.filter((d) => d.daysLeft <= 7).length,
      totalAmendments,
      monthLabels,
      monthValues: monthLabels.map((m) => byMonth.get(m) || 0),
      categoryEntries,
      entityEntries,
      regionEntries,
      dueSoon: dueSoon.slice(0, 8),
      amendedRows,
    };
  }, [rows]);

  const monthChartData = {
    labels: analytics.monthLabels,
    datasets: [
      {
        label: 'Published Tenders',
        data: analytics.monthValues,
        backgroundColor: '#10b981',
        borderRadius: 6,
      },
    ],
  };

  const categoryChartData = {
    labels: analytics.categoryEntries.map(([k]) => k),
    datasets: [
      {
        label: 'Tenders',
        data: analytics.categoryEntries.map(([, v]) => v.count),
        backgroundColor: ['#059669', '#f59e0b', '#0ea5e9', '#64748b'],
        borderRadius: 6,
      },
    ],
  };

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: false } },
    scales: {
      y: { beginAtZero: true, ticks: { precision: 0 } },
    },
  };

  return (
    <div className="space-y-4">
      {/* Executive Overview KPIs */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-[#e2ebe6]">
            Total Tenders
          </span>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-white">{rows.length}</div>
          <span className="text-[11px] text-slate-500 dark:text-[#c7d6ce]">Central Tender Master</span>
        </div>
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-[#e2ebe6]">
            Total Est. Budget
          </span>
          <div className="mt-1 font-mono text-xl font-bold text-emerald-700 dark:text-green-300">
            {formatCurrency(analytics.totalBudget)}
          </div>
          <span className="text-[11px] text-slate-500 dark:text-[#c7d6ce]">Disclosed budgets only</span>
        </div>
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-[#e2ebe6]">
            Verified / Unverified
          </span>
          <div className="mt-1 font-mono text-2xl font-bold text-emerald-700 dark:text-green-300">
            {analytics.verified}
            <span className="text-base font-medium text-amber-700 dark:text-orange-300"> / {analytics.unverified}</span>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-[#c7d6ce]">Staff review status</span>
        </div>
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-[#e2ebe6]">
            Deadlines ≤ 7 Days
          </span>
          <div className="mt-1 font-mono text-2xl font-bold text-amber-700 dark:text-orange-300">
            {analytics.dueIn7}
          </div>
          <span className="text-[11px] text-slate-500 dark:text-[#c7d6ce]">Requires urgent action</span>
        </div>
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-[#e2ebe6]">
            Total Amendments
          </span>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-white">
            {analytics.totalAmendments}
          </div>
          <span className="text-[11px] text-slate-500 dark:text-[#c7d6ce]">
            Across {analytics.amendedRows.length} tender(s)
          </span>
        </div>
      </div>

      {/* Charts */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-white">
            Monthly Tender Publications
          </h3>
          <div className="h-56">
            {analytics.monthLabels.length > 0 ? (
              <Bar data={monthChartData} options={chartOptions} />
            ) : (
              <p className="py-16 text-center text-xs text-slate-500 dark:text-[#c7d6ce]">No tender records yet.</p>
            )}
          </div>
        </div>
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-white">
            Procurement Category Analysis
          </h3>
          <div className="h-56">
            {analytics.categoryEntries.length > 0 ? (
              <Bar data={categoryChartData} options={chartOptions} />
            ) : (
              <p className="py-16 text-center text-xs text-slate-500 dark:text-[#c7d6ce]">No category data yet.</p>
            )}
          </div>
        </div>
      </div>

      {/* Organization & Province/District Breakdown */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-white">
            Organization & Budget Analysis (Top Entities)
          </h3>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#e6eee9] text-xs dark:divide-[#173529]">
              <thead className="text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">
                <tr>
                  <th className="py-1.5 text-left">Public Entity</th>
                  <th className="py-1.5 text-right">Tenders</th>
                  <th className="py-1.5 text-right">Est. Budget</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f5f2] dark:divide-[#142e24]">
                {analytics.entityEntries.map(([name, val]) => (
                  <tr key={name}>
                    <td className="py-1.5 pr-2 font-medium text-slate-900 dark:text-white">{name}</td>
                    <td className="py-1.5 text-right font-mono text-slate-700 dark:text-[#e2ebe6]">{val.count}</td>
                    <td className="py-1.5 text-right font-mono text-emerald-700 dark:text-green-300">
                      {formatCurrency(val.budget)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-white">
            Province & District Distribution
          </h3>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#e6eee9] text-xs dark:divide-[#173529]">
              <thead className="text-[11px] font-semibold text-slate-600 dark:text-[#e2ebe6]">
                <tr>
                  <th className="py-1.5 text-left">District / Province</th>
                  <th className="py-1.5 text-right">Tenders</th>
                  <th className="py-1.5 text-right">Est. Budget</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f5f2] dark:divide-[#142e24]">
                {analytics.regionEntries.map(([name, val]) => (
                  <tr key={name}>
                    <td className="py-1.5 pr-2 font-medium text-slate-900 dark:text-white">{name}</td>
                    <td className="py-1.5 text-right font-mono text-slate-700 dark:text-[#e2ebe6]">{val.count}</td>
                    <td className="py-1.5 text-right font-mono text-emerald-700 dark:text-green-300">
                      {formatCurrency(val.budget)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Deadline & Amendment Trackers */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <h3 className="mb-3 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-white">
            <CalendarClock className="h-4 w-4 text-amber-600 dark:text-orange-300" /> Upcoming Deadlines (Next 30 Days)
          </h3>
          {analytics.dueSoon.length === 0 ? (
            <p className="py-4 text-xs text-slate-500 dark:text-[#c7d6ce]">No active deadlines within the next 30 days.</p>
          ) : (
            <ul className="divide-y divide-[#e6eee9] text-xs dark:divide-[#173529]">
              {analytics.dueSoon.map(({ row, daysLeft }) => (
                <li key={row.id} className="flex items-center justify-between gap-2 py-2">
                  <button
                    type="button"
                    onClick={() => onOpenTender(row.id)}
                    className="min-w-0 flex-1 text-left hover:underline"
                  >
                    <span className="block truncate font-semibold text-slate-900 dark:text-white">
                      {row.tender_number} — {row.tender_name}
                    </span>
                    <span className="block text-[11px] text-slate-600 dark:text-[#e2ebe6]">
                      {row.organization_name} · Due {formatDate(row.submission_deadline)}
                    </span>
                  </button>
                  <span
                    className={`shrink-0 rounded px-2 py-0.5 font-mono text-[11px] font-bold ${
                      daysLeft <= 7
                        ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                        : 'bg-amber-100 text-amber-800 dark:bg-orange-950/50 dark:text-orange-300'
                    }`}
                  >
                    {daysLeft}d left
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
          <h3 className="mb-3 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-white">
            <FileWarning className="h-4 w-4 text-emerald-700 dark:text-green-300" /> Amendment Tracking
          </h3>
          {analytics.amendedRows.length === 0 ? (
            <div className="flex items-center gap-2 py-4 text-xs text-slate-500 dark:text-[#c7d6ce]">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-green-400" />
              No tender amendments recorded yet. Changes detected during Excel uploads are logged automatically.
            </div>
          ) : (
            <ul className="divide-y divide-[#e6eee9] text-xs dark:divide-[#173529]">
              {analytics.amendedRows.slice(0, 8).map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-2 py-2">
                  <button
                    type="button"
                    onClick={() => onOpenTender(row.id)}
                    className="min-w-0 flex-1 text-left hover:underline"
                  >
                    <span className="block truncate font-semibold text-slate-900 dark:text-white">
                      {row.tender_number} — {row.tender_name}
                    </span>
                    <span className="block text-[11px] text-slate-600 dark:text-[#e2ebe6]">
                      {row.organization_name}
                    </span>
                  </button>
                  <StatusBadge status={`${row.amendment_count} Amend.`} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
