import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  Plus,
  Pencil,
  Warehouse as WarehouseIcon,
  Upload,
  Download,
  Package,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { apiGet, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import type { ItemMaster, Warehouse } from '../../types/erp';
import { formatCurrency, formatNumber } from '../../utils/formatters';

interface ParsedImportRow {
  rowNum: number;
  itemCode: string;
  hsnCode: string;
  itemName: string;
  category: string;
  baseUnit: string;
  conversionUnit: string;
  conversionQty: string | number;
  reorderLevel: string | number;
  valid: boolean;
  error?: string;
}

const REQUIRED_HEADERS = [
  'Item code',
  'HSN code',
  'Item name',
  'category',
  'base unit',
  'conversion unit',
  'conversion qty',
  'stock/reorder level',
];

function normalizeHeader(h: unknown): string {
  return String(h || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace('recorder', 'reorder');
}

export const ItemsPage: React.FC = () => {
  const { master, refreshMaster, hasPermission } = useAuth();
  const { notifySuccess, notifyError } = useNotification();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [section, setSection] = useState<'items' | 'warehouses'>('items');
  const [rows, setRows] = useState<ItemMaster[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [loading, setLoading] = useState(true);

  const [itemModal, setItemModal] = useState(false);
  const [whModal, setWhModal] = useState(false);
  const [importModal, setImportModal] = useState(false);

  const [importRows, setImportRows] = useState<ParsedImportRow[]>([]);
  const [importFileName, setImportFileName] = useState('');
  const [headerError, setHeaderError] = useState('');
  const [importing, setImporting] = useState(false);
  const [savingItem, setSavingItem] = useState(false);
  const [savingWh, setSavingWh] = useState(false);

  const [form, setForm] = useState({
    id: '',
    itemCode: '',
    itemName: '',
    categoryId: '',
    unitId: '',
    hsnCode: '',
    reorderLevel: 0,
    standardRate: 0,
    description: '',
    enableConversion: false,
    fromUnitId: '',
    toUnitId: '',
    factor: 60,
    convDesc: '',
  });

  const [whForm, setWhForm] = useState({ id: '', code: '', name: '', location: '', managerName: '' });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [itemData, whData] = await Promise.all([
        apiGet<ItemMaster[]>('/items'),
        apiGet<Warehouse[]>('/warehouses'),
      ]);
      setRows(itemData);
      setWarehouses(whData);
    } catch (err) {
      notifyError('Failed to load master data', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openNewItem = async () => {
    let activeMaster = master;
    if (!activeMaster?.categories?.length || !activeMaster?.units?.length) {
      try {
        activeMaster = await refreshMaster();
      } catch {
        // handled below
      }
    }
    let nextCode = '';
    try {
      const res = await apiGet<{ code: string }>('/next-code/item');
      nextCode = res?.code || '';
    } catch {
      // backend auto-generates if empty
    }
    // Guard against stale auto-code colliding with already loaded items
    const existingCodes = new Set(rows.map((r) => r.item_code.trim().toUpperCase()));
    if (!nextCode || existingCodes.has(nextCode.toUpperCase())) {
      let maxNum = 0;
      for (const r of rows) {
        const m = r.item_code.match(/^ITM-(\d+)$/i);
        if (m) {
          const n = Number(m[1]);
          if (Number.isFinite(n) && n > maxNum) maxNum = n;
        }
      }
      nextCode = `ITM-${String(maxNum + 1).padStart(4, '0')}`;
    }
    const firstUnit = activeMaster?.units[0]?.id || '';
    const altUnit = activeMaster?.units.find((u) => u.id !== firstUnit)?.id || firstUnit;
    setForm({
      id: '',
      itemCode: nextCode,
      itemName: '',
      categoryId: activeMaster?.categories[0]?.id || '',
      unitId: firstUnit,
      hsnCode: '',
      reorderLevel: 100,
      standardRate: 0,
      description: '',
      enableConversion: false,
      fromUnitId: altUnit,
      toUnitId: firstUnit,
      factor: 1,
      convDesc: '',
    });
    setItemModal(true);
  };

  const openEditItem = (it: ItemMaster) => {
    const firstConv = it.conversions?.[0] as
      | (NonNullable<ItemMaster['conversions']>[number] & {
          from_unit_id?: string;
          to_unit_id?: string;
        })
      | undefined;
    const matchedFrom =
      (firstConv?.from_unit_id && master?.units.find((u) => u.id === firstConv.from_unit_id)?.id) ||
      (firstConv?.from_unit &&
        master?.units.find((u) => u.symbol.toLowerCase() === firstConv.from_unit.toLowerCase())?.id) ||
      master?.units.find((u) => u.id !== it.unit_id)?.id ||
      it.unit_id;
    const matchedTo =
      (firstConv?.to_unit_id && master?.units.find((u) => u.id === firstConv.to_unit_id)?.id) ||
      it.unit_id;

    setForm({
      id: it.id,
      itemCode: it.item_code,
      itemName: it.item_name,
      categoryId: it.category_id,
      unitId: it.unit_id,
      hsnCode: it.hsn_code || '',
      reorderLevel: Number.isFinite(Number(it.reorder_level)) ? Number(it.reorder_level) : 0,
      standardRate: Number.isFinite(Number(it.standard_rate)) ? Number(it.standard_rate) : 0,
      description: it.description || '',
      enableConversion: Boolean(firstConv),
      fromUnitId: matchedFrom,
      toUnitId: matchedTo,
      factor: Number(firstConv?.conversion_factor || 1) > 0 ? Number(firstConv?.conversion_factor || 1) : 1,
      convDesc: firstConv?.description || '',
    });
    setItemModal(true);
  };

  const openNewWarehouse = async () => {
    let nextCode = '';
    try {
      const res = await apiGet<{ code: string }>('/next-code/warehouse');
      nextCode = res?.code || '';
    } catch {
      // backend auto-generates if empty
    }
    setWhForm({ id: '', code: nextCode, name: '', location: '', managerName: '' });
    setWhModal(true);
  };

  const openEditWarehouse = (w: Warehouse) => {
    setWhForm({
      id: w.id,
      code: w.code,
      name: w.name,
      location: w.location,
      managerName: w.manager_name || '',
    });
    setWhModal(true);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingItem) return;
    const categoryId = form.categoryId || master?.categories[0]?.id || '';
    const unitId = form.unitId || master?.units[0]?.id || '';
    const itemName = form.itemName.trim();
    if (!itemName || !categoryId || !unitId) {
      notifyError('Missing required fields', 'Enter an item name and ensure Category and Base Unit are selected.');
      return;
    }
    const reorderLevel = Number.isFinite(Number(form.reorderLevel)) ? Math.max(0, Number(form.reorderLevel)) : 0;
    const standardRate = Number.isFinite(Number(form.standardRate)) ? Math.max(0, Number(form.standardRate)) : 0;
    const factor = Number.isFinite(Number(form.factor)) ? Number(form.factor) : 0;

    if (form.enableConversion) {
      if (!form.fromUnitId || !form.toUnitId || form.fromUnitId === form.toUnitId) {
        notifyError('Invalid conversion rule', 'Choose two different units for the UOM conversion rule.');
        return;
      }
      if (!(factor > 0)) {
        notifyError('Invalid conversion factor', 'Conversion quantity must be greater than 0.');
        return;
      }
    }

    setSavingItem(true);
    try {
      const selectedCat = master?.categories.find((c) => c.id === categoryId);
      const selectedUnit = master?.units.find((u) => u.id === unitId);
      const fromUnit = master?.units.find((u) => u.id === form.fromUnitId);
      const toUnit = master?.units.find((u) => u.id === form.toUnitId);
      const autoDesc =
        form.convDesc.trim() ||
        (fromUnit && toUnit ? `1 ${fromUnit.symbol} = ${factor} ${toUnit.symbol}` : undefined);

      const res = await apiPost<{ id: string; itemCode: string }>('/items', {
        id: form.id || undefined,
        itemCode: form.itemCode.trim(),
        itemName,
        categoryId,
        categoryCode: selectedCat?.code,
        categoryType: selectedCat?.category_type,
        categoryName: selectedCat?.name,
        unitId,
        unitSymbol: selectedUnit?.symbol,
        hsnCode: form.hsnCode.trim(),
        reorderLevel,
        standardRate,
        description: form.description.trim(),
        conversion: form.enableConversion
          ? {
              fromUnitId: form.fromUnitId,
              fromUnitSymbol: fromUnit?.symbol,
              toUnitId: form.toUnitId,
              toUnitSymbol: toUnit?.symbol,
              factor,
              description: autoDesc,
            }
          : form.id
            ? null
            : undefined,
      });
      notifySuccess(form.id ? 'Item Updated' : 'Item Saved', `${res.data?.itemCode || form.itemCode} — ${itemName}`);
      setItemModal(false);
      await Promise.all([loadData(), refreshMaster()]);
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (/category|unit/i.test(message)) {
        refreshMaster().catch(() => {});
      }
      notifyError('Save failed', message);
    } finally {
      setSavingItem(false);
    }
  };

  const handleSaveWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingWh) return;
    setSavingWh(true);
    try {
      await apiPost('/warehouses', {
        id: whForm.id || undefined,
        code: whForm.code.trim(),
        name: whForm.name.trim(),
        location: whForm.location.trim(),
        managerName: whForm.managerName.trim(),
      });
      notifySuccess(whForm.id ? 'Warehouse Updated' : 'Warehouse Added', whForm.name.trim());
      setWhModal(false);
      setWhForm({ id: '', code: '', name: '', location: '', managerName: '' });
      await Promise.all([loadData(), refreshMaster()]);
    } catch (err) {
      notifyError('Failed to save warehouse', err instanceof Error ? err.message : '');
    } finally {
      setSavingWh(false);
    }
  };

  const handleDownloadTemplate = () => {
    const sampleRows = [
      REQUIRED_HEADERS,
      ['FG-MASK-01', '6307.90', 'Surgical Face Mask', 'Finished Goods', 'PKT', 'CTN', 48, 500],
      ['RM-GLOVE-01', '4015.11', 'Nitrile Raw Latex', 'Raw Materials', 'KG', 'DRUM', 200, 1000],
    ];
    const ws = XLSX.utils.aoa_to_sheet(sampleRows);
    ws['!cols'] = [
      { wch: 15 },
      { wch: 12 },
      { wch: 24 },
      { wch: 20 },
      { wch: 12 },
      { wch: 16 },
      { wch: 15 },
      { wch: 20 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Item Import Template');
    XLSX.writeFile(wb, 'item_master_import_template.xlsx');
    notifySuccess('Template Downloaded', 'Fill rows following the exact column order and import back.');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportFileName(file.name);
    setHeaderError('');
    setImportRows([]);

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(firstSheet, { header: 1, defval: '' });

      if (matrix.length === 0) {
        setHeaderError('The uploaded file is empty.');
        return;
      }

      const rawHeaders = (matrix[0] || []).slice(0, 8).map(normalizeHeader);
      const expected = REQUIRED_HEADERS.map(normalizeHeader);

      const mismatch = expected.findIndex((exp, idx) => rawHeaders[idx] !== exp);
      if (mismatch !== -1) {
        setHeaderError(
          `Invalid column sequence at column ${mismatch + 1}. Expected "${REQUIRED_HEADERS[mismatch]}", found "${matrix[0]?.[mismatch] || '(empty)'}". Required order: ${REQUIRED_HEADERS.join(', ')}.`
        );
        return;
      }

      const parsed: ParsedImportRow[] = [];
      const catSet = new Set(
        (master?.categories || []).flatMap((c) => [
          c.category_type.toLowerCase(),
          c.name.toLowerCase(),
          c.code.toLowerCase(),
        ])
      );

      for (let r = 1; r < matrix.length; r++) {
        const line = matrix[r];
        if (!line || line.every((cell) => String(cell ?? '').trim() === '')) continue;

        const itemCode = String(line[0] ?? '').trim();
        const hsnCode = String(line[1] ?? '').trim();
        const itemName = String(line[2] ?? '').trim();
        const category = String(line[3] ?? '').trim();
        const baseUnit = String(line[4] ?? '').trim();
        const conversionUnit = String(line[5] ?? '').trim();
        const conversionQty = line[6] === '' ? '' : Number(line[6]);
        const reorderLevel = line[7] === '' ? 0 : Number(line[7]);

        const errs: string[] = [];
        if (!itemCode) errs.push('Missing Item code');
        if (!itemName) errs.push('Missing Item name');
        if (!category) errs.push('Missing Category');
        else if (catSet.size > 0 && !catSet.has(category.toLowerCase())) {
          errs.push(`Unknown category "${category}"`);
        }
        if (!baseUnit) errs.push('Missing Base unit');
        if (conversionUnit && (conversionQty === '' || Number.isNaN(Number(conversionQty)) || Number(conversionQty) <= 0)) {
          errs.push('Invalid conversion qty');
        }
        if (Number.isNaN(Number(reorderLevel)) || Number(reorderLevel) < 0) {
          errs.push('Invalid reorder level');
        }

        parsed.push({
          rowNum: r + 1,
          itemCode,
          hsnCode,
          itemName,
          category,
          baseUnit,
          conversionUnit,
          conversionQty: conversionQty === '' ? '' : Number(conversionQty),
          reorderLevel: Number.isNaN(Number(reorderLevel)) ? 0 : Number(reorderLevel),
          valid: errs.length === 0,
          error: errs.join('; '),
        });
      }

      if (parsed.length === 0) {
        setHeaderError('Headers matched, but no item data rows were found below row 1.');
        return;
      }

      setImportRows(parsed);
    } catch (err) {
      setHeaderError(err instanceof Error ? err.message : 'Unable to parse Excel file.');
    }
  };

  const handleConfirmImport = async () => {
    const validRows = importRows.filter((r) => r.valid);
    if (validRows.length === 0) {
      notifyError('No valid rows', 'Fix validation errors before importing.');
      return;
    }
    setImporting(true);
    try {
      const res = await apiPost<{ importedCount: number; updatedCount: number; errors: string[] }>(
        '/items/bulk-import',
        {
          rows: validRows.map((r) => ({
            itemCode: r.itemCode,
            hsnCode: r.hsnCode,
            itemName: r.itemName,
            category: r.category,
            baseUnit: r.baseUnit,
            conversionUnit: r.conversionUnit,
            conversionQty: r.conversionQty,
            reorderLevel: r.reorderLevel,
          })),
        }
      );
      notifySuccess(
        'Bulk Import Complete',
        `Created ${res.data.importedCount} new item(s) and updated ${res.data.updatedCount} existing item(s).`
      );
      setImportModal(false);
      setImportRows([]);
      setImportFileName('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      await Promise.all([loadData(), refreshMaster()]);
    } catch (err) {
      notifyError('Import failed', err instanceof Error ? err.message : '');
    } finally {
      setImporting(false);
    }
  };

  const itemColumns: ColumnDef<ItemMaster>[] = [
    {
      key: 'code',
      header: 'Item Code',
      sortable: true,
      sortValue: (i) => i.item_code,
      render: (i) => <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{i.item_code}</span>,
    },
    {
      key: 'hsn',
      header: 'HSN Code',
      sortable: true,
      sortValue: (i) => i.hsn_code || '',
      render: (i) => <span className="font-mono text-xs text-slate-600 dark:text-[#e2ebe6]">{i.hsn_code || '—'}</span>,
    },
    {
      key: 'name',
      header: 'Item Name & UOM',
      sortable: true,
      sortValue: (i) => i.item_name,
      render: (i) => (
        <div>
          <span className="block font-medium text-slate-900 dark:text-white">{i.item_name}</span>
          <span className="block text-xs text-slate-500 dark:text-[#e2ebe6]">
            Base UOM: {i.unit_symbol}
            {i.conversions && i.conversions.length > 0 && ` · ${i.conversions[0].description}`}
          </span>
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      sortable: true,
      sortValue: (i) => i.category_type,
      render: (i) => <span className="text-xs font-medium text-slate-700 dark:text-[#f1f5f3]">{i.category_type}</span>,
    },
    {
      key: 'stock',
      header: 'Stock / Reorder Level',
      align: 'right',
      sortable: true,
      sortValue: (i) => i.current_stock || 0,
      render: (i) => {
        const cur = i.current_stock || 0;
        const low = i.reorder_level > 0 && cur <= i.reorder_level;
        return (
          <div className="text-right text-xs">
            <span className={`block font-mono font-semibold ${low ? 'text-red-700 dark:text-red-300' : 'text-slate-900 dark:text-white'}`}>
              {formatNumber(cur)} {i.unit_symbol}
            </span>
            <span className="block text-slate-500 dark:text-[#e2ebe6]">Reorder: {formatNumber(i.reorder_level)}</span>
          </div>
        );
      },
    },
    {
      key: 'status',
      header: 'Stock State',
      sortable: true,
      sortValue: (i) => (i.reorder_level > 0 && (i.current_stock || 0) <= i.reorder_level ? 0 : 1),
      render: (i) => {
        const low = i.reorder_level > 0 && (i.current_stock || 0) <= i.reorder_level;
        return <StatusBadge status={low ? 'Low Stock' : 'Normal'} />;
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (i) =>
        hasPermission('ITEM_MANAGE') ? (
          <button
            type="button"
            onClick={() => openEditItem(i)}
            className="inline-flex items-center gap-1 rounded border border-[#d8e2dc] px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]"
          >
            <Pencil className="h-3.5 w-3.5" /> Edit
          </button>
        ) : null,
    },
  ];

  const warehouseColumns: ColumnDef<Warehouse>[] = [
    {
      key: 'code',
      header: 'Warehouse Code',
      sortable: true,
      sortValue: (w) => w.code,
      render: (w) => <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{w.code}</span>,
    },
    {
      key: 'name',
      header: 'Warehouse Name',
      sortable: true,
      sortValue: (w) => w.name,
      render: (w) => <span className="font-medium text-slate-900 dark:text-white">{w.name}</span>,
    },
    {
      key: 'location',
      header: 'Location',
      sortable: true,
      sortValue: (w) => w.location,
      render: (w) => <span className="text-xs text-slate-700 dark:text-[#f1f5f3]">{w.location}</span>,
    },
    {
      key: 'manager',
      header: 'Store Manager',
      render: (w) => <span className="text-xs text-slate-600 dark:text-[#e2ebe6]">{w.manager_name || '—'}</span>,
    },
    {
      key: 'items',
      header: 'Items Stored',
      align: 'right',
      sortable: true,
      sortValue: (w) => w.item_count || 0,
      render: (w) => <span className="font-mono text-xs font-medium text-slate-900 dark:text-white">{formatNumber(w.item_count || 0, 0)}</span>,
    },
    {
      key: 'units',
      header: 'Total Units',
      align: 'right',
      sortable: true,
      sortValue: (w) => w.total_units || 0,
      render: (w) => <span className="font-mono text-xs text-slate-700 dark:text-[#f1f5f3]">{formatNumber(w.total_units || 0)}</span>,
    },
    {
      key: 'val',
      header: 'Stock Value (NPR)',
      align: 'right',
      sortable: true,
      sortValue: (w) => w.total_value_npr || 0,
      render: (w) => <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{formatCurrency(w.total_value_npr || 0)}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (w) =>
        hasPermission('ITEM_MANAGE', 'USER_ADMIN') ? (
          <button
            type="button"
            onClick={() => openEditWarehouse(w)}
            className="inline-flex items-center gap-1 rounded border border-[#d8e2dc] px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]"
          >
            <Pencil className="h-3.5 w-3.5" /> Edit
          </button>
        ) : null,
    },
  ];

  const validImportCount = importRows.filter((r) => r.valid).length;
  const invalidImportCount = importRows.length - validImportCount;

  return (
    <div>
      <PageHeader
        title="Item Master & UOM"
        description="Maintain items, UOM conversions, bulk Excel imports, and warehouse locations. Item rates and costs are tracked in Inventory Ledger."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {section === 'items' && hasPermission('ITEM_MANAGE') && (
              <>
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#d8e2dc] bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:bg-[#0f221b] dark:text-[#f1f5f3] dark:hover:bg-[#19382d]"
                >
                  <Download className="h-3.5 w-3.5 text-slate-600 dark:text-[#e2ebe6]" />
                  Template
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportRows([]);
                    setHeaderError('');
                    setImportFileName('');
                    setImportModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import Excel
                </button>
                <button
                  type="button"
                  onClick={openNewItem}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <Plus className="h-4 w-4" />
                  Add Item
                </button>
              </>
            )}

            {section === 'warehouses' && hasPermission('ITEM_MANAGE', 'USER_ADMIN') && (
              <button
                type="button"
                onClick={openNewWarehouse}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Plus className="h-4 w-4" />
                Add Warehouse
              </button>
            )}
          </div>
        }
      />

      {/* Two-section switcher */}
      <div className="mb-5 inline-flex items-center gap-1 rounded-xl border border-[#d8e2dc] bg-slate-100 p-1 dark:border-[#1f4236] dark:bg-[#19382d]">
        <button
          type="button"
          onClick={() => setSection('items')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            section === 'items'
              ? 'bg-white text-slate-900 shadow-sm dark:bg-[#0f221b] dark:text-white'
              : 'text-slate-600 hover:text-slate-900 dark:text-[#e2ebe6] dark:hover:text-[#ebf5f0]'
          }`}
        >
          <Package className="h-3.5 w-3.5" />
          Item Setup List
          <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-[#19382d] dark:text-[#e2ebe6]">
            {rows.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setSection('warehouses')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            section === 'warehouses'
              ? 'bg-white text-slate-900 shadow-sm dark:bg-[#0f221b] dark:text-white'
              : 'text-slate-600 hover:text-slate-900 dark:text-[#e2ebe6] dark:hover:text-[#ebf5f0]'
          }`}
        >
          <WarehouseIcon className="h-3.5 w-3.5" />
          Warehouse Setup List
          <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-[#19382d] dark:text-[#e2ebe6]">
            {warehouses.length}
          </span>
        </button>
      </div>

      {section === 'items' ? (
        <DataTable
          data={rows}
          columns={itemColumns}
          rowKey={(i) => i.id}
          loading={loading}
          searchPlaceholder="Search item code, HSN, name, category..."
          dateFilter={{ getDate: (i) => i.created_at, label: 'Created' }}
          exportConfig={{
            fileName: 'item_setup_list',
            title: 'Item Setup List',
            sheetName: 'Items',
            mapRow: (i) => {
              const cur = i.current_stock || 0;
              const low = i.reorder_level > 0 && cur <= i.reorder_level;
              return {
                'Item code': i.item_code,
                'HSN code': i.hsn_code || '',
                'Item name': i.item_name,
                Category: i.category_type,
                'Stock/Reorder level': `${formatNumber(cur)} ${i.unit_symbol} / ${formatNumber(i.reorder_level)}`,
                'Stock state': low ? 'Low Stock' : 'Normal',
              };
            },
          }}
        />
      ) : (
        <DataTable
          data={warehouses}
          columns={warehouseColumns}
          rowKey={(w) => w.id}
          loading={loading}
          searchPlaceholder="Search warehouse code, name, location..."
          dateFilter={{ getDate: (w) => w.created_at, label: 'Created' }}
          exportConfig={{
            fileName: 'warehouse_setup_list',
            title: 'Warehouse Setup List',
            sheetName: 'Warehouses',
            mapRow: (w) => ({
              'Warehouse Code': w.code,
              'Warehouse Name': w.name,
              Location: w.location,
              Manager: w.manager_name || '',
              'Items Stored': w.item_count || 0,
              'Total Units': w.total_units || 0,
              'Stock Value (NPR)': w.total_value_npr || 0,
            }),
          }}
        />
      )}

      {/* Item Modal */}
      <Modal
        open={itemModal}
        onClose={() => setItemModal(false)}
        title={form.id ? 'Update Item Master' : 'Register New Item'}
      >
        <form onSubmit={handleSaveItem} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Item Code (Auto)</label>
            <input
              type="text"
              value={form.itemCode}
              onChange={(e) => setForm({ ...form, itemCode: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] bg-slate-50 px-3 py-2 font-mono text-sm font-semibold dark:border-[#1f4236] dark:bg-[#142d24]"
              placeholder="ITM-0001"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Item Name</label>
            <input
              type="text"
              required
              value={form.itemName}
              onChange={(e) => setForm({ ...form, itemName: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Category</label>
            <select
              required
              value={form.categoryId}
              onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            >
              {master?.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.category_type}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Base Unit</label>
            <select
              required
              value={form.unitId}
              onChange={(e) => setForm({ ...form, unitId: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            >
              {master?.units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.symbol})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">HSN Code</label>
            <input
              type="text"
              value={form.hsnCode}
              onChange={(e) => setForm({ ...form, hsnCode: e.target.value })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Stock / Reorder Level</label>
            <input
              type="number"
              min="0"
              step="any"
              required
              value={form.reorderLevel}
              onChange={(e) => setForm({ ...form, reorderLevel: Number(e.target.value) })}
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]"
            />
          </div>

          <div className="sm:col-span-2 rounded-lg border border-[#d8e2dc] bg-slate-50/70 p-3 dark:border-[#1f4236]">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">
              <input
                type="checkbox"
                checked={form.enableConversion}
                onChange={(e) => setForm({ ...form, enableConversion: e.target.checked })}
              />
              Define UOM Conversion Rule (e.g., 1 CTN = 48 PKT)
            </label>
            {form.enableConversion && (
              <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                <select
                  value={form.fromUnitId}
                  onChange={(e) => setForm({ ...form, fromUnitId: e.target.value })}
                  className="rounded border border-[#d8e2dc] bg-white px-2 py-1.5 dark:border-[#1f4236] dark:bg-[#0f221b]"
                >
                  {master?.units.map((u) => (
                    <option key={u.id} value={u.id}>
                      From: {u.symbol}
                    </option>
                  ))}
                </select>
                <select
                  value={form.toUnitId}
                  onChange={(e) => setForm({ ...form, toUnitId: e.target.value })}
                  className="rounded border border-[#d8e2dc] bg-white px-2 py-1.5 dark:border-[#1f4236] dark:bg-[#0f221b]"
                >
                  {master?.units.map((u) => (
                    <option key={u.id} value={u.id}>
                      To: {u.symbol}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  value={form.factor}
                  onChange={(e) => setForm({ ...form, factor: Number(e.target.value) })}
                  placeholder="Qty (e.g. 48)"
                  className="rounded border border-[#d8e2dc] bg-white px-2 py-1.5 tabular-nums dark:border-[#1f4236] dark:bg-[#0f221b]"
                />
              </div>
            )}
          </div>

          <div className="sm:col-span-2 text-xs text-slate-500 dark:text-[#e2ebe6]">
            Note: Item cost/rate is calculated dynamically inside the Inventory Ledger (Opening rate, GRN landed cost, FIFO issue, Production overhead receipt, Dispatch billing rate, and Adjustment rate).
          </div>

          <div className="sm:col-span-2 flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setItemModal(false)}
              className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingItem}
              className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] disabled:opacity-60 dark:bg-emerald-700 dark:hover:bg-emerald-600"
            >
              {savingItem ? 'Saving...' : 'Save Item'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Bulk Excel Import Modal */}
      <Modal
        open={importModal}
        onClose={() => setImportModal(false)}
        title="Bulk Import Items from Excel"
        maxWidthClass="max-w-4xl"
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-[#d8e2dc] bg-slate-50 p-3 text-xs text-slate-700 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-[#f1f5f3]">
            <p className="font-semibold text-slate-900 dark:text-white">Required column sequence (Row 1 headers):</p>
            <p className="mt-1 font-mono text-[11px] text-slate-600 dark:text-[#e2ebe6]">
              {REQUIRED_HEADERS.join('  |  ')}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[#2b5747] dark:bg-[#0f221b] dark:text-[#f1f5f3] dark:hover:bg-[#1f4437]"
              >
                <Download className="h-3.5 w-3.5" /> Download Sample Excel
              </button>
              <span className="text-[11px] text-slate-500 dark:text-[#e2ebe6]">
                Categories: Raw Materials, Packing Materials, Semi-finished Goods, Finished Goods, Store and Spares, Wastage
              </span>
            </div>
          </div>

          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileChange}
              className="block w-full rounded-lg border border-dashed border-slate-300 bg-white p-4 text-sm text-slate-600 file:mr-4 file:rounded-md file:border-0 file:bg-[#0d2b22] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white hover:file:bg-[#143c30] dark:border-[#2b5747] dark:bg-[#0f221b] dark:text-[#e2ebe6] dark:file:bg-emerald-700 dark:hover:file:bg-emerald-600"
            />
            {importFileName && (
              <p className="mt-1 text-xs text-slate-500 dark:text-[#e2ebe6]">Selected file: {importFileName}</p>
            )}
          </div>

          {headerError && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800 dark:border-red-800/70 dark:bg-red-950/40 dark:text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
              <span>{headerError}</span>
            </div>
          )}

          {importRows.length > 0 && (
            <>
              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-4">
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-green-300">
                    <CheckCircle2 className="h-3.5 w-3.5" /> {validImportCount} Valid
                  </span>
                  {invalidImportCount > 0 && (
                    <span className="inline-flex items-center gap-1 font-semibold text-red-700 dark:text-red-300">
                      <AlertCircle className="h-3.5 w-3.5" /> {invalidImportCount} Invalid (will skip)
                    </span>
                  )}
                </div>
                <span className="text-slate-500 dark:text-[#e2ebe6]">Existing Item Codes will be updated cleanly</span>
              </div>

              <div className="max-h-72 overflow-auto rounded-lg border border-[#d8e2dc] dark:border-[#1f4236]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-100 text-[11px] font-semibold text-slate-600 dark:bg-[#19382d] dark:text-[#e2ebe6]">
                    <tr>
                      <th className="px-2.5 py-2">Row</th>
                      <th className="px-2.5 py-2">Item Code</th>
                      <th className="px-2.5 py-2">HSN</th>
                      <th className="px-2.5 py-2">Item Name</th>
                      <th className="px-2.5 py-2">Category</th>
                      <th className="px-2.5 py-2">Base UOM</th>
                      <th className="px-2.5 py-2">Conv UOM</th>
                      <th className="px-2.5 py-2 text-right">Conv Qty</th>
                      <th className="px-2.5 py-2 text-right">Reorder</th>
                      <th className="px-2.5 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef3f0] dark:divide-[#1a382d]">
                    {importRows.map((r) => (
                      <tr key={r.rowNum} className={r.valid ? '' : 'bg-red-50/70'}>
                        <td className="px-2.5 py-1.5 font-mono text-slate-500 dark:text-[#e2ebe6]">{r.rowNum}</td>
                        <td className="px-2.5 py-1.5 font-mono font-semibold text-slate-900 dark:text-white">{r.itemCode}</td>
                        <td className="px-2.5 py-1.5 font-mono text-slate-600 dark:text-[#e2ebe6]">{r.hsnCode || '—'}</td>
                        <td className="px-2.5 py-1.5 text-slate-900 dark:text-white">{r.itemName}</td>
                        <td className="px-2.5 py-1.5 text-slate-700 dark:text-[#f1f5f3]">{r.category}</td>
                        <td className="px-2.5 py-1.5 font-mono">{r.baseUnit}</td>
                        <td className="px-2.5 py-1.5 font-mono">{r.conversionUnit || '—'}</td>
                        <td className="px-2.5 py-1.5 text-right font-mono">{r.conversionQty || '—'}</td>
                        <td className="px-2.5 py-1.5 text-right font-mono">{r.reorderLevel}</td>
                        <td className="px-2.5 py-1.5">
                          {r.valid ? (
                            <span className="font-medium text-emerald-700 dark:text-green-300">Valid</span>
                          ) : (
                            <span className="font-medium text-red-700 dark:text-red-300">{r.error}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setImportModal(false)}
              className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={validImportCount === 0 || importing}
              onClick={handleConfirmImport}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {importing ? 'Importing...' : `Import ${validImportCount} Valid Item(s)`}
            </button>
          </div>
        </div>
      </Modal>

      {/* Warehouse Modal */}
      <Modal
        open={whModal}
        onClose={() => setWhModal(false)}
        title={whForm.id ? 'Update Warehouse Location' : 'Add Warehouse Location'}
      >
        <form onSubmit={handleSaveWarehouse} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Warehouse Code (Auto)</label>
              <input
                type="text"
                value={whForm.code}
                onChange={(e) => setWhForm({ ...whForm, code: e.target.value })}
                className="w-full rounded-lg border border-[#d8e2dc] bg-slate-50 px-3 py-2 font-mono text-sm font-semibold dark:border-[#1f4236] dark:bg-[#142d24]"
                placeholder="WH-0001"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Warehouse Name</label>
              <input
                type="text"
                required
                value={whForm.name}
                onChange={(e) => setWhForm({ ...whForm, name: e.target.value })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Location</label>
              <input
                type="text"
                required
                value={whForm.location}
                onChange={(e) => setWhForm({ ...whForm, location: e.target.value })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Store Manager</label>
              <input
                type="text"
                value={whForm.managerName}
                onChange={(e) => setWhForm({ ...whForm, managerName: e.target.value })}
                className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setWhModal(false)}
              className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingWh}
              className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] disabled:opacity-60 dark:bg-emerald-700 dark:hover:bg-emerald-600"
            >
              {savingWh ? 'Saving...' : whForm.id ? 'Update Warehouse' : 'Create Warehouse'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
