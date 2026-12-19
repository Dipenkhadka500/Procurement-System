import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Search,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  X,
} from 'lucide-react';
import { exportRowsToExcel, exportRowsToPdf } from '../../utils/formatters';

export interface ColumnDef<T> {
  key: string;
  header: string;
  align?: 'left' | 'right' | 'center';
  sortable?: boolean;
  sortValue?: (row: T) => string | number;
  render: (row: T) => React.ReactNode;
}

export interface DataTableDateFilter<T> {
  getDate: (row: T) => string | undefined | null;
  defaultFrom?: string;
  defaultTo?: string;
  label?: string;
}

export interface DataTableExportConfig<T> {
  fileName: string;
  title: string;
  sheetName?: string;
  mapRow: (row: T) => Record<string, unknown>;
}

interface DataTableProps<T> {
  data: T[];
  columns: ColumnDef<T>[];
  rowKey: (row: T) => string;
  searchPlaceholder?: string;
  searchFilter?: (row: T, query: string) => boolean;
  loading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  pageSize?: number;
  toolbarExtras?: React.ReactNode;
  dateFilter?: DataTableDateFilter<T>;
  exportConfig?: DataTableExportConfig<T>;
}

export function DataTable<T>({
  data,
  columns,
  rowKey,
  searchPlaceholder = 'Search records...',
  searchFilter,
  loading = false,
  emptyTitle = 'No records found',
  emptyDescription = 'Try adjusting your search query or create a new entry.',
  emptyAction,
  pageSize = 10,
  toolbarExtras,
  dateFilter,
  exportConfig,
}: DataTableProps<T>) {
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState(dateFilter?.defaultFrom || '');
  const [dateTo, setDateTo] = useState(dateFilter?.defaultTo || '');
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    let list = data;

    if (dateFilter && (dateFrom || dateTo)) {
      list = list.filter((row) => {
        const raw = dateFilter.getDate(row);
        if (!raw) return false;
        const d = raw.slice(0, 10);
        if (dateFrom && d < dateFrom) return false;
        if (dateTo && d > dateTo) return false;
        return true;
      });
    }

    const q = search.trim().toLowerCase();
    if (!q) return list;
    if (searchFilter) return list.filter((r) => searchFilter(r, q));
    return list.filter((row) => JSON.stringify(row).toLowerCase().includes(q));
  }, [data, search, searchFilter, dateFilter, dateFrom, dateTo]);

  const sorted = useMemo(() => {
    if (!sortCol) return filtered;
    const col = columns.find((c) => c.key === sortCol);
    if (!col?.sortValue) return filtered;
    return [...filtered].sort((a, b) => {
      const va = col.sortValue!(a);
      const vb = col.sortValue!(b);
      if (va < vb) return sortDir === 'asc' ? -1 : 1;
      if (va > vb) return sortDir === 'asc' ? 1 : -1;
      return 0;
    });
  }, [filtered, sortCol, sortDir, columns]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginated = sorted.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleSort = (col: ColumnDef<T>) => {
    if (!col.sortable) return;
    if (sortCol === col.key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(col.key);
      setSortDir('asc');
    }
  };

  const handleExportExcel = () => {
    if (!exportConfig) return;
    const rows = sorted.map(exportConfig.mapRow);
    exportRowsToExcel(rows, exportConfig.fileName, exportConfig.sheetName || exportConfig.title);
  };

  const handleExportPdf = () => {
    if (!exportConfig) return;
    const rows = sorted.map(exportConfig.mapRow);
    const rangeLabel = dateFrom || dateTo ? ` (${dateFrom || 'Start'} to ${dateTo || 'Today'})` : '';
    exportRowsToPdf(`${exportConfig.title}${rangeLabel}`, rows, exportConfig.fileName);
  };

  return (
    <div className="rounded-xl border border-[#d8e2dc] bg-white dark:border-[#1f4236] dark:bg-[#0f221b]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e9efeb] px-4 py-3 dark:border-[#1b3a30]">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative min-w-[200px] flex-1 max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#738a7e] dark:text-orange-200" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={searchPlaceholder}
              className="w-full rounded-lg border border-[#d8e2dc] bg-[#f4f7f5] py-1.5 pr-3 pl-9 text-sm text-[#0f241d] placeholder:text-[#7a9085] focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-[#1f4236] dark:bg-[#142d24] dark:text-white dark:placeholder:text-[#d5e3dc] dark:focus:bg-[#19382d]"
            />
          </div>

          {dateFilter && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="font-medium text-[#5e7368] dark:text-[#e2ebe6]">{dateFilter.label || 'Date'}:</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
                aria-label="Date from"
                className="rounded-lg border border-[#d8e2dc] bg-[#f4f7f5] px-2 py-1 text-xs text-[#1b3a30] focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-[#1f4236] dark:bg-[#142d24] dark:text-white dark:focus:bg-[#19382d]"
              />
              <span className="text-[#738a7e] dark:text-orange-200">to</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(1);
                }}
                aria-label="Date to"
                className="rounded-lg border border-[#d8e2dc] bg-[#f4f7f5] px-2 py-1 text-xs text-[#1b3a30] focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-[#1f4236] dark:bg-[#142d24] dark:text-white dark:focus:bg-[#19382d]"
              />
              {(dateFrom || dateTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setDateFrom('');
                    setDateTo('');
                    setPage(1);
                  }}
                  title="Clear date filter"
                  className="rounded p-1 text-[#738a7e] hover:bg-[#e9efeb] hover:text-[#0f241d] dark:text-orange-200 dark:hover:bg-[#1f4437] dark:hover:text-[#ebf5f0]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {toolbarExtras}
          {exportConfig && (
            <div className="flex items-center gap-1.5 border-l border-[#d8e2dc] pl-2 dark:border-[#1f4236]">
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={sorted.length === 0}
                className="inline-flex items-center gap-1 rounded-lg border border-[#d8e2dc] bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50 disabled:opacity-40 dark:border-[#1f4236] dark:bg-[#0f221b] dark:text-green-300 dark:hover:bg-emerald-950/60"
                title="Export filtered rows to Excel"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Excel
              </button>
              <button
                type="button"
                onClick={handleExportPdf}
                disabled={sorted.length === 0}
                className="inline-flex items-center gap-1 rounded-lg border border-[#d8e2dc] bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-40 dark:border-[#1f4236] dark:bg-[#0f221b] dark:text-red-300 dark:hover:bg-red-950/60"
                title="Export filtered rows to PDF"
              >
                <FileText className="h-3.5 w-3.5" />
                PDF
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-[#e9efeb] bg-[#f4f7f5]/90 text-xs font-semibold text-[#3c5649] dark:border-[#1b3a30] dark:bg-[#142d24]/90 dark:text-[#f1f5f3]">
              {columns.map((col) => (
                <th
                  key={col.key}
                  onClick={() => toggleSort(col)}
                  className={`px-4 py-3 whitespace-nowrap ${
                    col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                  } ${col.sortable ? 'cursor-pointer select-none hover:text-[#0f241d] dark:hover:text-[#ebf5f0]' : ''}`}
                >
                  <span className="inline-flex items-center gap-1">
                    {col.header}
                    {col.sortable &&
                      (sortCol === col.key ? (
                        sortDir === 'asc' ? (
                          <ArrowUp className="h-3.5 w-3.5 text-emerald-700 dark:text-green-300" />
                        ) : (
                          <ArrowDown className="h-3.5 w-3.5 text-emerald-700 dark:text-green-300" />
                        )
                      ) : (
                        <ArrowUpDown className="h-3.5 w-3.5 text-[#8ea398] dark:text-orange-200" />
                      ))}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#eef3f0] dark:divide-[#1a382d]">
            {loading ? (
              Array.from({ length: 5 }).map((_, idx) => (
                <tr key={idx}>
                  {columns.map((c) => (
                    <td key={c.key} className="px-4 py-3">
                      <div className="h-4 w-full rounded bg-[#e9efeb] dark:bg-[#1b3d30]" />
                    </td>
                  ))}
                </tr>
              ))
            ) : paginated.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-6 py-12 text-center">
                  <p className="text-sm font-semibold text-[#0f241d] dark:text-white">{emptyTitle}</p>
                  <p className="mt-1 text-xs text-[#5e7368] dark:text-[#e2ebe6]">{emptyDescription}</p>
                  {emptyAction && <div className="mt-4">{emptyAction}</div>}
                </td>
              </tr>
            ) : (
              paginated.map((row) => (
                <tr key={rowKey(row)} className="hover:bg-[#f4f7f5]/75 transition-colors dark:hover:bg-[#19382d]/80">
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-4 py-2.5 text-[#223d33]  dark:text-[#f1f5f3]${
                        col.align === 'right'
                          ? 'text-right tabular-nums'
                          : col.align === 'center'
                          ? 'text-center'
                          : 'text-left'
                      }`}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between border-t border-[#d8e2dc] px-4 py-2.5 text-xs text-slate-500 dark:border-[#1f4236] dark:text-[#e2ebe6]">
        <span className="tabular-nums">
          Showing {sorted.length === 0 ? 0 : (safePage - 1) * pageSize + 1}–
          {Math.min(safePage * pageSize, sorted.length)} of {sorted.length} records
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="inline-flex items-center rounded border border-[#d8e2dc] bg-white px-2 py-1 text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-[#1f4236] dark:bg-[#0f221b] dark:text-[#e2ebe6] dark:hover:bg-[#19382d]"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="px-2 font-medium text-slate-700 tabular-nums dark:text-[#f1f5f3]">
            Page {safePage} / {totalPages}
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="inline-flex items-center rounded border border-[#d8e2dc] bg-white px-2 py-1 text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-[#1f4236] dark:bg-[#0f221b] dark:text-[#e2ebe6] dark:hover:bg-[#19382d]"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
