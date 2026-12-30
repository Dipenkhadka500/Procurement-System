import React, { useState } from 'react';
import { Download, FileSpreadsheet, Loader2 } from 'lucide-react';
import { apiClient } from '../../services/api';
import { useNotification } from '../../contexts/NotificationContext';
import { Modal } from '../../components/ui/Modal';
import { LIFECYCLE_STAGES, TENDER_ITEM_CATEGORIES } from './tenderTypes';

interface Props {
  open: boolean;
  onClose: () => void;
  provinces: string[];
  activeFiscalYear: string;
  onExported: () => void;
}

export const ExcelExportModal: React.FC<Props> = ({
  open,
  onClose,
  provinces,
  activeFiscalYear,
  onExported,
}) => {
  const { notifyError, notifySuccess } = useNotification();
  const [format, setFormat] = useState<'bhi6' | 'simple16'>('bhi6');
  const [fiscalYear, setFiscalYear] = useState('');
  const [tenderStatus, setTenderStatus] = useState('');
  const [publicEntity, setPublicEntity] = useState('');
  const [province, setProvince] = useState('');
  const [product, setProduct] = useState('');
  const [procurementType, setProcurementType] = useState('');
  const [submittedYn, setSubmittedYn] = useState<'' | 'Y' | 'N'>('');
  const [bidYn, setBidYn] = useState<'' | 'Y' | 'N'>('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [exporting, setExporting] = useState(false);

  const handleExport = async (e: React.FormEvent) => {
    e.preventDefault();
    setExporting(true);
    try {
      const payload: Record<string, string | undefined> = {
        format,
        fiscalYear: fiscalYear.trim() || undefined,
        tenderStatus: tenderStatus || undefined,
        publicEntity: publicEntity.trim() || undefined,
        province: province || undefined,
        product: product || undefined,
        procurementType: procurementType.trim() || undefined,
        submittedYn: submittedYn || undefined,
        bidYn: bidYn || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      };
      const res = await apiClient.post('/tenders/excel/export', payload, {
        responseType: 'blob',
      });
      const fileName =
        res.headers['x-export-file-name'] ||
        (format === 'bhi6'
          ? `BHI_Tender_Tracking_${(fiscalYear || activeFiscalYear).replace(/[^a-zA-Z0-9-]/g, '_')}.xlsx`
          : `Yantra_Tenders_16Col.xlsx`);
      const count = res.headers['x-export-record-count'] || '0';
      const blob = new Blob([res.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = String(fileName);
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      notifySuccess('Excel Exported', `Downloaded ${count} record(s) into ${fileName}.`);
      onExported();
      onClose();
    } catch (err) {
      notifyError('Export Failed', err instanceof Error ? err.message : 'Unable to generate Excel workbook.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Export Tender Data to Excel" maxWidthClass="max-w-3xl">
      <form onSubmit={handleExport} className="space-y-4 text-xs">
        {/* Format Selection */}
        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setFormat('bhi6')}
            className={`rounded-xl border p-3.5 text-left transition ${
              format === 'bhi6'
                ? 'border-emerald-600 bg-emerald-50 dark:border-green-400 dark:bg-[#143528]'
                : 'border-[#d8e2dc] bg-white dark:border-[#1f4236] dark:bg-[#0f221b]'
            }`}
          >
            <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
              <FileSpreadsheet className="h-4 w-4 text-emerald-700 dark:text-green-300" />
              BHI 6-Sheet Workbook (.xlsx)
            </div>
            <p className="mt-1 text-[11px] text-slate-600 dark:text-[#c7d6ce]">
              Preserves all 6 worksheets: Open Tender Status, Sanitary Pads Summary, Tracking Working, Bid Rates, Sheet1 (2), and Sheet1 with live formulas.
            </p>
          </button>

          <button
            type="button"
            onClick={() => setFormat('simple16')}
            className={`rounded-xl border p-3.5 text-left transition ${
              format === 'simple16'
                ? 'border-emerald-600 bg-emerald-50 dark:border-green-400 dark:bg-[#143528]'
                : 'border-[#d8e2dc] bg-white dark:border-[#1f4236] dark:bg-[#0f221b]'
            }`}
          >
            <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
              <FileSpreadsheet className="h-4 w-4 text-emerald-700 dark:text-green-300" />
              Standard 16-Column Sheet (.xlsx)
            </div>
            <p className="mt-1 text-[11px] text-slate-600 dark:text-[#c7d6ce]">
              Matches the compact 16-column sample format (SN, IFB No., Project Title, Entity, Address, Category, Quantity, Units, Dates, Budget, Sample, URL).
            </p>
          </button>
        </div>

        {/* Filters */}
        <div className="grid gap-3 rounded-xl border border-[#d8e2dc] bg-[#f8fbf9] p-3.5 sm:grid-cols-3 dark:border-[#1f4236] dark:bg-[#0c1d17]">
          <div>
            <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Financial Year</label>
            <input
              type="text"
              value={fiscalYear}
              onChange={(e) => setFiscalYear(e.target.value)}
              placeholder={`All (default: ${activeFiscalYear})`}
              className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Tender Status</label>
            <select
              value={tenderStatus}
              onChange={(e) => setTenderStatus(e.target.value)}
              className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 dark:border-[#1f4236]"
            >
              <option value="">All Statuses</option>
              {LIFECYCLE_STAGES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Product / Category</label>
            <select
              value={product}
              onChange={(e) => setProduct(e.target.value)}
              className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 dark:border-[#1f4236]"
            >
              <option value="">All Products</option>
              {TENDER_ITEM_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Public Entity</label>
            <input
              type="text"
              value={publicEntity}
              onChange={(e) => setPublicEntity(e.target.value)}
              placeholder="Filter entity name..."
              className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 dark:border-[#1f4236]"
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Province</label>
            <select
              value={province}
              onChange={(e) => setProvince(e.target.value)}
              className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 dark:border-[#1f4236]"
            >
              <option value="">All Provinces</option>
              {provinces.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Procurement Type</label>
            <select
              value={procurementType}
              onChange={(e) => setProcurementType(e.target.value)}
              className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 dark:border-[#1f4236]"
            >
              <option value="">All Types</option>
              <option value="NCB">NCB</option>
              <option value="ICB">ICB</option>
              <option value="SQ">SQ</option>
              <option value="BOQ">BOQ</option>
              <option value="SOR">SOR</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Submitted (Y/N)</label>
            <select
              value={submittedYn}
              onChange={(e) => setSubmittedYn(e.target.value as '' | 'Y' | 'N')}
              className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 dark:border-[#1f4236]"
            >
              <option value="">All</option>
              <option value="Y">Yes (Y)</option>
              <option value="N">No (N)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Bid (Y/N)</label>
            <select
              value={bidYn}
              onChange={(e) => setBidYn(e.target.value as '' | 'Y' | 'N')}
              className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 dark:border-[#1f4236]"
            >
              <option value="">All</option>
              <option value="Y">Yes (Y)</option>
              <option value="N">No (N)</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <div>
              <label className="mb-1 block font-semibold text-slate-700 dark:text-white">From</label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="w-full rounded-lg border border-[#d8e2dc] px-2 py-1.5 dark:border-[#1f4236]"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-700 dark:text-white">To</label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="w-full rounded-lg border border-[#d8e2dc] px-2 py-1.5 dark:border-[#1f4236]"
              />
            </div>
          </div>
        </div>

        <p className="text-[11px] text-slate-500 dark:text-[#b4c7bd]">
          Note: A downloaded Excel file is a point-in-time snapshot from Yantra ERP. Edit externally as needed, then use <strong>Import Excel</strong> to validate and sync changes back into the database.
        </p>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#d8e2dc] px-4 py-2 font-medium text-slate-700 dark:border-[#1f4236] dark:text-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={exporting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            {exporting ? 'Generating Workbook...' : 'Export Excel (.xlsx)'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
