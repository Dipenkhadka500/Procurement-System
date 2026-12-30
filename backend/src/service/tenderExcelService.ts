import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import {
  detectTenderItemCategory,
  getDb,
  normalizeTenderType,
  withTransaction,
} from '../../../database/db.ts';
import { BadRequestError, NotFoundError } from '../exception/AppError.ts';
import type { AuthUser } from '../security/auth.ts';
import { env } from '../config/env.ts';

// ==================== CONSTANTS & WORKBOOK DEFINITIONS ====================

export const BHI_SHEETS = {
  OPEN_STATUS: 'Open Tender Status',
  SUMMARY: 'Sanitary Pads Summary',
  TRACKING: 'Tracking Working',
  BID_RATES: 'Bid Rates',
  BIDDER_STATUS: 'Sheet1 (2)',
  TENDER_SUMMARY: 'Sheet1',
} as const;

export const SIMPLE_16COL_SHEET_NAME = 'Tenders';

/** Exact 16-column format matching the attached sample spreadsheet image */
export const SIMPLE_16COL_COLUMNS = [
  'SN',
  'IFB / RFP / EOI / PQ No.',
  'Project Title',
  'Public Entity Name',
  'Address',
  'Procurement Category',
  'Quantity',
  'Units',
  'Procurement Type',
  'Notice Published Date',
  'Deadline',
  'Estimated Budget',
  'Bid Security',
  'Sample Status',
  'Delivery Location',
  'Official Source URL',
] as const;

export const OPEN_STATUS_COLUMNS = [
  'No of Days Left',
  'Last Date of Bid Submission',
  'Procurement Type',
  'Public Entity Name',
  'Province',
  'Product',
  'Delivery Location',
  'Units',
  'Bid (Y/N)',
  'Qty',
] as const;

export const SUMMARY_29COL_COLUMNS = [
  'SN',
  'IFB / RFP / EOI / PQ No.',
  'Project Title',
  'Public Entity Name',
  'Province',
  'Product',
  'Quantitiy',
  'Units',
  'Product Name',
  'Procurement Type',
  'Notice Published Date',
  'Last Date of Bid Submission',
  'Submission Time',
  'No of Days Left',
  'Budget',
  'Submitted (Y/N)',
  'Submission date',
  'Bid (Y/N)',
  'Muchulka',
  'Supplier / Direct',
  'Supplier Rate',
  'Remarks',
  'NS Status',
  'Sample Status',
  'Delivery Location',
  'Conditions',
  'BG Status',
  'BV status',
  'Dispatch',
] as const;

export const TRACKING_31COL_COLUMNS = [
  'SN',
  'Tender Name',
  'Expiry Date',
  'Item Name',
  'Bidder',
  'Unit',
  'Qty',
  'Rate',
  'Inc Vat',
  'item2',
  'Qty2',
  'Rate2',
  'item3',
  'Qty3',
  'Rate3',
  'item4',
  'Qty4',
  'Rate4',
  'Verify',
  'Amount',
  'Vat',
  'Total',
  'Supplier Rate',
  'Billing Amt',
  'Rank',
  'Group',
  'Result',
  'Tender Type',
  'LOI - LOA',
  'PG',
  'Status',
] as const;

export const BID_RATES_COLUMNS = [
  'Tender Name',
  'Bidder',
  'Status',
  'Average of Rate',
] as const;

export const BIDDER_STATUS_COLUMNS = [
  'Bidder',
  'Status',
  'Sum of Rate',
] as const;

export const TENDER_SUMMARY_COLUMNS = [
  'Status',
  'Tender Name',
  'Average of Rate',
  'Sum of Total',
] as const;

export const IN_MODULE_REPORTS = [
  { key: 'complete-register', title: 'Complete Tender Register' },
  { key: 'monthly-publication', title: 'Monthly Tender Publication Report' },
  { key: 'procurement-entity', title: 'Procurement Entity Report' },
  { key: 'category-wise', title: 'Category-wise Report' },
  { key: 'province-district', title: 'Province / District Report' },
  { key: 'deadline-report', title: 'Deadline Report' },
  { key: 'amendment-report', title: 'Amendment Report' },
  { key: 'estimated-budget', title: 'Estimated Budget Report' },
  { key: 'data-import-report', title: 'Data Import Report' },
] as const;

const FORMULA_ERRORS = new Set(['#REF!', '#N/A', '#VALUE!', '#DIV/0!', '#NAME?', '#NUM!', '#NULL!']);

const VALID_PROCUREMENT_TYPES = new Set([
  'NCB',
  'ICB',
  'SQ',
  'DC',
  'RFP',
  'EOI',
  'PQ',
  'BOQ',
  'SOR',
  'SEALED QUOTATION',
  'SHOPPING',
  'DIRECT PROCUREMENT',
  'FRAMEWORK',
  'NATIONAL COMPETITIVE BIDDING',
  'INTERNATIONAL COMPETITIVE BIDDING',
]);

// ==================== SAFETY & NORMALIZATION HELPERS ====================

function getTemplateDir(): string {
  const base = path.isAbsolute(env.uploadDir)
    ? env.uploadDir
    : path.resolve(process.cwd(), env.uploadDir);
  const dir = path.join(base, 'excel-templates');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

/** Neutralizes spreadsheet formula injection for untrusted strings */
function safeTextCell(val: unknown): string {
  const s = String(val ?? '').trim();
  if (!s) return '';
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function sanitizeExternalUrl(raw?: unknown): string | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function normHeader(h: unknown): string {
  return String(h ?? '')
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function normName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasFormulaError(val: unknown): boolean {
  const s = String(val ?? '').trim().toUpperCase();
  return FORMULA_ERRORS.has(s);
}

function toIsoDateOnly(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseExcelDate(raw: unknown): { iso: string | null; valid: boolean; raw: string; error?: string } {
  if (raw === null || raw === undefined) return { iso: null, valid: true, raw: '' };
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return { iso: toIsoDateOnly(raw), valid: true, raw: toIsoDateOnly(raw) };
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (raw < 1 || raw > 100000) return { iso: null, valid: false, raw: String(raw), error: 'Date serial out of range' };
    const epoch = Date.UTC(1899, 11, 30);
    const dt = new Date(epoch + Math.round(raw) * 86400000);
    return { iso: toIsoDateOnly(dt), valid: true, raw: String(raw) };
  }
  const s = String(raw).trim();
  if (!s) return { iso: null, valid: true, raw: '' };
  if (hasFormulaError(s)) return { iso: null, valid: false, raw: s, error: `Formula error "${s}"` };

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return { iso: toIsoDateOnly(dt), valid: true, raw: s };
    }
    return { iso: null, valid: false, raw: s, error: `Invalid calendar date "${s}"` };
  }

  // M/D/YYYY or D/M/YYYY (image sample uses M/D/YYYY e.g. 2/20/2026)
  const slashMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (slashMatch) {
    let p1 = Number(slashMatch[1]);
    let p2 = Number(slashMatch[2]);
    const y = Number(slashMatch[3]);
    if (p1 > 12 && p2 <= 12) {
      const tmp = p1;
      p1 = p2;
      p2 = tmp;
    }
    const dt = new Date(Date.UTC(y, p1 - 1, p2));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === p1 - 1 && dt.getUTCDate() === p2) {
      return { iso: toIsoDateOnly(dt), valid: true, raw: s };
    }
    return { iso: null, valid: false, raw: s, error: `Invalid date "${s}"` };
  }

  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime()) && parsed.getUTCFullYear() >= 1990 && parsed.getUTCFullYear() <= 2200) {
    return { iso: toIsoDateOnly(parsed), valid: true, raw: s };
  }

  return { iso: null, valid: false, raw: s, error: `Unrecognized date format "${s}"` };
}

function parseOptionalNumber(raw: unknown): { value: number | null; valid: boolean; raw: string; error?: string } {
  if (raw === null || raw === undefined) return { value: null, valid: true, raw: '' };
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { value: null, valid: false, raw: String(raw), error: 'Invalid numeric value' };
    if (raw < 0) return { value: null, valid: false, raw: String(raw), error: 'Value cannot be negative' };
    return { value: raw, valid: true, raw: String(raw) };
  }
  const s = String(raw).trim();
  if (!s) return { value: null, valid: true, raw: '' };
  if (hasFormulaError(s)) return { value: null, valid: false, raw: s, error: `Formula error "${s}"` };
  const cleaned = s.replace(/,/g, '').replace(/^(NPR|Rs\.?|रु\.?)\s*/i, '').trim();
  if (!cleaned) return { value: null, valid: true, raw: s };
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return { value: null, valid: false, raw: s, error: `Not a valid number: "${s}"` };
  if (n < 0) return { value: null, valid: false, raw: s, error: `Negative value not allowed: "${s}"` };
  return { value: n, valid: true, raw: s };
}

function normalizeYN(raw: unknown): { value: '' | 'Y' | 'N'; valid: boolean; raw: string } {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return { value: '', valid: true, raw: '' };
  if (['Y', 'YES', 'TRUE', '1'].includes(s)) return { value: 'Y', valid: true, raw: s };
  if (['N', 'NO', 'FALSE', '0'].includes(s)) return { value: 'N', valid: true, raw: s };
  return { value: '', valid: false, raw: s };
}

function splitLocation(address: string): { district: string | null; province: string | null } {
  const parts = address
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return { district: null, province: null };
  if (parts.length === 1) return { district: parts[0], province: null };
  return { district: parts[0], province: parts.slice(1).join(', ') };
}

function computeDaysLeft(deadlineIso?: string | null): number | null {
  if (!deadlineIso) return null;
  const dl = new Date(`${deadlineIso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(dl.getTime())) return null;
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((dl.getTime() - todayUtc) / 86400000);
}

function parseExcelDateObj(iso?: string | null): Date | null {
  if (!iso) return null;
  const m = iso.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

function generateNextTenderCode(db: ReturnType<typeof getDb>): string {
  const rows = db
    .prepare("SELECT tender_number FROM tenders WHERE tender_number LIKE 'TND-83/84-%'")
    .all() as Array<{ tender_number: string }>;
  let maxSeq = 0;
  for (const r of rows) {
    const m = r.tender_number.match(/^TND-83\/84-(\d+)$/);
    if (m) {
      const n = Number(m[1]);
      if (n > maxSeq) maxSeq = n;
    }
  }
  return `TND-83/84-${String(maxSeq + 1).padStart(4, '0')}`;
}

function recordSyncLog(entry: {
  direction: 'EXCEL_TO_ERP' | 'ERP_TO_EXCEL' | 'ROLLBACK' | 'TEMPLATE';
  actionLabel: string;
  status: 'SUCCESS' | 'PARTIAL' | 'FAILED';
  recordsAffected: number;
  jobId?: string | null;
  details?: string | null;
  user: AuthUser;
}): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO excel_sync_logs
     (id, direction, action_label, status, records_affected, job_id, details, performed_by, performed_by_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    entry.direction,
    entry.actionLabel,
    entry.status,
    entry.recordsAffected,
    entry.jobId || null,
    entry.details || null,
    entry.user.id,
    entry.user.fullName || entry.user.username
  );
}

// ==================== SETTINGS, MAPPINGS & SUMMARY ====================

export function getExcelSettings() {
  const db = getDb();
  const row = db.prepare('SELECT * FROM tender_excel_settings WHERE id = 1').get() as
    | {
        company_heading: string;
        active_fiscal_year: string;
        default_vat_rate: number;
        default_evaluation_method: 'lowest_price' | 'average_rate';
        updated_by: string | null;
        updated_at: string;
      }
    | undefined;
  return (
    row || {
      company_heading: 'Birat Healthcare Industries Pvt. Ltd.',
      active_fiscal_year: 'FY 2083-84',
      default_vat_rate: 13,
      default_evaluation_method: 'lowest_price' as const,
      updated_by: null,
      updated_at: new Date().toISOString(),
    }
  );
}

export function updateExcelSettings(
  payload: {
    companyHeading?: string;
    activeFiscalYear?: string;
    defaultVatRate?: number;
    defaultEvaluationMethod?: 'lowest_price' | 'average_rate';
  },
  user: AuthUser
) {
  const db = getDb();
  const cur = getExcelSettings();
  const nextHeading = payload.companyHeading?.trim() || cur.company_heading;
  const nextFy = payload.activeFiscalYear?.trim() || cur.active_fiscal_year;
  const nextVat =
    payload.defaultVatRate !== undefined && Number.isFinite(payload.defaultVatRate)
      ? Math.max(0, Math.min(50, payload.defaultVatRate))
      : cur.default_vat_rate;
  const nextMethod =
    payload.defaultEvaluationMethod === 'average_rate' || payload.defaultEvaluationMethod === 'lowest_price'
      ? payload.defaultEvaluationMethod
      : cur.default_evaluation_method;

  db.prepare(
    `UPDATE tender_excel_settings
     SET company_heading = ?, active_fiscal_year = ?, default_vat_rate = ?, default_evaluation_method = ?,
         updated_by = ?, updated_at = datetime('now')
     WHERE id = 1`
  ).run(nextHeading, nextFy, nextVat, nextMethod, user.fullName || user.username);

  return getExcelSettings();
}

export function getExcelSummary() {
  const db = getDb();
  const settings = getExcelSettings();
  const lastImport = db
    .prepare(
      `SELECT job_code, file_name, detected_format, total_rows, new_count, updated_count,
              unchanged_count, duplicate_count, invalid_count, manual_review_count, committed_at
       FROM excel_import_jobs
       WHERE status = 'COMMITTED'
       ORDER BY committed_at DESC LIMIT 1`
    )
    .get() as Record<string, unknown> | undefined;

  const lastExport = db
    .prepare(
      `SELECT export_format, fiscal_year, file_name, records_exported, quotes_exported, created_at
       FROM excel_export_jobs
       WHERE status = 'SUCCESS'
       ORDER BY created_at DESC LIMIT 1`
    )
    .get() as Record<string, unknown> | undefined;

  const importAgg = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'COMMITTED' THEN new_count + quote_new_count ELSE 0 END), 0) AS total_imported,
         COALESCE(SUM(CASE WHEN status = 'COMMITTED' THEN updated_count + quote_updated_count ELSE 0 END), 0) AS total_updated,
         COALESCE(SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END), 0) AS failed_imports,
         COALESCE(SUM(CASE WHEN status = 'PREVIEWED' THEN 1 ELSE 0 END), 0) AS pending_reviews
       FROM excel_import_jobs`
    )
    .get() as {
      total_imported: number;
      total_updated: number;
      failed_imports: number;
      pending_reviews: number;
    };

  const exportAgg = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN records_exported ELSE 0 END), 0) AS total_exported
       FROM excel_export_jobs`
    )
    .get() as { total_exported: number };

  const counts = db
    .prepare(
      `SELECT
         COUNT(*) AS total_tenders,
         SUM(CASE WHEN verification_status = 'Verified' THEN 1 ELSE 0 END) AS verified_tenders,
         SUM(CASE WHEN verification_status != 'Verified' OR verification_status IS NULL THEN 1 ELSE 0 END) AS unverified_tenders
       FROM tenders`
    )
    .get() as { total_tenders: number; verified_tenders: number; unverified_tenders: number };

  const quoteCount = (db.prepare('SELECT COUNT(*) AS c FROM bidder_quotes').get() as { c: number }).c;
  const activeTemplate = db
    .prepare('SELECT id, version_number, template_name, template_kind, file_name, created_at FROM excel_template_versions WHERE is_active = 1 ORDER BY version_number DESC LIMIT 1')
    .get() as Record<string, unknown> | undefined;

  return {
    settings,
    lastSuccessfulImport: lastImport || null,
    lastSuccessfulExport: lastExport || null,
    totalRecordsImported: Number(importAgg?.total_imported || 0),
    totalRecordsUpdated: Number(importAgg?.total_updated || 0),
    totalRecordsExported: Number(exportAgg?.total_exported || 0),
    failedImportCount: Number(importAgg?.failed_imports || 0),
    pendingReviewCount: Number(importAgg?.pending_reviews || 0),
    totalTenders: Number(counts?.total_tenders || 0),
    verifiedTenders: Number(counts?.verified_tenders || 0),
    unverifiedTenders: Number(counts?.unverified_tenders || 0),
    totalBidderQuotes: quoteCount,
    activeTemplate: activeTemplate || null,
  };
}

export function listColumnMappings() {
  return getDb()
    .prepare('SELECT * FROM excel_column_mappings ORDER BY sheet_name, is_required DESC, excel_column')
    .all();
}

export function updateColumnMapping(
  payload: { id: string; erpField: string; notes?: string },
  user: AuthUser
) {
  const db = getDb();
  const res = db
    .prepare(
      `UPDATE excel_column_mappings
       SET erp_field = ?, notes = COALESCE(?, notes), updated_by = ?, updated_at = datetime('now')
       WHERE id = ?`
    )
    .run(payload.erpField.trim(), payload.notes ?? null, user.fullName || user.username, payload.id);
  if (res.changes === 0) throw new NotFoundError('Column mapping not found');
  return db.prepare('SELECT * FROM excel_column_mappings WHERE id = ?').get(payload.id);
}

// ==================== TEMPLATE VERSION MANAGEMENT ====================

export function listTemplateVersions() {
  return getDb()
    .prepare('SELECT * FROM excel_template_versions ORDER BY version_number DESC, created_at DESC')
    .all()
    .map((r: any) => ({
      ...r,
      sheets: JSON.parse(r.sheets_json || '[]'),
    }));
}

export async function saveTemplateVersion(
  buffer: Buffer,
  originalName: string,
  meta: { templateName?: string; templateKind?: 'BHI_6SHEET' | 'SIMPLE_16COL'; notes?: string },
  user: AuthUser
) {
  const ext = path.extname(originalName).toLowerCase();
  if (!['.xlsx', '.xls'].includes(ext)) {
    throw new BadRequestError('Template must be a valid .xlsx or .xls workbook.');
  }

  let sheetNames: string[] = [];
  try {
    const wb = XLSX.read(buffer, { type: 'buffer' });
    sheetNames = wb.SheetNames;
  } catch {
    throw new BadRequestError('Unable to parse the uploaded Excel template file.');
  }
  if (sheetNames.length === 0) throw new BadRequestError('Uploaded template has no worksheets.');

  const checksum = crypto.createHash('sha256').update(buffer).digest('hex');
  const safeStored = `${Date.now()}-${crypto.randomUUID()}${ext}`;
  const fullPath = path.join(getTemplateDir(), safeStored);
  fs.writeFileSync(fullPath, buffer);

  const db = getDb();
  const maxRow = db
    .prepare('SELECT COALESCE(MAX(version_number), 0) AS v FROM excel_template_versions')
    .get() as { v: number };
  const nextVer = (maxRow?.v || 0) + 1;
  const id = crypto.randomUUID();
  const inferredKind: 'BHI_6SHEET' | 'SIMPLE_16COL' =
    meta.templateKind || (sheetNames.length >= 3 ? 'BHI_6SHEET' : 'SIMPLE_16COL');

  withTransaction((txDb) => {
    txDb.prepare('UPDATE excel_template_versions SET is_active = 0 WHERE template_kind = ?').run(inferredKind);
    txDb.prepare(
      `INSERT INTO excel_template_versions
       (id, version_number, template_name, template_kind, file_name, stored_name, file_size, checksum_sha256, sheets_json, is_active, notes, uploaded_by, uploaded_by_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    ).run(
      id,
      nextVer,
      meta.templateName?.trim() || path.basename(originalName, ext),
      inferredKind,
      originalName,
      safeStored,
      buffer.length,
      checksum,
      JSON.stringify(sheetNames),
      meta.notes?.trim() || null,
      user.id,
      user.fullName || user.username
    );
  });

  recordSyncLog({
    direction: 'TEMPLATE',
    actionLabel: `Uploaded template v${nextVer}: ${originalName}`,
    status: 'SUCCESS',
    recordsAffected: sheetNames.length,
    jobId: id,
    details: `Sheets: ${sheetNames.join(', ')}`,
    user,
  });

  return db.prepare('SELECT * FROM excel_template_versions WHERE id = ?').get(id);
}

export function activateTemplateVersion(id: string, user: AuthUser) {
  const db = getDb();
  const tpl = db.prepare('SELECT * FROM excel_template_versions WHERE id = ?').get(id) as
    | { id: string; template_kind: string; version_number: number; file_name: string }
    | undefined;
  if (!tpl) throw new NotFoundError('Template version not found');
  withTransaction((txDb) => {
    txDb.prepare('UPDATE excel_template_versions SET is_active = 0 WHERE template_kind = ?').run(tpl.template_kind);
    txDb.prepare('UPDATE excel_template_versions SET is_active = 1 WHERE id = ?').run(id);
  });
  recordSyncLog({
    direction: 'TEMPLATE',
    actionLabel: `Activated template v${tpl.version_number}: ${tpl.file_name}`,
    status: 'SUCCESS',
    recordsAffected: 1,
    jobId: id,
    user,
  });
  return { id, activated: true };
}

// ==================== CENTRALIZED CALCULATION & BIDDER QUOTES ====================

export interface QuoteItemInput {
  itemName: string;
  unitName?: string | null;
  qty: number;
  rate: number;
}

export interface BidderQuoteInput {
  bidderName: string;
  expiryDate?: string | null;
  unitName?: string | null;
  qty?: number;
  rate?: number;
  vatIncluded?: boolean;
  vatRate?: number;
  supplierRate?: number | null;
  billingAmt?: number | null;
  groupLabel?: string | null;
  officialResult?: string | null;
  tenderType?: string | null;
  loiLoaStatus?: string | null;
  pgStatus?: string | null;
  quoteStatus?: string | null;
  verifyStatus?: string | null;
  includeInCalc?: boolean;
  notes?: string | null;
  items?: QuoteItemInput[];
}

export function calculateQuoteMetrics(params: {
  items: QuoteItemInput[];
  vatRate: number;
  vatIncluded: boolean;
}) {
  const cleanItems = params.items.filter((i) => i.itemName.trim() || i.qty > 0 || i.rate > 0);
  const vatFactor = 1 + params.vatRate / 100;

  let amountExclVat = 0;
  const computedItems = cleanItems.map((it) => {
    const qty = Math.max(0, Number(it.qty || 0));
    const rawRate = Math.max(0, Number(it.rate || 0));
    const exclRate = params.vatIncluded && vatFactor > 0 ? rawRate / vatFactor : rawRate;
    const lineAmt = qty * exclRate;
    amountExclVat += lineAmt;
    return {
      itemName: it.itemName.trim() || 'Item',
      unitName: it.unitName?.trim() || '',
      qty,
      rate: Number(exclRate.toFixed(4)),
      amountExclVat: Number(lineAmt.toFixed(2)),
    };
  });

  const primary = computedItems[0] || { qty: 0, rate: 0, unitName: '' };
  const vatAmount = Number((amountExclVat * (params.vatRate / 100)).toFixed(2));
  const totalInclVat = Number((amountExclVat + vatAmount).toFixed(2));
  const incVatRate = Number((primary.rate * vatFactor).toFixed(4));
  const isComplete = computedItems.length > 0 && primary.qty > 0 && primary.rate > 0;

  return {
    items: computedItems,
    primaryQty: primary.qty,
    primaryRate: primary.rate,
    primaryUnit: primary.unitName,
    amountExclVat: Number(amountExclVat.toFixed(2)),
    vatAmount,
    totalInclVat,
    incVatRate,
    isComplete,
  };
}

/**
 * Recalculates bidder rankings for a tender using its evaluation method
 * ('lowest_price' | 'average_rate'). NEVER overwrites official_result!
 */
export function recalculateTenderQuotes(tenderId: string, overrideMethod?: 'lowest_price' | 'average_rate') {
  const db = getDb();
  const tender = db
    .prepare('SELECT id, evaluation_method, vat_rate FROM tenders WHERE id = ?')
    .get(tenderId) as { id: string; evaluation_method: string; vat_rate: number } | undefined;
  if (!tender) throw new NotFoundError('Tender not found');

  const method =
    overrideMethod ||
    (tender.evaluation_method === 'average_rate' ? 'average_rate' : 'lowest_price');

  if (overrideMethod) {
    db.prepare("UPDATE tenders SET evaluation_method = ?, updated_at = datetime('now') WHERE id = ?").run(
      overrideMethod,
      tenderId
    );
  }

  const quotes = db
    .prepare('SELECT * FROM bidder_quotes WHERE tender_id = ?')
    .all(tenderId) as Array<any>;

  const eligible = quotes.filter(
    (q) => Number(q.include_in_calc) === 1 && Number(q.is_complete) === 1 && Number(q.total_incl_vat) > 0
  );

  // Reset ranks first
  const resetStmt = db.prepare('UPDATE bidder_quotes SET calculated_rank = NULL WHERE tender_id = ?');
  resetStmt.run(tenderId);

  if (eligible.length > 0) {
    let ranked: Array<{ id: string; score: number }>;
    if (method === 'average_rate') {
      const avgRate = eligible.reduce((s, q) => s + Number(q.rate || 0), 0) / eligible.length;
      ranked = eligible
        .map((q) => ({ id: q.id, score: Math.abs(Number(q.rate || 0) - avgRate) }))
        .sort((a, b) => a.score - b.score);
    } else {
      ranked = eligible
        .map((q) => ({ id: q.id, score: Number(q.total_incl_vat || 0) }))
        .sort((a, b) => a.score - b.score);
    }

    const updRank = db.prepare('UPDATE bidder_quotes SET calculated_rank = ? WHERE id = ?');
    let currentRank = 1;
    ranked.forEach((entry, idx) => {
      if (idx > 0 && Math.abs(entry.score - ranked[idx - 1].score) > 0.01) {
        currentRank = idx + 1;
      }
      updRank.run(currentRank, entry.id);
    });
  }

  return { tenderId, evaluationMethod: method, rankedCount: eligible.length };
}

function getOrCreateBidder(db: ReturnType<typeof getDb>, bidderName: string): { id: string; bidderName: string } {
  const clean = bidderName.trim();
  const normalized = normName(clean);
  const existing = db
    .prepare('SELECT id, bidder_name FROM tender_bidders WHERE normalized_name = ?')
    .get(normalized) as { id: string; bidder_name: string } | undefined;
  if (existing) return { id: existing.id, bidderName: existing.bidder_name };

  const id = crypto.randomUUID();
  const isOwn = /birat\s*healthcare/i.test(clean) ? 1 : 0;
  db.prepare(
    'INSERT INTO tender_bidders (id, bidder_name, normalized_name, is_own_company) VALUES (?, ?, ?, ?)'
  ).run(id, clean, normalized, isOwn);
  return { id, bidderName: clean };
}

export function listBidderQuotes(tenderId?: string) {
  const db = getDb();
  const where = tenderId ? 'WHERE q.tender_id = ?' : '';
  const params = tenderId ? [tenderId] : [];
  const quotes = db
    .prepare(
      `SELECT q.*, t.tender_number, t.ifb_number, t.tender_name, t.evaluation_method
       FROM bidder_quotes q
       JOIN tenders t ON t.id = q.tender_id
       ${where}
       ORDER BY t.tender_number, COALESCE(q.calculated_rank, 9999), q.total_incl_vat ASC`
    )
    .all(...params) as Array<any>;

  const itemStmt = db.prepare(
    'SELECT * FROM bidder_quote_items WHERE quote_id = ? ORDER BY line_order ASC'
  );
  return quotes.map((q) => ({
    ...q,
    items: itemStmt.all(q.id),
  }));
}

export function saveBidderQuote(tenderId: string, input: BidderQuoteInput, user: AuthUser) {
  if (!input.bidderName?.trim()) throw new BadRequestError('Bidder name is required.');
  return withTransaction((db) => {
    const tender = db
      .prepare('SELECT id, tender_type, vat_rate, submission_deadline FROM tenders WHERE id = ?')
      .get(tenderId) as
      | { id: string; tender_type: string; vat_rate: number; submission_deadline: string }
      | undefined;
    if (!tender) throw new NotFoundError('Tender not found');

    const settings = getExcelSettings();
    const vatRate =
      input.vatRate !== undefined && Number.isFinite(input.vatRate)
        ? Math.max(0, Math.min(50, input.vatRate))
        : Number(tender.vat_rate || settings.default_vat_rate || 13);
    const vatIncluded = Boolean(input.vatIncluded);

    const itemsInput: QuoteItemInput[] =
      input.items && input.items.length > 0
        ? input.items
        : [
            {
              itemName: 'Primary Item',
              unitName: input.unitName || 'PCS',
              qty: Number(input.qty || 0),
              rate: Number(input.rate || 0),
            },
          ];

    const calc = calculateQuoteMetrics({ items: itemsInput, vatRate, vatIncluded });
    const bidder = getOrCreateBidder(db, input.bidderName);

    const existing = db
      .prepare('SELECT id FROM bidder_quotes WHERE tender_id = ? AND bidder_id = ?')
      .get(tenderId, bidder.id) as { id: string } | undefined;

    const quoteId = existing?.id || crypto.randomUUID();
    const includeInCalc = input.includeInCalc === undefined ? (calc.isComplete ? 1 : 0) : input.includeInCalc ? 1 : 0;

    if (existing) {
      db.prepare(
        `UPDATE bidder_quotes SET
           bidder_name = ?, expiry_date = ?, unit_name = ?, qty = ?, rate = ?,
           vat_included = ?, vat_rate = ?, amount_excl_vat = ?, vat_amount = ?,
           total_incl_vat = ?, inc_vat_rate = ?, supplier_rate = ?, billing_amt = ?,
           group_label = ?, official_result = ?, tender_type = ?, loi_loa_status = ?,
           pg_status = ?, quote_status = ?, verify_status = ?, is_complete = ?,
           include_in_calc = ?, notes = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        bidder.bidderName,
        input.expiryDate || tender.submission_deadline || null,
        input.unitName || calc.primaryUnit || null,
        calc.primaryQty,
        calc.primaryRate,
        vatIncluded ? 1 : 0,
        vatRate,
        calc.amountExclVat,
        calc.vatAmount,
        calc.totalInclVat,
        calc.incVatRate,
        input.supplierRate ?? null,
        input.billingAmt ?? null,
        input.groupLabel || null,
        input.officialResult || null,
        input.tenderType || tender.tender_type || 'BOQ',
        input.loiLoaStatus || null,
        input.pgStatus || null,
        input.quoteStatus || 'Submitted',
        input.verifyStatus || null,
        calc.isComplete ? 1 : 0,
        includeInCalc,
        input.notes || null,
        quoteId
      );
      db.prepare('DELETE FROM bidder_quote_items WHERE quote_id = ?').run(quoteId);
    } else {
      db.prepare(
        `INSERT INTO bidder_quotes
         (id, tender_id, bidder_id, bidder_name, expiry_date, unit_name, qty, rate,
          vat_included, vat_rate, amount_excl_vat, vat_amount, total_incl_vat, inc_vat_rate,
          supplier_rate, billing_amt, group_label, official_result, tender_type, loi_loa_status,
          pg_status, quote_status, verify_status, is_complete, include_in_calc, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        quoteId,
        tenderId,
        bidder.id,
        bidder.bidderName,
        input.expiryDate || tender.submission_deadline || null,
        input.unitName || calc.primaryUnit || null,
        calc.primaryQty,
        calc.primaryRate,
        vatIncluded ? 1 : 0,
        vatRate,
        calc.amountExclVat,
        calc.vatAmount,
        calc.totalInclVat,
        calc.incVatRate,
        input.supplierRate ?? null,
        input.billingAmt ?? null,
        input.groupLabel || null,
        input.officialResult || null,
        input.tenderType || tender.tender_type || 'BOQ',
        input.loiLoaStatus || null,
        input.pgStatus || null,
        input.quoteStatus || 'Submitted',
        input.verifyStatus || null,
        calc.isComplete ? 1 : 0,
        includeInCalc,
        input.notes || null
      );
    }

    const insItem = db.prepare(
      `INSERT INTO bidder_quote_items (id, quote_id, line_order, item_name, unit_name, qty, rate, amount_excl_vat)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    calc.items.forEach((it, idx) => {
      insItem.run(
        crypto.randomUUID(),
        quoteId,
        idx + 1,
        it.itemName,
        it.unitName || input.unitName || null,
        it.qty,
        it.rate,
        it.amountExclVat
      );
    });

    recalculateTenderQuotes(tenderId);
    db.prepare(
      `INSERT INTO audit_logs (id, user_id, username, action, module, entity_id, details)
       VALUES (?, ?, ?, ?, 'TENDER_EXCEL', ?, ?)`
    ).run(
      crypto.randomUUID(),
      user.id,
      user.username,
      existing ? 'UPDATE_BIDDER_QUOTE' : 'ADD_BIDDER_QUOTE',
      quoteId,
      `${bidder.bidderName} quote saved for tender ${tenderId} (${calc.totalInclVat} incl. VAT)`
    );

    return listBidderQuotes(tenderId).find((q) => q.id === quoteId);
  });
}

export function deleteBidderQuote(tenderId: string, quoteId: string, user: AuthUser) {
  return withTransaction((db) => {
    const existing = db
      .prepare('SELECT id, bidder_name FROM bidder_quotes WHERE id = ? AND tender_id = ?')
      .get(quoteId, tenderId) as { id: string; bidder_name: string } | undefined;
    if (!existing) throw new NotFoundError('Bidder quote not found');
    db.prepare('DELETE FROM bidder_quotes WHERE id = ?').run(quoteId);
    recalculateTenderQuotes(tenderId);
    db.prepare(
      `INSERT INTO audit_logs (id, user_id, username, action, module, entity_id, details)
       VALUES (?, ?, ?, 'DELETE_BIDDER_QUOTE', 'TENDER_EXCEL', ?, ?)`
    ).run(crypto.randomUUID(), user.id, user.username, quoteId, `Removed quote by ${existing.bidder_name}`);
    return { deleted: true };
  });
}

// ==================== IMPORT ALIASES & ANALYZER ====================

const TENDER_ALIASES: Record<string, string[]> = {
  ifbNo: ['ifbrfpeoipqno', 'ifbno', 'ifbnumber', 'tenderid', 'tenderno', 'tenderref', 'refno', 'ifb'],
  projectTitle: ['projecttitle', 'tendername', 'title', 'name', 'projectname'],
  publicEntityName: ['publicentityname', 'entityname', 'procuringentity', 'organizationname', 'organization', 'office'],
  address: ['address', 'districtprovince', 'location'],
  province: ['province', 'state'],
  procurementCategory: ['procurementcategory', 'product', 'itemcategory', 'category', 'productcategory'],
  productName: ['productname', 'specificproduct', 'itemdescription'],
  quantity: ['quantity', 'quantitiy', 'qty'],
  units: ['units', 'unit', 'uom'],
  procurementType: ['procurementtype', 'tendertype', 'method', 'procuretype'],
  noticePublishedDate: ['noticepublisheddate', 'noticedpublisheddate', 'publisheddate', 'publicationdate', 'pubdate'],
  deadline: ['lastdateofbidsubmission', 'deadline', 'submissiondeadline', 'expirydate', 'closingdate'],
  submissionTime: ['submissiontime', 'bidsubmissiontime', 'deadlineTime'.toLowerCase()],
  estimatedBudget: ['estimatedbudget', 'budget', 'estimate', 'estimatedamount'],
  bidSecurity: ['bidsecurity', 'bidsecurityamount', 'securityamount'],
  submittedYn: ['submittedyn', 'submitted'],
  submissionDate: ['submissiondate', 'submitteddate'],
  bidYn: ['bidyn', 'bid', 'participated'],
  muchulka: ['muchulka'],
  supplierDirect: ['supplierdirect', 'supplymode', 'directsupplier'],
  supplierRate: ['supplierrate'],
  remarks: ['remarks', 'notes', 'comment'],
  nsStatus: ['nsstatus', 'ns'],
  sampleStatus: ['samplestatus', 'sample'],
  deliveryLocation: ['deliverylocation', 'delivery', 'deliverysite'],
  conditions: ['conditions', 'specialconditions'],
  bgStatus: ['bgstatus', 'bankguarantee'],
  bvStatus: ['bvstatus', 'bankvoucher'],
  dispatchStatus: ['dispatch', 'dispatchstatus'],
  officialSourceUrl: ['officialsourceurl', 'sourceurl', 'url', 'noticelink'],
};

const QUOTE_ALIASES: Record<string, string[]> = {
  tenderRef: ['tendername', 'ifbno', 'ifbnumber', 'tenderid', 'tenderno', 'tenderref'],
  expiryDate: ['expirydate', 'deadline', 'lastdateofbidsubmission'],
  itemName: ['itemname', 'item1', 'item'],
  bidderName: ['bidder', 'biddername', 'company', 'vendor'],
  unitName: ['unit', 'units'],
  qty: ['qty', 'quantity', 'quantitiy'],
  rate: ['rate', 'unitrate', 'rate1'],
  incVat: ['incvat', 'rateinclvat', 'incvatrate'],
  item2: ['item2'],
  qty2: ['qty2'],
  rate2: ['rate2'],
  item3: ['item3'],
  qty3: ['qty3'],
  rate3: ['rate3'],
  item4: ['item4'],
  qty4: ['qty4'],
  rate4: ['rate4'],
  verify: ['verify', 'verifystatus'],
  amount: ['amount'],
  vat: ['vat', 'vatamount'],
  total: ['total', 'totalamount'],
  supplierRate: ['supplierrate'],
  billingAmt: ['billingamt', 'billingamount'],
  rank: ['rank'],
  groupLabel: ['group', 'grouplabel'],
  officialResult: ['result', 'evaluationresult'],
  tenderType: ['tendertype', 'procurementtype'],
  loiLoaStatus: ['loiloa', 'loi', 'loa'],
  pgStatus: ['pg', 'performanceguarantee'],
  quoteStatus: ['status', 'quotestatus'],
};

function findHeaderRow(matrix: unknown[][], aliases: Record<string, string[]>): { rowIdx: number; score: number } {
  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < Math.min(10, matrix.length); i += 1) {
    const cells = (matrix[i] || []).map((c) => normHeader(c));
    let score = 0;
    for (const c of cells) {
      if (!c) continue;
      for (const list of Object.values(aliases)) {
        if (list.includes(c)) {
          score += 1;
          break;
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return { rowIdx: bestIdx, score: bestScore };
}

function buildHeaderMap(rawHeaders: string[], aliases: Record<string, string[]>): Map<number, string> {
  const map = new Map<number, string>();
  const used = new Set<string>();
  rawHeaders.forEach((h, idx) => {
    const n = normHeader(h);
    if (!n || n === 'sn' || n === 'sno' || n === 'serial') return;
    for (const [field, list] of Object.entries(aliases)) {
      if (!used.has(field) && list.includes(n)) {
        map.set(idx, field);
        used.add(field);
        break;
      }
    }
  });
  return map;
}

export interface AnalyzedTenderRow {
  sheetName: string;
  rowNumber: number;
  entityType: 'TENDER';
  classification: 'NEW' | 'UPDATED' | 'UNCHANGED' | 'DUPLICATE' | 'INVALID' | 'MANUAL_REVIEW';
  referenceKey: string;
  matchedEntityId: string | null;
  matchedTenderNumber: string | null;
  changes: string[];
  issues: string[];
  data: {
    ifbNo: string;
    projectTitle: string;
    publicEntityName: string;
    address: string;
    province: string | null;
    district: string | null;
    procurementCategory: string;
    detectedCategory: string;
    productName: string;
    quantity: number | null;
    units: string;
    procurementType: string;
    tenderType: 'BOQ' | 'SOR';
    publicationDate: string | null;
    deadline: string | null;
    submissionTime: string;
    estimatedBudget: number | null;
    bidSecurity: number | null;
    submittedYn: string;
    submissionDate: string | null;
    bidYn: string;
    muchulka: string;
    supplierDirect: string;
    supplierRate: number | null;
    remarks: string;
    nsStatus: string;
    sampleStatus: string;
    deliveryLocation: string;
    conditions: string;
    bgStatus: string;
    bvStatus: string;
    dispatchStatus: string;
    officialSourceUrl: string | null;
  };
}

export interface AnalyzedQuoteRow {
  sheetName: string;
  rowNumber: number;
  entityType: 'BIDDER_QUOTE';
  classification: 'NEW' | 'UPDATED' | 'UNCHANGED' | 'DUPLICATE' | 'INVALID' | 'MANUAL_REVIEW';
  referenceKey: string;
  matchedEntityId: string | null;
  matchedTenderId: string | null;
  changes: string[];
  issues: string[];
  data: {
    tenderRef: string;
    bidderName: string;
    expiryDate: string | null;
    unitName: string;
    items: QuoteItemInput[];
    verifyStatus: string;
    supplierRate: number | null;
    billingAmt: number | null;
    groupLabel: string;
    officialResult: string;
    tenderType: string;
    loiLoaStatus: string;
    pgStatus: string;
    quoteStatus: string;
    amountExclVat: number;
    vatAmount: number;
    totalInclVat: number;
  };
}

export function analyzeExcelUpload(buffer: Buffer, originalName: string, user: AuthUser) {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  } catch {
    throw new BadRequestError('Unable to read spreadsheet. Please upload a valid .xlsx, .xls, or .csv file.');
  }

  if (wb.SheetNames.length === 0) {
    throw new BadRequestError('The uploaded workbook contains no worksheets.');
  }

  const db = getDb();
  const settings = getExcelSettings();
  const vatRate = Number(settings.default_vat_rate || 13);
  const recognizedSheets: string[] = [];
  const warnings: string[] = [];

  const summarySheet = wb.SheetNames.find((n) => n.toLowerCase().includes('sanitary pads summary'));
  const trackingSheet = wb.SheetNames.find((n) => n.toLowerCase().includes('tracking working'));
  const openStatusSheet = wb.SheetNames.find((n) => n.toLowerCase().includes('open tender status'));
  const bidRatesSheet = wb.SheetNames.find((n) => n.toLowerCase() === 'bid rates');
  const bidderStatusSheet = wb.SheetNames.find((n) => n.toLowerCase() === 'sheet1 (2)');
  const tenderSummarySheet = wb.SheetNames.find((n) => n.toLowerCase() === 'sheet1');

  const isBhi6Sheet = Boolean(summarySheet || trackingSheet || openStatusSheet);
  const primaryTenderSheet = summarySheet || wb.SheetNames[0];

  [openStatusSheet, summarySheet, trackingSheet, bidRatesSheet, bidderStatusSheet, tenderSummarySheet].forEach((s) => {
    if (s) recognizedSheets.push(s);
  });
  if (!isBhi6Sheet) {
    recognizedSheets.push(primaryTenderSheet);
  }

  const detectedFormat: 'BHI_6SHEET' | 'SIMPLE_16COL' = isBhi6Sheet ? 'BHI_6SHEET' : 'SIMPLE_16COL';

  // Load existing tenders for matching
  const existingTenders = db
    .prepare('SELECT * FROM tenders')
    .all() as Array<Record<string, unknown>>;

  const byIfb = new Map<string, Record<string, unknown>>();
  const byTitle = new Map<string, Record<string, unknown>>();
  for (const t of existingTenders) {
    [t.ifb_number, t.govt_tender_id, t.tender_number].forEach((k) => {
      const s = String(k || '').trim().toLowerCase();
      if (s) byIfb.set(s, t);
    });
    const titleKey = normName(String(t.tender_name || ''));
    if (titleKey) byTitle.set(titleKey, t);
  }

  const analyzedTenders: AnalyzedTenderRow[] = [];
  const analyzedQuotes: AnalyzedQuoteRow[] = [];
  const seenIfbsInFile = new Set<string>();
  const batchIfbToTitle = new Map<string, string>();

  // ---- Parse Primary Tender Sheet (16-col sample OR Sanitary Pads Summary) ----
  const wsPrimary = wb.Sheets[primaryTenderSheet];
  const tenderMatrix = XLSX.utils.sheet_to_json<unknown[]>(wsPrimary, {
    header: 1,
    defval: '',
    blankrows: false,
  });

  if (tenderMatrix.length < 2) {
    throw new BadRequestError(`Worksheet "${primaryTenderSheet}" has no data rows beneath the header.`);
  }

  const { rowIdx: tHeaderIdx, score: tScore } = findHeaderRow(tenderMatrix, TENDER_ALIASES);
  if (tScore < 2) {
    throw new BadRequestError(
      `Headers in "${primaryTenderSheet}" do not match the expected Yantra Excel format (IFB / RFP / EOI / PQ No., Project Title, Public Entity Name).`
    );
  }

  const tRawHeaders = (tenderMatrix[tHeaderIdx] || []).map((c) => String(c ?? '').trim());
  const tMap = buildHeaderMap(tRawHeaders, TENDER_ALIASES);
  const tFieldIdx = new Map<string, number>();
  tMap.forEach((field, idx) => tFieldIdx.set(field, idx));

  const getCell = (row: unknown[], field: string): unknown => {
    const idx = tFieldIdx.get(field);
    return idx === undefined ? '' : row[idx] ?? '';
  };

  const tDataRows = tenderMatrix.slice(tHeaderIdx + 1);
  tDataRows.forEach((row, offset) => {
    const nonEmpty = row.some((v, idx) => idx !== 0 && String(v ?? '').trim() !== '');
    if (!nonEmpty) return;

    const excelRow = tHeaderIdx + 2 + offset;
    const issues: string[] = [];
    const changes: string[] = [];

    const ifbNo = String(getCell(row, 'ifbNo') ?? '').trim();
    const projectTitle = String(getCell(row, 'projectTitle') ?? '').trim();
    const publicEntityName = String(getCell(row, 'publicEntityName') ?? '').trim();
    const address = String(getCell(row, 'address') ?? '').trim();
    const rawProv = String(getCell(row, 'province') ?? '').trim();
    const split = splitLocation(address);
    const province = rawProv || split.province;
    const district = split.district;

    const procurementCategory = String(getCell(row, 'procurementCategory') ?? '').trim();
    const productName = String(getCell(row, 'productName') ?? '').trim();
    const units = String(getCell(row, 'units') ?? '').trim();
    const procurementTypeRaw = String(getCell(row, 'procurementType') ?? '').trim();
    const submissionTime = String(getCell(row, 'submissionTime') ?? '').trim();
    const muchulka = String(getCell(row, 'muchulka') ?? '').trim();
    const supplierDirect = String(getCell(row, 'supplierDirect') ?? '').trim();
    const remarks = String(getCell(row, 'remarks') ?? '').trim();
    const nsStatus = String(getCell(row, 'nsStatus') ?? '').trim();
    const sampleStatus = String(getCell(row, 'sampleStatus') ?? '').trim();
    const deliveryLocation = String(getCell(row, 'deliveryLocation') ?? '').trim();
    const conditions = String(getCell(row, 'conditions') ?? '').trim();
    const bgStatus = String(getCell(row, 'bgStatus') ?? '').trim();
    const bvStatus = String(getCell(row, 'bvStatus') ?? '').trim();
    const dispatchStatus = String(getCell(row, 'dispatchStatus') ?? '').trim();

    // Check formula errors in any text cell
    if (row.some((c) => hasFormulaError(c))) {
      issues.push('Row contains Excel formula error (#REF!, #N/A, #VALUE!, etc.).');
    }

    if (!projectTitle) issues.push('Missing Project Title');
    if (!publicEntityName) issues.push('Missing Public Entity Name');

    const qtyRes = parseOptionalNumber(getCell(row, 'quantity'));
    if (!qtyRes.valid) issues.push(`Invalid Quantity: ${qtyRes.error}`);

    const budgetRes = parseOptionalNumber(getCell(row, 'estimatedBudget'));
    if (!budgetRes.valid) issues.push(`Invalid Estimated Budget: ${budgetRes.error}`);

    const secRes = parseOptionalNumber(getCell(row, 'bidSecurity'));
    if (!secRes.valid) issues.push(`Invalid Bid Security: ${secRes.error}`);

    const supRateRes = parseOptionalNumber(getCell(row, 'supplierRate'));
    if (!supRateRes.valid) issues.push(`Invalid Supplier Rate: ${supRateRes.error}`);

    const pubRes = parseExcelDate(getCell(row, 'noticePublishedDate'));
    if (!pubRes.valid) issues.push(`Invalid Published Date: ${pubRes.error}`);

    const dlRes = parseExcelDate(getCell(row, 'deadline'));
    if (!dlRes.valid) issues.push(`Invalid Deadline: ${dlRes.error}`);

    const subDateRes = parseExcelDate(getCell(row, 'submissionDate'));
    if (!subDateRes.valid) issues.push(`Invalid Submission Date: ${subDateRes.error}`);

    if (pubRes.iso && dlRes.iso && dlRes.iso < pubRes.iso) {
      issues.push(`Deadline (${dlRes.iso}) is earlier than Published Date (${pubRes.iso}).`);
    }

    const subYnRes = normalizeYN(getCell(row, 'submittedYn'));
    if (!subYnRes.valid) issues.push(`Invalid Submitted (Y/N) value "${subYnRes.raw}" (expected Y or N).`);

    const bidYnRes = normalizeYN(getCell(row, 'bidYn'));
    if (!bidYnRes.valid) issues.push(`Invalid Bid (Y/N) value "${bidYnRes.raw}" (expected Y or N).`);

    if (procurementTypeRaw && !VALID_PROCUREMENT_TYPES.has(procurementTypeRaw.toUpperCase())) {
      warnings.push(`Row ${excelRow}: Uncommon procurement type "${procurementTypeRaw}" preserved as entered.`);
    }

    const rawUrl = String(getCell(row, 'officialSourceUrl') ?? '').trim();
    const cleanUrl = rawUrl ? sanitizeExternalUrl(rawUrl) : null;
    if (rawUrl && !cleanUrl) {
      issues.push(`Unsafe or invalid URL "${rawUrl}" (only http/https allowed).`);
    }

    const detectedCategory = detectTenderItemCategory(
      `${procurementCategory} ${productName} ${projectTitle}`
    );
    const tenderType = normalizeTenderType(procurementTypeRaw);

    const ifbKey = ifbNo.toLowerCase();
    const isFileDup = Boolean(ifbKey && seenIfbsInFile.has(ifbKey));
    if (ifbKey) {
      seenIfbsInFile.add(ifbKey);
      batchIfbToTitle.set(ifbKey, projectTitle);
    }

    let classification: AnalyzedTenderRow['classification'] = 'NEW';
    let matchedId: string | null = null;
    let matchedNumber: string | null = null;

    const hasHardError =
      !projectTitle ||
      !publicEntityName ||
      !qtyRes.valid ||
      !budgetRes.valid ||
      !secRes.valid ||
      !supRateRes.valid ||
      !pubRes.valid ||
      !dlRes.valid ||
      !subDateRes.valid ||
      !subYnRes.valid ||
      !bidYnRes.valid ||
      (rawUrl && !cleanUrl) ||
      Boolean(pubRes.iso && dlRes.iso && dlRes.iso < pubRes.iso) ||
      row.some((c) => hasFormulaError(c));

    if (hasHardError) {
      classification = 'INVALID';
    } else if (!ifbNo) {
      classification = 'MANUAL_REVIEW';
      issues.push('Missing IFB / RFP / EOI / PQ reference number — requires manual matching to avoid duplicates.');
    } else if (isFileDup) {
      classification = 'DUPLICATE';
      issues.push(`Duplicate reference "${ifbNo}" inside this workbook.`);
    } else if (byIfb.has(ifbKey)) {
      const ex = byIfb.get(ifbKey)!;
      matchedId = String(ex.id);
      matchedNumber = String(ex.tender_number);

      const cmp = (label: string, incoming: unknown, existingVal: unknown) => {
        const a = incoming === null || incoming === undefined ? '' : String(incoming).trim();
        const b = existingVal === null || existingVal === undefined ? '' : String(existingVal).trim();
        if (!a || a === b) return;
        changes.push(`${label}: "${b || '—'}" → "${a}"`);
      };
      const cmpNum = (label: string, incoming: number | null, existingVal: unknown) => {
        if (incoming === null) return;
        const b = existingVal === null || existingVal === undefined ? null : Number(existingVal);
        if (b !== null && Math.abs(incoming - b) < 0.01) return;
        changes.push(`${label}: ${b ?? '—'} → ${incoming}`);
      };

      cmp('Title', projectTitle, ex.tender_name);
      cmp('Entity', publicEntityName, ex.organization_name);
      cmp('Province', province, ex.province);
      cmp('Category', detectedCategory, ex.product_category);
      cmp('Product Name', productName, ex.product_name);
      cmpNum('Qty', qtyRes.value, ex.quantity);
      cmp('Units', units, ex.unit_name);
      cmp('Type', procurementTypeRaw, ex.procurement_type);
      cmp('Published', pubRes.iso, String(ex.publication_date || '').slice(0, 10));
      cmp('Deadline', dlRes.iso, String(ex.submission_deadline || '').slice(0, 10));
      cmp('Time', submissionTime, ex.submission_time);
      cmpNum('Budget', budgetRes.value, ex.estimated_budget);
      cmpNum('Bid Security', secRes.value, ex.bid_security_amount);
      cmp('Submitted (Y/N)', subYnRes.value, ex.submitted_yn);
      cmp('Submission Date', subDateRes.iso, ex.submission_date);
      cmp('Bid (Y/N)', bidYnRes.value, ex.bid_yn);
      cmp('Muchulka', muchulka, ex.muchulka);
      cmp('Supplier/Direct', supplierDirect, ex.supplier_direct);
      cmpNum('Supplier Rate', supRateRes.value, ex.supplier_rate);
      cmp('Remarks', remarks, ex.remarks);
      cmp('NS Status', nsStatus, ex.ns_status);
      cmp('Sample Status', sampleStatus, ex.sample_status);
      cmp('Delivery Location', deliveryLocation, ex.delivery_location);
      cmp('Conditions', conditions, ex.conditions);
      cmp('BG Status', bgStatus, ex.bg_status);
      cmp('BV Status', bvStatus, ex.bv_status);
      cmp('Dispatch', dispatchStatus, ex.dispatch_status);
      cmp('Source URL', cleanUrl, ex.source_url);

      classification = changes.length > 0 ? 'UPDATED' : 'UNCHANGED';
    } else {
      classification = 'NEW';
    }

    analyzedTenders.push({
      sheetName: primaryTenderSheet,
      rowNumber: excelRow,
      entityType: 'TENDER',
      classification,
      referenceKey: ifbNo || `ROW-${excelRow}`,
      matchedEntityId: matchedId,
      matchedTenderNumber: matchedNumber,
      changes,
      issues,
      data: {
        ifbNo,
        projectTitle,
        publicEntityName,
        address: address || deliveryLocation || province || 'Nepal',
        province,
        district,
        procurementCategory,
        detectedCategory,
        productName,
        quantity: qtyRes.value,
        units: units || 'PCS',
        procurementType: procurementTypeRaw || tenderType,
        tenderType,
        publicationDate: pubRes.iso,
        deadline: dlRes.iso,
        submissionTime,
        estimatedBudget: budgetRes.value,
        bidSecurity: secRes.value,
        submittedYn: subYnRes.value,
        submissionDate: subDateRes.iso,
        bidYn: bidYnRes.value,
        muchulka,
        supplierDirect,
        supplierRate: supRateRes.value,
        remarks,
        nsStatus,
        sampleStatus,
        deliveryLocation,
        conditions,
        bgStatus,
        bvStatus,
        dispatchStatus,
        officialSourceUrl: cleanUrl,
      },
    });
  });

  // ---- Parse Tracking Working Sheet (Competitor Bidding Analysis) if present ----
  if (trackingSheet) {
    const wsTrack = wb.Sheets[trackingSheet];
    const qMatrix = XLSX.utils.sheet_to_json<unknown[]>(wsTrack, {
      header: 1,
      defval: '',
      blankrows: false,
    });
    if (qMatrix.length >= 2) {
      const { rowIdx: qHeaderIdx, score: qScore } = findHeaderRow(qMatrix, QUOTE_ALIASES);
      if (qScore >= 2) {
        const qRawHeaders = (qMatrix[qHeaderIdx] || []).map((c) => String(c ?? '').trim());
        const qMap = buildHeaderMap(qRawHeaders, QUOTE_ALIASES);
        const qFieldIdx = new Map<string, number>();
        qMap.forEach((f, idx) => qFieldIdx.set(f, idx));
        const qCell = (row: unknown[], field: string): unknown => {
          const idx = qFieldIdx.get(field);
          return idx === undefined ? '' : row[idx] ?? '';
        };

        const existingQuotes = db
          .prepare('SELECT id, tender_id, bidder_name, qty, rate, total_incl_vat, official_result, quote_status FROM bidder_quotes')
          .all() as Array<any>;
        const existingQuoteKey = new Map<string, any>();
        existingQuotes.forEach((eq) => {
          existingQuoteKey.set(`${eq.tender_id}::${normName(eq.bidder_name)}`, eq);
        });
        const seenQuotesInFile = new Set<string>();

        qMatrix.slice(qHeaderIdx + 1).forEach((row, offset) => {
          const nonEmpty = row.some((v, idx) => idx !== 0 && String(v ?? '').trim() !== '');
          if (!nonEmpty) return;

          const excelRow = qHeaderIdx + 2 + offset;
          const issues: string[] = [];
          const changes: string[] = [];

          const tenderRef = String(qCell(row, 'tenderRef') ?? '').trim();
          const bidderName = String(qCell(row, 'bidderName') ?? '').trim();
          const unitName = String(qCell(row, 'unitName') ?? '').trim();
          const expRes = parseExcelDate(qCell(row, 'expiryDate'));

          if (row.some((c) => hasFormulaError(c))) {
            issues.push('Row contains Excel formula error (#REF!, #N/A, etc.).');
          }
          if (!tenderRef) issues.push('Missing Tender Name / Reference');
          if (!bidderName) issues.push('Missing Bidder name');
          if (!expRes.valid) issues.push(`Invalid Expiry Date: ${expRes.error}`);

          const items: QuoteItemInput[] = [];
          const pushItem = (nameKey: string, qtyKey: string, rateKey: string, fallbackName: string) => {
            const name = String(qCell(row, nameKey) ?? '').trim();
            const qRes = parseOptionalNumber(qCell(row, qtyKey));
            const rRes = parseOptionalNumber(qCell(row, rateKey));
            if (!qRes.valid) issues.push(`Invalid ${qtyKey}: ${qRes.error}`);
            if (!rRes.valid) issues.push(`Invalid ${rateKey}: ${rRes.error}`);
            if (name || (qRes.value ?? 0) > 0 || (rRes.value ?? 0) > 0) {
              items.push({
                itemName: name || fallbackName,
                unitName: unitName || 'PCS',
                qty: qRes.value ?? 0,
                rate: rRes.value ?? 0,
              });
            }
          };

          pushItem('itemName', 'qty', 'rate', 'Item 1');
          pushItem('item2', 'qty2', 'rate2', 'Item 2');
          pushItem('item3', 'qty3', 'rate3', 'Item 3');
          pushItem('item4', 'qty4', 'rate4', 'Item 4');

          const supRes = parseOptionalNumber(qCell(row, 'supplierRate'));
          const billRes = parseOptionalNumber(qCell(row, 'billingAmt'));
          if (!supRes.valid) issues.push(`Invalid Supplier Rate: ${supRes.error}`);
          if (!billRes.valid) issues.push(`Invalid Billing Amt: ${billRes.error}`);

          const calc = calculateQuoteMetrics({ items, vatRate, vatIncluded: false });

          // Match tender by IFB or exact normalized title
          const refLower = tenderRef.toLowerCase();
          const matchedTender =
            byIfb.get(refLower) || byTitle.get(normName(tenderRef)) || null;
          const willMatchNewBatch = batchIfbToTitle.has(refLower);
          const matchedTenderId = matchedTender ? String(matchedTender.id) : null;

          const dedupKey = `${tenderRef.toLowerCase()}::${normName(bidderName)}`;
          const isFileDup = Boolean(tenderRef && bidderName && seenQuotesInFile.has(dedupKey));
          if (tenderRef && bidderName) seenQuotesInFile.add(dedupKey);

          let classification: AnalyzedQuoteRow['classification'] = 'NEW';
          let matchedQuoteId: string | null = null;

          if (issues.length > 0) {
            classification = 'INVALID';
          } else if (isFileDup) {
            classification = 'DUPLICATE';
            issues.push(`Duplicate bidder "${bidderName}" for "${tenderRef}" inside file.`);
          } else if (!matchedTenderId && !willMatchNewBatch) {
            classification = 'MANUAL_REVIEW';
            issues.push(`Tender "${tenderRef}" not found in ERP or this workbook — verify reference.`);
          } else if (matchedTenderId) {
            const exQ = existingQuoteKey.get(`${matchedTenderId}::${normName(bidderName)}`);
            if (exQ) {
              matchedQuoteId = String(exQ.id);
              if (Math.abs(calc.totalInclVat - Number(exQ.total_incl_vat || 0)) > 0.01) {
                changes.push(`Total incl. VAT: ${exQ.total_incl_vat} → ${calc.totalInclVat}`);
              }
              const incomingResult = String(qCell(row, 'officialResult') ?? '').trim();
              if (incomingResult && incomingResult !== String(exQ.official_result || '')) {
                changes.push(`Result: "${exQ.official_result || '—'}" → "${incomingResult}"`);
              }
              const incomingStatus = String(qCell(row, 'quoteStatus') ?? '').trim();
              if (incomingStatus && incomingStatus !== String(exQ.quote_status || '')) {
                changes.push(`Status: "${exQ.quote_status || '—'}" → "${incomingStatus}"`);
              }
              classification = changes.length > 0 ? 'UPDATED' : 'UNCHANGED';
            }
          }

          analyzedQuotes.push({
            sheetName: trackingSheet,
            rowNumber: excelRow,
            entityType: 'BIDDER_QUOTE',
            classification,
            referenceKey: `${tenderRef} — ${bidderName}`,
            matchedEntityId: matchedQuoteId,
            matchedTenderId,
            changes,
            issues,
            data: {
              tenderRef,
              bidderName,
              expiryDate: expRes.iso,
              unitName: unitName || 'PCS',
              items,
              verifyStatus: String(qCell(row, 'verify') ?? '').trim(),
              supplierRate: supRes.value,
              billingAmt: billRes.value,
              groupLabel: String(qCell(row, 'groupLabel') ?? '').trim(),
              officialResult: String(qCell(row, 'officialResult') ?? '').trim(),
              tenderType: String(qCell(row, 'tenderType') ?? '').trim(),
              loiLoaStatus: String(qCell(row, 'loiLoaStatus') ?? '').trim(),
              pgStatus: String(qCell(row, 'pgStatus') ?? '').trim(),
              quoteStatus: String(qCell(row, 'quoteStatus') ?? '').trim() || 'Submitted',
              amountExclVat: calc.amountExclVat,
              vatAmount: calc.vatAmount,
              totalInclVat: calc.totalInclVat,
            },
          });
        });
      }
    }
  }

  // Tally counts across tenders + quotes
  const allRows = [...analyzedTenders, ...analyzedQuotes];
  const newCount = analyzedTenders.filter((r) => r.classification === 'NEW').length;
  const updatedCount = analyzedTenders.filter((r) => r.classification === 'UPDATED').length;
  const unchangedCount = analyzedTenders.filter((r) => r.classification === 'UNCHANGED').length;
  const duplicateCount = allRows.filter((r) => r.classification === 'DUPLICATE').length;
  const invalidCount = allRows.filter((r) => r.classification === 'INVALID').length;
  const manualReviewCount = allRows.filter((r) => r.classification === 'MANUAL_REVIEW').length;
  const quoteNewCount = analyzedQuotes.filter((r) => r.classification === 'NEW').length;
  const quoteUpdatedCount = analyzedQuotes.filter((r) => r.classification === 'UPDATED').length;

  const jobId = crypto.randomUUID();
  const jobCode = `XLS-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${jobId.slice(0, 4).toUpperCase()}`;

  withTransaction((txDb) => {
    txDb.prepare(
      `INSERT INTO excel_import_jobs
       (id, job_code, file_name, detected_format, sheets_json, status, total_rows,
        new_count, updated_count, unchanged_count, duplicate_count, invalid_count, manual_review_count,
        quote_new_count, quote_updated_count, warnings_json, errors_json, preview_payload_json,
        imported_by, imported_by_name)
       VALUES (?, ?, ?, ?, ?, 'PREVIEWED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?)`
    ).run(
      jobId,
      jobCode,
      originalName,
      detectedFormat,
      JSON.stringify(recognizedSheets),
      allRows.length,
      newCount,
      updatedCount,
      unchangedCount,
      duplicateCount,
      invalidCount,
      manualReviewCount,
      quoteNewCount,
      quoteUpdatedCount,
      JSON.stringify(warnings),
      JSON.stringify({ tenders: analyzedTenders, quotes: analyzedQuotes }),
      user.id,
      user.fullName || user.username
    );

    const insChange = txDb.prepare(
      `INSERT INTO excel_import_changes
       (id, job_id, sheet_name, row_number, entity_type, reference_key, matched_entity_id, classification, changes_json, issues_json, raw_row_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const r of allRows) {
      insChange.run(
        crypto.randomUUID(),
        jobId,
        r.sheetName,
        r.rowNumber,
        r.entityType,
        r.referenceKey,
        r.matchedEntityId,
        r.classification,
        JSON.stringify(r.changes),
        JSON.stringify(r.issues),
        JSON.stringify(r.data)
      );
    }
  });

  return {
    jobId,
    jobCode,
    fileName: originalName,
    detectedFormat,
    recognizedSheets,
    totalRows: allRows.length,
    newCount,
    updatedCount,
    unchangedCount,
    duplicateCount,
    invalidCount,
    manualReviewCount,
    quoteNewCount,
    quoteUpdatedCount,
    warnings,
    tenders: analyzedTenders,
    quotes: analyzedQuotes,
  };
}

// ==================== ATOMIC COMMIT & ROLLBACK ====================

interface RollbackSnapshot {
  insertedTenderIds: string[];
  updatedTenders: Array<Record<string, unknown>>;
  insertedQuoteIds: string[];
  updatedQuotes: Array<{ quote: Record<string, unknown>; items: Array<Record<string, unknown>> }>;
}

export function commitExcelImportJob(jobId: string, user: AuthUser) {
  return withTransaction((db) => {
    const job = db.prepare('SELECT * FROM excel_import_jobs WHERE id = ?').get(jobId) as
      | {
          id: string;
          job_code: string;
          file_name: string;
          status: string;
          preview_payload_json: string;
        }
      | undefined;
    if (!job) throw new NotFoundError('Import job not found');
    if (job.status !== 'PREVIEWED') {
      throw new BadRequestError(`Import job ${job.job_code} is already ${job.status}.`);
    }

    const payload = JSON.parse(job.preview_payload_json || '{}') as {
      tenders: AnalyzedTenderRow[];
      quotes: AnalyzedQuoteRow[];
    };
    const settings = getExcelSettings();
    const today = new Date().toISOString().slice(0, 10);

    const snapshot: RollbackSnapshot = {
      insertedTenderIds: [],
      updatedTenders: [],
      insertedQuoteIds: [],
      updatedQuotes: [],
    };

    const newIfbToTenderId = new Map<string, string>();
    let tendersInserted = 0;
    let tendersUpdated = 0;
    let quotesInserted = 0;
    let quotesUpdated = 0;
    let skipped = 0;
    const touchedTenderIds = new Set<string>();

    // 1. Commit Tenders
    for (const r of payload.tenders || []) {
      if (r.classification === 'NEW') {
        const tenderId = crypto.randomUUID();
        const tenderNumber = generateNextTenderCode(db);
        const d = r.data;
        const pubDate = d.publicationDate || today;
        const deadline = d.deadline || pubDate;
        const lifecycle =
          d.submittedYn === 'Y' ? 'Submitted' : d.bidYn === 'Y' ? 'Bid Preparation' : 'Published';

        db.prepare(
          `INSERT INTO tenders
           (id, tender_number, ifb_number, tender_type, tender_name, organization_name, address,
            contact_info, province, district, product_category, product_name, fiscal_year,
            publication_date, submission_deadline, submission_time, estimated_budget,
            bid_security_amount, bid_security_status, tender_result, remarks, source_type,
            govt_tender_id, lifecycle_status, source_url, quantity, unit_name, procurement_type,
            sample_status, delivery_location, verification_status, submitted_yn, submission_date,
            bid_yn, muchulka, supplier_direct, supplier_rate, ns_status, conditions,
            bg_status, bv_status, dispatch_status, vat_rate, evaluation_method,
            excel_source_sheet, original_payload_json, import_batch_id, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, '—', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', 'Pending', ?, 'MANUAL',
                   ?, ?, ?, ?, ?, ?, ?, ?, 'Unverified', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          tenderId,
          tenderNumber,
          d.ifbNo,
          d.tenderType,
          d.projectTitle,
          d.publicEntityName,
          d.address,
          d.province,
          d.district,
          d.detectedCategory,
          d.productName || null,
          settings.active_fiscal_year,
          pubDate,
          deadline,
          d.submissionTime || null,
          d.estimatedBudget,
          d.bidSecurity ?? 0,
          d.remarks || null,
          d.ifbNo,
          lifecycle,
          d.officialSourceUrl,
          d.quantity,
          d.units,
          d.procurementType,
          d.sampleStatus || null,
          d.deliveryLocation || null,
          d.submittedYn || null,
          d.submissionDate || null,
          d.bidYn || null,
          d.muchulka || null,
          d.supplierDirect || null,
          d.supplierRate,
          d.nsStatus || null,
          d.conditions || null,
          d.bgStatus || null,
          d.bvStatus || null,
          d.dispatchStatus || null,
          settings.default_vat_rate,
          settings.default_evaluation_method,
          r.sheetName,
          JSON.stringify(d),
          job.id,
          user.id
        );

        // Companion rows required by Tender Management tabs
        db.prepare(
          `INSERT OR IGNORE INTO tender_items (id, tender_id, item_name, unit_name, quantity, rate, amount)
           VALUES (?, ?, ?, ?, ?, 0, 0)`
        ).run(
          crypto.randomUUID(),
          tenderId,
          d.productName || d.projectTitle.slice(0, 120),
          d.units || 'PCS',
          d.quantity ?? 1
        );

        const eligDefault =
          d.bidYn === 'Y' ? 'Approved for Participation' : 'Manual Verification Required';
        db.prepare(
          `INSERT OR IGNORE INTO tender_eligibility
           (id, tender_id, matched_products_json, required_docs_json, matched_docs_json, missing_docs_json, auto_recommendation, eligibility_status, confidence_note)
           VALUES (?, ?, '[]', '[]', '[]', '[]', ?, ?, 'Imported from Excel workbook — review eligibility.')`
        ).run(`elg-${tenderId}`, tenderId, eligDefault, eligDefault);

        db.prepare(
          `INSERT OR IGNORE INTO tender_bids
           (id, tender_id, lifecycle_status, bid_prep_status, bid_submission_status, quoted_bid_amount, bid_security_amount, bid_security_status, bid_item_name, bid_unit_name, bid_quantity, updated_by)
           VALUES (?, ?, ?, 'Not Started', ?, 0, ?, 'Pending', ?, ?, ?, ?)`
        ).run(
          `bid-${tenderId}`,
          tenderId,
          lifecycle,
          d.submittedYn === 'Y' ? 'Submitted' : 'Pending',
          d.bidSecurity ?? 0,
          (d.productName || d.projectTitle).slice(0, 120),
          d.units || 'PCS',
          d.quantity ?? 0,
          user.id
        );

        db.prepare(
          `INSERT OR IGNORE INTO tender_results (id, tender_id, result_status, is_publicly_disclosed, data_source, updated_by)
           VALUES (?, ?, 'Pending', 0, 'EXCEL_IMPORT', ?)`
        ).run(`res-${tenderId}`, tenderId, user.id);

        snapshot.insertedTenderIds.push(tenderId);
        newIfbToTenderId.set(d.ifbNo.toLowerCase(), tenderId);
        tendersInserted += 1;
      } else if (r.classification === 'UPDATED' && r.matchedEntityId) {
        const before = db.prepare('SELECT * FROM tenders WHERE id = ?').get(r.matchedEntityId) as Record<string, unknown> | undefined;
        if (!before) {
          skipped += 1;
          continue;
        }
        snapshot.updatedTenders.push(before);
        const d = r.data;

        db.prepare(
          `UPDATE tenders SET
             tender_name = COALESCE(NULLIF(?, ''), tender_name),
             organization_name = COALESCE(NULLIF(?, ''), organization_name),
             province = COALESCE(NULLIF(?, ''), province),
             district = COALESCE(NULLIF(?, ''), district),
             product_category = COALESCE(NULLIF(?, ''), product_category),
             product_name = COALESCE(NULLIF(?, ''), product_name),
             quantity = COALESCE(?, quantity),
             unit_name = COALESCE(NULLIF(?, ''), unit_name),
             procurement_type = COALESCE(NULLIF(?, ''), procurement_type),
             publication_date = COALESCE(NULLIF(?, ''), publication_date),
             submission_deadline = COALESCE(NULLIF(?, ''), submission_deadline),
             submission_time = COALESCE(NULLIF(?, ''), submission_time),
             estimated_budget = COALESCE(?, estimated_budget),
             bid_security_amount = COALESCE(?, bid_security_amount),
             submitted_yn = COALESCE(NULLIF(?, ''), submitted_yn),
             submission_date = COALESCE(NULLIF(?, ''), submission_date),
             bid_yn = COALESCE(NULLIF(?, ''), bid_yn),
             muchulka = COALESCE(NULLIF(?, ''), muchulka),
             supplier_direct = COALESCE(NULLIF(?, ''), supplier_direct),
             supplier_rate = COALESCE(?, supplier_rate),
             remarks = COALESCE(NULLIF(?, ''), remarks),
             ns_status = COALESCE(NULLIF(?, ''), ns_status),
             sample_status = COALESCE(NULLIF(?, ''), sample_status),
             delivery_location = COALESCE(NULLIF(?, ''), delivery_location),
             conditions = COALESCE(NULLIF(?, ''), conditions),
             bg_status = COALESCE(NULLIF(?, ''), bg_status),
             bv_status = COALESCE(NULLIF(?, ''), bv_status),
             dispatch_status = COALESCE(NULLIF(?, ''), dispatch_status),
             source_url = COALESCE(NULLIF(?, ''), source_url),
             import_batch_id = ?,
             updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          d.projectTitle,
          d.publicEntityName,
          d.province || '',
          d.district || '',
          d.detectedCategory,
          d.productName,
          d.quantity,
          d.units,
          d.procurementType,
          d.publicationDate || '',
          d.deadline || '',
          d.submissionTime,
          d.estimatedBudget,
          d.bidSecurity,
          d.submittedYn,
          d.submissionDate || '',
          d.bidYn,
          d.muchulka,
          d.supplierDirect,
          d.supplierRate,
          d.remarks,
          d.nsStatus,
          d.sampleStatus,
          d.deliveryLocation,
          d.conditions,
          d.bgStatus,
          d.bvStatus,
          d.dispatchStatus,
          d.officialSourceUrl || '',
          job.id,
          r.matchedEntityId
        );

        tendersUpdated += 1;
      } else {
        skipped += 1;
      }
    }

    // 2. Commit Competitor Quotes from Tracking Working sheet
    for (const q of payload.quotes || []) {
      if (q.classification !== 'NEW' && q.classification !== 'UPDATED') {
        skipped += 1;
        continue;
      }
      const targetTenderId =
        q.matchedTenderId || newIfbToTenderId.get(q.data.tenderRef.toLowerCase()) || null;
      if (!targetTenderId) {
        skipped += 1;
        continue;
      }

      const d = q.data;
      const calc = calculateQuoteMetrics({
        items: d.items,
        vatRate: settings.default_vat_rate,
        vatIncluded: false,
      });
      const bidder = getOrCreateBidder(db, d.bidderName);

      if (q.classification === 'UPDATED' && q.matchedEntityId) {
        const beforeQ = db.prepare('SELECT * FROM bidder_quotes WHERE id = ?').get(q.matchedEntityId) as Record<string, unknown> | undefined;
        const beforeItems = db.prepare('SELECT * FROM bidder_quote_items WHERE quote_id = ?').all(q.matchedEntityId) as Array<Record<string, unknown>>;
        if (beforeQ) {
          snapshot.updatedQuotes.push({ quote: beforeQ, items: beforeItems });
        }
        db.prepare(
          `UPDATE bidder_quotes SET
             expiry_date = COALESCE(NULLIF(?, ''), expiry_date),
             unit_name = COALESCE(NULLIF(?, ''), unit_name),
             qty = ?, rate = ?, amount_excl_vat = ?, vat_amount = ?, total_incl_vat = ?, inc_vat_rate = ?,
             supplier_rate = COALESCE(?, supplier_rate),
             billing_amt = COALESCE(?, billing_amt),
             group_label = COALESCE(NULLIF(?, ''), group_label),
             official_result = COALESCE(NULLIF(?, ''), official_result),
             tender_type = COALESCE(NULLIF(?, ''), tender_type),
             loi_loa_status = COALESCE(NULLIF(?, ''), loi_loa_status),
             pg_status = COALESCE(NULLIF(?, ''), pg_status),
             quote_status = COALESCE(NULLIF(?, ''), quote_status),
             verify_status = COALESCE(NULLIF(?, ''), verify_status),
             is_complete = ?, include_in_calc = ?, source_job_id = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          d.expiryDate || '',
          d.unitName,
          calc.primaryQty,
          calc.primaryRate,
          calc.amountExclVat,
          calc.vatAmount,
          calc.totalInclVat,
          calc.incVatRate,
          d.supplierRate,
          d.billingAmt,
          d.groupLabel,
          d.officialResult,
          d.tenderType,
          d.loiLoaStatus,
          d.pgStatus,
          d.quoteStatus,
          d.verifyStatus,
          calc.isComplete ? 1 : 0,
          calc.isComplete ? 1 : 0,
          job.id,
          q.matchedEntityId
        );
        db.prepare('DELETE FROM bidder_quote_items WHERE quote_id = ?').run(q.matchedEntityId);
        const insItem = db.prepare(
          `INSERT INTO bidder_quote_items (id, quote_id, line_order, item_name, unit_name, qty, rate, amount_excl_vat)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        );
        calc.items.forEach((it, idx) => {
          insItem.run(crypto.randomUUID(), q.matchedEntityId, idx + 1, it.itemName, it.unitName, it.qty, it.rate, it.amountExclVat);
        });
        quotesUpdated += 1;
      } else {
        const quoteId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO bidder_quotes
           (id, tender_id, bidder_id, bidder_name, expiry_date, unit_name, qty, rate,
            vat_included, vat_rate, amount_excl_vat, vat_amount, total_incl_vat, inc_vat_rate,
            supplier_rate, billing_amt, group_label, official_result, tender_type, loi_loa_status,
            pg_status, quote_status, verify_status, is_complete, include_in_calc, source_job_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          quoteId,
          targetTenderId,
          bidder.id,
          bidder.bidderName,
          d.expiryDate || null,
          d.unitName || 'PCS',
          calc.primaryQty,
          calc.primaryRate,
          settings.default_vat_rate,
          calc.amountExclVat,
          calc.vatAmount,
          calc.totalInclVat,
          calc.incVatRate,
          d.supplierRate,
          d.billingAmt,
          d.groupLabel || null,
          d.officialResult || null,
          d.tenderType || null,
          d.loiLoaStatus || null,
          d.pgStatus || null,
          d.quoteStatus || 'Submitted',
          d.verifyStatus || null,
          calc.isComplete ? 1 : 0,
          calc.isComplete ? 1 : 0,
          job.id
        );
        const insItem = db.prepare(
          `INSERT INTO bidder_quote_items (id, quote_id, line_order, item_name, unit_name, qty, rate, amount_excl_vat)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        );
        calc.items.forEach((it, idx) => {
          insItem.run(crypto.randomUUID(), quoteId, idx + 1, it.itemName, it.unitName, it.qty, it.rate, it.amountExclVat);
        });
        snapshot.insertedQuoteIds.push(quoteId);
        quotesInserted += 1;
      }
      touchedTenderIds.add(targetTenderId);
    }

    // Recalculate rankings for every affected tender
    touchedTenderIds.forEach((tid) => recalculateTenderQuotes(tid));

    const committedAt = new Date().toISOString();
    db.prepare(
      `UPDATE excel_import_jobs
       SET status = 'COMMITTED', rollback_snapshot_json = ?, committed_at = ?
       WHERE id = ?`
    ).run(JSON.stringify(snapshot), committedAt, job.id);

    recordSyncLog({
      direction: 'EXCEL_TO_ERP',
      actionLabel: `Committed ${job.job_code} (${job.file_name})`,
      status: 'SUCCESS',
      recordsAffected: tendersInserted + tendersUpdated + quotesInserted + quotesUpdated,
      jobId: job.id,
      details: `Tenders: +${tendersInserted} / ~${tendersUpdated}; Quotes: +${quotesInserted} / ~${quotesUpdated}; Skipped: ${skipped}`,
      user,
    });

    db.prepare(
      `INSERT INTO audit_logs (id, user_id, username, action, module, entity_id, details)
       VALUES (?, ?, ?, 'COMMIT_EXCEL_IMPORT', 'TENDER_EXCEL', ?, ?)`
    ).run(
      crypto.randomUUID(),
      user.id,
      user.username,
      job.id,
      `Excel import ${job.job_code}: ${tendersInserted} new tenders, ${tendersUpdated} updated tenders, ${quotesInserted} new quotes, ${quotesUpdated} updated quotes.`
    );

    return {
      jobId: job.id,
      jobCode: job.job_code,
      tendersInserted,
      tendersUpdated,
      quotesInserted,
      quotesUpdated,
      skipped,
      committedAt,
    };
  });
}

export function rollbackExcelImportJob(jobId: string, user: AuthUser) {
  return withTransaction((db) => {
    const job = db.prepare('SELECT * FROM excel_import_jobs WHERE id = ?').get(jobId) as
      | { id: string; job_code: string; status: string; rollback_snapshot_json: string | null }
      | undefined;
    if (!job) throw new NotFoundError('Import job not found');
    if (job.status !== 'COMMITTED') {
      throw new BadRequestError(`Only COMMITTED import jobs can be rolled back (current: ${job.status}).`);
    }
    if (!job.rollback_snapshot_json) {
      throw new BadRequestError('No rollback snapshot is available for this job.');
    }

    const snap = JSON.parse(job.rollback_snapshot_json) as RollbackSnapshot;

    // Delete inserted quotes first, restore updated quotes
    for (const qid of snap.insertedQuoteIds || []) {
      db.prepare('DELETE FROM bidder_quotes WHERE id = ?').run(qid);
    }
    for (const uq of snap.updatedQuotes || []) {
      const q = uq.quote;
      db.prepare(
        `UPDATE bidder_quotes SET
           expiry_date = ?, unit_name = ?, qty = ?, rate = ?, amount_excl_vat = ?,
           vat_amount = ?, total_incl_vat = ?, inc_vat_rate = ?, supplier_rate = ?,
           billing_amt = ?, group_label = ?, official_result = ?, tender_type = ?,
           loi_loa_status = ?, pg_status = ?, quote_status = ?, verify_status = ?,
           is_complete = ?, include_in_calc = ?, source_job_id = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        q.expiry_date, q.unit_name, q.qty, q.rate, q.amount_excl_vat,
        q.vat_amount, q.total_incl_vat, q.inc_vat_rate, q.supplier_rate,
        q.billing_amt, q.group_label, q.official_result, q.tender_type,
        q.loi_loa_status, q.pg_status, q.quote_status, q.verify_status,
        q.is_complete, q.include_in_calc, q.source_job_id, q.id
      );
      db.prepare('DELETE FROM bidder_quote_items WHERE quote_id = ?').run(q.id);
      const ins = db.prepare(
        `INSERT INTO bidder_quote_items (id, quote_id, line_order, item_name, unit_name, qty, rate, amount_excl_vat)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const it of uq.items || []) {
        ins.run(it.id, it.quote_id, it.line_order, it.item_name, it.unit_name, it.qty, it.rate, it.amount_excl_vat);
      }
    }

    // Restore updated tenders
    for (const ut of snap.updatedTenders || []) {
      db.prepare(
        `UPDATE tenders SET
           tender_name = ?, organization_name = ?, province = ?, district = ?,
           product_category = ?, product_name = ?, quantity = ?, unit_name = ?,
           procurement_type = ?, publication_date = ?, submission_deadline = ?,
           submission_time = ?, estimated_budget = ?, bid_security_amount = ?,
           submitted_yn = ?, submission_date = ?, bid_yn = ?, muchulka = ?,
           supplier_direct = ?, supplier_rate = ?, remarks = ?, ns_status = ?,
           sample_status = ?, delivery_location = ?, conditions = ?,
           bg_status = ?, bv_status = ?, dispatch_status = ?, source_url = ?,
           import_batch_id = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        ut.tender_name, ut.organization_name, ut.province, ut.district,
        ut.product_category, ut.product_name, ut.quantity, ut.unit_name,
        ut.procurement_type, ut.publication_date, ut.submission_deadline,
        ut.submission_time, ut.estimated_budget, ut.bid_security_amount,
        ut.submitted_yn, ut.submission_date, ut.bid_yn, ut.muchulka,
        ut.supplier_direct, ut.supplier_rate, ut.remarks, ut.ns_status,
        ut.sample_status, ut.delivery_location, ut.conditions,
        ut.bg_status, ut.bv_status, ut.dispatch_status, ut.source_url,
        ut.import_batch_id, ut.id
      );
    }

    // Delete inserted tenders
    for (const tid of snap.insertedTenderIds || []) {
      db.prepare('DELETE FROM tenders WHERE id = ?').run(tid);
    }

    const totalReverted =
      (snap.insertedTenderIds?.length || 0) +
      (snap.updatedTenders?.length || 0) +
      (snap.insertedQuoteIds?.length || 0) +
      (snap.updatedQuotes?.length || 0);

    db.prepare(
      `UPDATE excel_import_jobs
       SET status = 'ROLLED_BACK', rolled_back_at = datetime('now'), rolled_back_by = ?
       WHERE id = ?`
    ).run(user.fullName || user.username, job.id);

    recordSyncLog({
      direction: 'ROLLBACK',
      actionLabel: `Rolled back ${job.job_code}`,
      status: 'SUCCESS',
      recordsAffected: totalReverted,
      jobId: job.id,
      details: `Reverted ${snap.insertedTenderIds?.length || 0} inserted tenders, ${snap.updatedTenders?.length || 0} updated tenders, ${snap.insertedQuoteIds?.length || 0} inserted quotes, ${snap.updatedQuotes?.length || 0} updated quotes.`,
      user,
    });

    db.prepare(
      `INSERT INTO audit_logs (id, user_id, username, action, module, entity_id, details)
       VALUES (?, ?, ?, 'ROLLBACK_EXCEL_IMPORT', 'TENDER_EXCEL', ?, ?)`
    ).run(crypto.randomUUID(), user.id, user.username, job.id, `Rolled back import ${job.job_code}`);

    return { jobId: job.id, jobCode: job.job_code, revertedCount: totalReverted };
  });
}

// ==================== RICH EXCELJS EXPORTERS ====================

export interface ExcelExportFilters {
  format?: 'bhi6' | 'simple16';
  fiscalYear?: string;
  tenderStatus?: string;
  publicEntity?: string;
  province?: string;
  product?: string;
  procurementType?: string;
  submittedYn?: string;
  bidYn?: string;
  dateFrom?: string;
  dateTo?: string;
}

function queryFilteredTenders(filters: ExcelExportFilters): Array<Record<string, any>> {
  const db = getDb();
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (filters.fiscalYear) {
    clauses.push('t.fiscal_year = ?');
    params.push(filters.fiscalYear);
  }
  if (filters.tenderStatus) {
    clauses.push('t.lifecycle_status = ?');
    params.push(filters.tenderStatus);
  }
  if (filters.publicEntity) {
    clauses.push('t.organization_name LIKE ?');
    params.push(`%${filters.publicEntity}%`);
  }
  if (filters.province) {
    clauses.push('(t.province LIKE ? OR t.address LIKE ?)');
    params.push(`%${filters.province}%`, `%${filters.province}%`);
  }
  if (filters.product) {
    clauses.push('(t.product_category = ? OR t.product_name LIKE ?)');
    params.push(filters.product, `%${filters.product}%`);
  }
  if (filters.procurementType) {
    clauses.push('(t.procurement_type = ? OR t.tender_type = ?)');
    params.push(filters.procurementType, filters.procurementType);
  }
  if (filters.submittedYn) {
    clauses.push('t.submitted_yn = ?');
    params.push(filters.submittedYn);
  }
  if (filters.bidYn) {
    clauses.push('t.bid_yn = ?');
    params.push(filters.bidYn);
  }
  if (filters.dateFrom) {
    clauses.push('t.publication_date >= ?');
    params.push(filters.dateFrom);
  }
  if (filters.dateTo) {
    clauses.push('t.publication_date <= ?');
    params.push(filters.dateTo);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return db
    .prepare(
      `SELECT t.*, b.bid_quantity, b.bid_unit_name, b.bid_rate_excl_vat, b.quoted_bid_amount, b.bid_status
       FROM tenders t
       LEFT JOIN tender_bids b ON b.tender_id = t.id
       ${where}
       ORDER BY t.publication_date DESC, t.tender_number ASC`
    )
    .all(...params) as Array<Record<string, any>>;
}

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

const HEADER_FILL: ExcelJS.FillPattern = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF0D2B22' },
};

const BANNER_FILL: ExcelJS.FillPattern = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF14532D' },
};

const ZEBRA_FILL: ExcelJS.FillPattern = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF1F7F4' },
};

function styleHeaderRow(row: ExcelJS.Row, colCount: number) {
  row.height = 28;
  for (let c = 1; c <= colCount; c += 1) {
    const cell = row.getCell(c);
    cell.fill = HEADER_FILL;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = THIN_BORDER;
  }
}

function addBanner(ws: ExcelJS.Worksheet, title: string, subtitle: string, colCount: number) {
  ws.mergeCells(1, 1, 1, colCount);
  const c1 = ws.getCell(1, 1);
  c1.value = title;
  c1.fill = BANNER_FILL;
  c1.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  c1.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 28;

  ws.mergeCells(2, 1, 2, colCount);
  const c2 = ws.getCell(2, 1);
  c2.value = subtitle;
  c2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4EC' } };
  c2.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF0D2B22' } };
  c2.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 20;
}

function applyZebraAndBorders(row: ExcelJS.Row, colCount: number, isEven: boolean) {
  row.height = 20;
  for (let c = 1; c <= colCount; c += 1) {
    const cell = row.getCell(c);
    if (isEven) cell.fill = ZEBRA_FILL;
    cell.border = THIN_BORDER;
    cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
    cell.alignment = { vertical: 'middle', wrapText: true };
  }
}

function colLetter(n: number): string {
  let s = '';
  let num = n;
  while (num > 0) {
    const rem = (num - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    num = Math.floor((num - 1) / 26);
  }
  return s;
}

/** Exports exact 16-column spreadsheet matching attached sample image */
export async function exportSimple16ColWorkbook(
  filters: ExcelExportFilters,
  user: AuthUser,
  blankOnly = false
): Promise<{ buffer: Buffer; fileName: string; recordCount: number }> {
  const settings = getExcelSettings();
  const tenders = blankOnly ? [] : queryFilteredTenders(filters);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Yantra ERP';
  wb.created = new Date();

  const ws = wb.addWorksheet(SIMPLE_16COL_SHEET_NAME, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  const headerRow = ws.addRow([...SIMPLE_16COL_COLUMNS]);
  headerRow.height = 26;
  for (let c = 1; c <= SIMPLE_16COL_COLUMNS.length; c += 1) {
    const cell = headerRow.getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF000000' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF000000' } },
      left: { style: 'thin', color: { argb: 'FF000000' } },
      bottom: { style: 'medium', color: { argb: 'FF000000' } },
      right: { style: 'thin', color: { argb: 'FF000000' } },
    };
  }

  tenders.forEach((t, idx) => {
    const pubDate = parseExcelDateObj(t.publication_date);
    const dlDate = parseExcelDateObj(t.submission_deadline);
    const row = ws.addRow([
      idx + 1,
      safeTextCell(t.ifb_number || t.tender_number),
      safeTextCell(t.tender_name),
      safeTextCell(t.organization_name),
      safeTextCell(t.district || t.province || t.address),
      safeTextCell(t.product_category || 'Others'),
      t.quantity ?? (t.bid_quantity || null),
      safeTextCell(t.unit_name || t.bid_unit_name || ''),
      safeTextCell(t.procurement_type || t.tender_type || 'NCB'),
      pubDate,
      dlDate,
      t.estimated_budget ?? null,
      Number(t.bid_security_amount || 0) > 0 ? Number(t.bid_security_amount) : null,
      safeTextCell(t.sample_status || ''),
      safeTextCell(t.delivery_location || ''),
      sanitizeExternalUrl(t.source_url) || '',
    ]);
    row.height = 20;
    const tint = idx % 2 === 0 ? 'FFE8F0FE' : 'FFE6F4EA';
    for (let c = 1; c <= SIMPLE_16COL_COLUMNS.length; c += 1) {
      const cell = row.getCell(c);
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF000000' } },
        left: { style: 'thin', color: { argb: 'FF000000' } },
        bottom: { style: 'thin', color: { argb: 'FF000000' } },
        right: { style: 'thin', color: { argb: 'FF000000' } },
      };
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF000000' } };
      cell.alignment = { vertical: 'middle', wrapText: true };
      if (c <= 4) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: tint } };
      }
    }
    row.getCell(7).numFmt = '#,##0.##';
    row.getCell(10).numFmt = 'm/d/yyyy';
    row.getCell(11).numFmt = 'm/d/yyyy';
    row.getCell(12).numFmt = '#,##0';
    row.getCell(13).numFmt = '#,##0';
    const urlVal = sanitizeExternalUrl(t.source_url);
    if (urlVal) {
      row.getCell(16).value = { text: urlVal, hyperlink: urlVal };
      row.getCell(16).font = { name: 'Calibri', size: 10, color: { argb: 'FF0563C1' }, underline: true };
    }
  });

  const widths = [5, 28, 44, 34, 18, 22, 12, 9, 16, 18, 13, 16, 14, 20, 26, 30];
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });
  ws.autoFilter = `A1:P${Math.max(1, tenders.length + 1)}`;

  const arrBuf = await wb.xlsx.writeBuffer();
  const buffer = Buffer.from(arrBuf);
  const fyTag = (filters.fiscalYear || settings.active_fiscal_year).replace(/[^a-zA-Z0-9-]/g, '_');
  const fileName = blankOnly
    ? 'Yantra_Tender_Blank_Template_16Col.xlsx'
    : `Yantra_Tenders_16Col_${fyTag}_${new Date().toISOString().slice(0, 10)}.xlsx`;

  if (!blankOnly) {
    getDb()
      .prepare(
        `INSERT INTO excel_export_jobs (id, export_format, fiscal_year, filters_json, file_name, records_exported, quotes_exported, status, exported_by, exported_by_name)
         VALUES (?, 'SIMPLE_16COL', ?, ?, ?, ?, 0, 'SUCCESS', ?, ?)`
      )
      .run(
        crypto.randomUUID(),
        filters.fiscalYear || settings.active_fiscal_year,
        JSON.stringify(filters),
        fileName,
        tenders.length,
        user.id,
        user.fullName || user.username
      );
    recordSyncLog({
      direction: 'ERP_TO_EXCEL',
      actionLabel: `Exported 16-Col Excel (${fileName})`,
      status: 'SUCCESS',
      recordsAffected: tenders.length,
      user,
    });
  }

  return { buffer, fileName, recordCount: tenders.length };
}

/** Exports full 6-sheet BHI Tender Tracking FY 2083-84 workbook preserving all sheets & live formulas */
export async function exportBhi6SheetWorkbook(
  filters: ExcelExportFilters,
  user: AuthUser,
  blankOnly = false
): Promise<{ buffer: Buffer; fileName: string; recordCount: number; quotesCount: number }> {
  const settings = getExcelSettings();
  const fy = filters.fiscalYear || settings.active_fiscal_year;
  const vatRatePct = Number(settings.default_vat_rate || 13);
  const vatDecimal = vatRatePct / 100;
  const exportDateStr = new Date().toISOString().slice(0, 10);

  const tenders = blankOnly ? [] : queryFilteredTenders(filters);
  const tenderIds = new Set(tenders.map((t) => t.id));
  const allQuotes = blankOnly ? [] : listBidderQuotes().filter((q) => tenderIds.has(q.tender_id));

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Yantra ERP — Birat Healthcare Industries Pvt. Ltd.';
  wb.created = new Date();

  // ---------------- SHEET 1: Open Tender Status ----------------
  const wsOpen = wb.addWorksheet(BHI_SHEETS.OPEN_STATUS, {
    views: [{ state: 'frozen', ySplit: 3 }],
  });
  addBanner(
    wsOpen,
    `${settings.company_heading} — Open Tender Status`,
    `Reporting Period: ${fy} | Exported: ${exportDateStr} | Dynamic remaining days calculated from live submission deadlines`,
    OPEN_STATUS_COLUMNS.length
  );
  styleHeaderRow(wsOpen.addRow([...OPEN_STATUS_COLUMNS]), OPEN_STATUS_COLUMNS.length);

  const openTenders = tenders.filter((t) => {
    const days = computeDaysLeft(t.submission_deadline);
    return !['Won', 'Lost', 'Cancelled'].includes(String(t.lifecycle_status || '')) && (days === null || days >= -30);
  });

  openTenders.forEach((t, idx) => {
    const rowIdx = 4 + idx;
    const dl = parseExcelDateObj(t.submission_deadline);
    const row = wsOpen.addRow([
      dl ? { formula: `IF(B${rowIdx}="","",B${rowIdx}-TODAY())`, result: computeDaysLeft(t.submission_deadline) } : null,
      dl,
      safeTextCell(t.procurement_type || t.tender_type || ''),
      safeTextCell(t.organization_name),
      safeTextCell(t.province || t.district || ''),
      safeTextCell(t.product_category || ''),
      safeTextCell(t.delivery_location || t.address || ''),
      safeTextCell(t.unit_name || ''),
      safeTextCell(t.bid_yn || (t.bid_status === 'Bided' ? 'Y' : 'N')),
      t.quantity ?? (t.bid_quantity || null),
    ]);
    applyZebraAndBorders(row, OPEN_STATUS_COLUMNS.length, idx % 2 === 1);
    row.getCell(1).numFmt = '0';
    row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
    row.getCell(2).numFmt = 'yyyy-mm-dd';
    row.getCell(9).alignment = { horizontal: 'center', vertical: 'middle' };
    row.getCell(10).numFmt = '#,##0.##';
  });

  if (openTenders.length > 0) {
    wsOpen.addConditionalFormatting({
      ref: `A4:A${3 + openTenders.length}`,
      rules: [
        { type: 'cellIs', operator: 'lessThan', priority: 1, formulae: [0], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFEE2E2' } }, font: { color: { argb: 'FF991B1B' }, bold: true } } },
        { type: 'cellIs', operator: 'between', priority: 2, formulae: [0, 7], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFEF3C7' } }, font: { color: { argb: 'FF92400E' }, bold: true } } },
      ],
    });
  }
  [16, 20, 16, 34, 16, 20, 24, 10, 11, 13].forEach((w, i) => (wsOpen.getColumn(i + 1).width = w));
  wsOpen.autoFilter = `A3:${colLetter(OPEN_STATUS_COLUMNS.length)}${Math.max(3, 3 + openTenders.length)}`;

  // ---------------- SHEET 2: Sanitary Pads Summary (Primary Register) ----------------
  const wsSum = wb.addWorksheet(BHI_SHEETS.SUMMARY, {
    views: [{ state: 'frozen', xSplit: 3, ySplit: 3 }],
  });
  addBanner(
    wsSum,
    `${settings.company_heading} — Sanitary Pads Summary (Primary Tender Register)`,
    `Reporting Period: ${fy} | Exported: ${exportDateStr} | Single Source of Truth: Yantra ERP`,
    SUMMARY_29COL_COLUMNS.length
  );
  styleHeaderRow(wsSum.addRow([...SUMMARY_29COL_COLUMNS]), SUMMARY_29COL_COLUMNS.length);

  tenders.forEach((t, idx) => {
    const r = 4 + idx;
    const pub = parseExcelDateObj(t.publication_date);
    const dl = parseExcelDateObj(t.submission_deadline);
    const subDt = parseExcelDateObj(t.submission_date);
    const row = wsSum.addRow([
      idx + 1,
      safeTextCell(t.ifb_number || t.tender_number),
      safeTextCell(t.tender_name),
      safeTextCell(t.organization_name),
      safeTextCell(t.province || t.district || ''),
      safeTextCell(t.product_category || ''),
      t.quantity ?? (t.bid_quantity || null),
      safeTextCell(t.unit_name || t.bid_unit_name || ''),
      safeTextCell(t.product_name || ''),
      safeTextCell(t.procurement_type || t.tender_type || ''),
      pub,
      dl,
      safeTextCell(t.submission_time || ''),
      dl ? { formula: `IF(L${r}="","",L${r}-TODAY())`, result: computeDaysLeft(t.submission_deadline) } : null,
      t.estimated_budget ?? null,
      safeTextCell(t.submitted_yn || ''),
      subDt,
      safeTextCell(t.bid_yn || (t.bid_status === 'Bided' ? 'Y' : '')),
      safeTextCell(t.muchulka || ''),
      safeTextCell(t.supplier_direct || ''),
      t.supplier_rate ?? null,
      safeTextCell(t.remarks || ''),
      safeTextCell(t.ns_status || ''),
      safeTextCell(t.sample_status || ''),
      safeTextCell(t.delivery_location || ''),
      safeTextCell(t.conditions || ''),
      safeTextCell(t.bg_status || ''),
      safeTextCell(t.bv_status || ''),
      safeTextCell(t.dispatch_status || ''),
    ]);
    applyZebraAndBorders(row, SUMMARY_29COL_COLUMNS.length, idx % 2 === 1);
    row.getCell(7).numFmt = '#,##0.##';
    row.getCell(11).numFmt = 'yyyy-mm-dd';
    row.getCell(12).numFmt = 'yyyy-mm-dd';
    row.getCell(14).numFmt = '0';
    row.getCell(15).numFmt = '#,##0.00';
    row.getCell(17).numFmt = 'yyyy-mm-dd';
    row.getCell(21).numFmt = '#,##0.00';
  });

  if (tenders.length > 0) {
    wsSum.addConditionalFormatting({
      ref: `N4:N${3 + tenders.length}`,
      rules: [
        { type: 'cellIs', operator: 'lessThan', priority: 1, formulae: [0], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFEE2E2' } }, font: { color: { argb: 'FF991B1B' }, bold: true } } },
        { type: 'cellIs', operator: 'between', priority: 2, formulae: [0, 7], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFEF3C7' } }, font: { color: { argb: 'FF92400E' }, bold: true } } },
      ],
    });
  }
  [
    5, 24, 38, 30, 15, 18, 12, 9, 22, 16, 15, 16, 14, 14, 16, 13, 14, 10, 14, 16, 14, 24, 14, 18, 22, 20, 14, 14, 16,
  ].forEach((w, i) => (wsSum.getColumn(i + 1).width = w));
  wsSum.autoFilter = `A3:${colLetter(SUMMARY_29COL_COLUMNS.length)}${Math.max(3, 3 + tenders.length)}`;

  // ---------------- SHEET 3: Tracking Working (Competitor Bidding Analysis) ----------------
  const wsTrack = wb.addWorksheet(BHI_SHEETS.TRACKING, {
    views: [{ state: 'frozen', xSplit: 5, ySplit: 4 }],
  });
  addBanner(
    wsTrack,
    `${settings.company_heading} — Tracking Working (Competitor Bidding Analysis)`,
    `Configurable VAT Rate in cell B3 | Evaluation Method: ${settings.default_evaluation_method === 'average_rate' ? 'Average Rate' : 'Lowest Price'} | Supports >4 line items in Yantra ERP`,
    TRACKING_31COL_COLUMNS.length
  );
  // Row 3 holds configurable VAT parameter cell B3 used by live formulas
  wsTrack.getCell('A3').value = 'VAT Rate:';
  wsTrack.getCell('A3').font = { bold: true, size: 10 };
  wsTrack.getCell('B3').value = vatDecimal;
  wsTrack.getCell('B3').numFmt = '0.0%';
  wsTrack.getCell('B3').font = { bold: true, size: 10, color: { argb: 'FF14532D' } };
  wsTrack.getCell('B3').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
  wsTrack.getCell('B3').border = THIN_BORDER;
  wsTrack.mergeCells('C3:K3');
  wsTrack.getCell('C3').value = `Exported: ${exportDateStr} | Note: Official evaluation Results are stored separately from ERP-calculated Ranks.`;
  wsTrack.getCell('C3').font = { italic: true, size: 9, color: { argb: 'FF475569' } };
  wsTrack.getRow(3).height = 20;

  styleHeaderRow(wsTrack.addRow([...TRACKING_31COL_COLUMNS]), TRACKING_31COL_COLUMNS.length);

  allQuotes.forEach((q, idx) => {
    const r = 5 + idx;
    const it = q.items || [];
    const i1 = it[0] || {};
    const i2 = it[1] || {};
    const i3 = it[2] || {};
    const i4 = it[3] || {};
    const exp = parseExcelDateObj(q.expiry_date);
    const amountFormula = `IFERROR((G${r}*H${r})+(K${r}*L${r})+(N${r}*O${r})+(Q${r}*R${r}),0)`;
    const row = wsTrack.addRow([
      idx + 1,
      safeTextCell(q.ifb_number || q.tender_name),
      exp,
      safeTextCell(i1.item_name || ''),
      safeTextCell(q.bidder_name),
      safeTextCell(q.unit_name || i1.unit_name || ''),
      i1.qty ?? (q.qty || 0),
      i1.rate ?? (q.rate || 0),
      { formula: `IFERROR(H${r}*(1+$B$3),0)`, result: Number(q.inc_vat_rate || 0) },
      safeTextCell(i2.item_name || ''),
      i2.qty ?? 0,
      i2.rate ?? 0,
      safeTextCell(i3.item_name || ''),
      i3.qty ?? 0,
      i3.rate ?? 0,
      safeTextCell(i4.item_name || ''),
      i4.qty ?? 0,
      i4.rate ?? 0,
      safeTextCell(q.verify_status || (q.is_complete ? 'Verified' : 'Incomplete')),
      { formula: amountFormula, result: Number(q.amount_excl_vat || 0) },
      { formula: `IFERROR(T${r}*$B$3,0)`, result: Number(q.vat_amount || 0) },
      { formula: `IFERROR(T${r}+U${r},0)`, result: Number(q.total_incl_vat || 0) },
      q.supplier_rate ?? null,
      q.billing_amt ?? null,
      q.calculated_rank ?? null,
      safeTextCell(q.group_label || ''),
      safeTextCell(q.official_result || ''),
      safeTextCell(q.tender_type || ''),
      safeTextCell(q.loi_loa_status || ''),
      safeTextCell(q.pg_status || ''),
      safeTextCell(q.quote_status || ''),
    ]);
    applyZebraAndBorders(row, TRACKING_31COL_COLUMNS.length, idx % 2 === 1);
    row.getCell(3).numFmt = 'yyyy-mm-dd';
    [7, 11, 14, 17].forEach((c) => (row.getCell(c).numFmt = '#,##0.##'));
    [8, 9, 12, 15, 18, 20, 21, 22, 23, 24].forEach((c) => (row.getCell(c).numFmt = '#,##0.00'));
    row.getCell(25).numFmt = '0';
  });

  if (allQuotes.length > 0) {
    wsTrack.addConditionalFormatting({
      ref: `AA5:AA${4 + allQuotes.length}`,
      rules: [
        { type: 'containsText', operator: 'containsText', text: 'Win', priority: 1, style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFDCFCE7' } }, font: { color: { argb: 'FF166534' }, bold: true } } },
        { type: 'containsText', operator: 'containsText', text: 'Won', priority: 2, style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFDCFCE7' } }, font: { color: { argb: 'FF166534' }, bold: true } } },
        { type: 'containsText', operator: 'containsText', text: 'Lose', priority: 3, style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFEE2E2' } }, font: { color: { argb: 'FF991B1B' }, bold: true } } },
        { type: 'containsText', operator: 'containsText', text: 'Lost', priority: 4, style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFEE2E2' } }, font: { color: { argb: 'FF991B1B' }, bold: true } } },
      ],
    });
  }
  [
    5, 24, 14, 22, 28, 9, 10, 12, 12, 16, 9, 11, 16, 9, 11, 16, 9, 11, 12, 14, 13, 15, 13, 14, 8, 12, 12, 12, 14, 12, 14,
  ].forEach((w, i) => (wsTrack.getColumn(i + 1).width = w));
  wsTrack.autoFilter = `A4:${colLetter(TRACKING_31COL_COLUMNS.length)}${Math.max(4, 4 + allQuotes.length)}`;

  // ---------------- SHEET 4: Bid Rates (ERP-Calculated Summary) ----------------
  const wsRates = wb.addWorksheet(BHI_SHEETS.BID_RATES, { views: [{ state: 'frozen', ySplit: 3 }] });
  addBanner(wsRates, `${settings.company_heading} — Bid Rates Summary`, `FY ${fy} | Average of Rate (excl. VAT, valid complete quotes only)`, 4);
  styleHeaderRow(wsRates.addRow([...BID_RATES_COLUMNS]), 4);

  const validQuotes = allQuotes.filter((q) => Number(q.include_in_calc) === 1 && Number(q.is_complete) === 1);
  const rateGroups = new Map<string, { tender: string; bidder: string; status: string; rates: number[] }>();
  for (const q of validQuotes) {
    const tenderLabel = String(q.ifb_number || q.tender_name);
    const key = `${tenderLabel}||${q.bidder_name}||${q.quote_status}`;
    if (!rateGroups.has(key)) {
      rateGroups.set(key, { tender: tenderLabel, bidder: q.bidder_name, status: q.quote_status, rates: [] });
    }
    rateGroups.get(key)!.rates.push(Number(q.rate || 0));
  }
  Array.from(rateGroups.values()).forEach((g, idx) => {
    const avg = g.rates.length > 0 ? g.rates.reduce((a, b) => a + b, 0) / g.rates.length : 0;
    const row = wsRates.addRow([safeTextCell(g.tender), safeTextCell(g.bidder), safeTextCell(g.status), Number(avg.toFixed(4))]);
    applyZebraAndBorders(row, 4, idx % 2 === 1);
    row.getCell(4).numFmt = '#,##0.00';
  });
  [34, 32, 16, 18].forEach((w, i) => (wsRates.getColumn(i + 1).width = w));
  wsRates.autoFilter = `A3:D${Math.max(3, 3 + rateGroups.size)}`;

  // ---------------- SHEET 5: Sheet1 (2) (Bidder Status Summary) ----------------
  const wsBStat = wb.addWorksheet(BHI_SHEETS.BIDDER_STATUS, { views: [{ state: 'frozen', ySplit: 3 }] });
  addBanner(wsBStat, `${settings.company_heading} — Bidder Status Summary`, `FY ${fy} | Sum of quoted rates by bidder and status`, 3);
  styleHeaderRow(wsBStat.addRow([...BIDDER_STATUS_COLUMNS]), 3);

  const bGroups = new Map<string, { bidder: string; status: string; sumRate: number }>();
  for (const q of validQuotes) {
    const key = `${q.bidder_name}||${q.quote_status}`;
    if (!bGroups.has(key)) bGroups.set(key, { bidder: q.bidder_name, status: q.quote_status, sumRate: 0 });
    bGroups.get(key)!.sumRate += Number(q.rate || 0);
  }
  Array.from(bGroups.values()).forEach((g, idx) => {
    const row = wsBStat.addRow([safeTextCell(g.bidder), safeTextCell(g.status), Number(g.sumRate.toFixed(2))]);
    applyZebraAndBorders(row, 3, idx % 2 === 1);
    row.getCell(3).numFmt = '#,##0.00';
  });
  [36, 18, 18].forEach((w, i) => (wsBStat.getColumn(i + 1).width = w));
  wsBStat.autoFilter = `A3:C${Math.max(3, 3 + bGroups.size)}`;

  // ---------------- SHEET 6: Sheet1 (Tender-wise Bidder Summary) ----------------
  const wsTSum = wb.addWorksheet(BHI_SHEETS.TENDER_SUMMARY, { views: [{ state: 'frozen', ySplit: 3 }] });
  addBanner(wsTSum, `${settings.company_heading} — Tender-wise Bidder Summary`, `FY ${fy} | Average of Rate & Sum of Total (incl. VAT)`, 4);
  styleHeaderRow(wsTSum.addRow([...TENDER_SUMMARY_COLUMNS]), 4);

  const tGroups = new Map<string, { status: string; tender: string; rates: number[]; sumTotal: number }>();
  for (const q of validQuotes) {
    const tenderLabel = String(q.ifb_number || q.tender_name);
    const key = `${q.quote_status}||${tenderLabel}`;
    if (!tGroups.has(key)) tGroups.set(key, { status: q.quote_status, tender: tenderLabel, rates: [], sumTotal: 0 });
    const g = tGroups.get(key)!;
    g.rates.push(Number(q.rate || 0));
    g.sumTotal += Number(q.total_incl_vat || 0);
  }
  Array.from(tGroups.values()).forEach((g, idx) => {
    const avg = g.rates.length > 0 ? g.rates.reduce((a, b) => a + b, 0) / g.rates.length : 0;
    const row = wsTSum.addRow([safeTextCell(g.status), safeTextCell(g.tender), Number(avg.toFixed(4)), Number(g.sumTotal.toFixed(2))]);
    applyZebraAndBorders(row, 4, idx % 2 === 1);
    row.getCell(3).numFmt = '#,##0.00';
    row.getCell(4).numFmt = '#,##0.00';
  });
  [18, 36, 18, 20].forEach((w, i) => (wsTSum.getColumn(i + 1).width = w));
  wsTSum.autoFilter = `A3:D${Math.max(3, 3 + tGroups.size)}`;

  const arrBuf = await wb.xlsx.writeBuffer();
  const buffer = Buffer.from(arrBuf);
  const fyTag = fy.replace(/[^a-zA-Z0-9-]/g, '_');
  const fileName = blankOnly
    ? `BHI_Tender_Tracking_${fyTag}_Blank_Template.xlsx`
    : `BHI_Tender_Tracking_${fyTag}_${exportDateStr}.xlsx`;

  if (!blankOnly) {
    getDb()
      .prepare(
        `INSERT INTO excel_export_jobs (id, export_format, fiscal_year, filters_json, file_name, records_exported, quotes_exported, status, exported_by, exported_by_name)
         VALUES (?, 'BHI_6SHEET', ?, ?, ?, ?, ?, 'SUCCESS', ?, ?)`
      )
      .run(
        crypto.randomUUID(),
        fy,
        JSON.stringify(filters),
        fileName,
        tenders.length,
        allQuotes.length,
        user.id,
        user.fullName || user.username
      );
    recordSyncLog({
      direction: 'ERP_TO_EXCEL',
      actionLabel: `Exported BHI 6-Sheet Workbook (${fileName})`,
      status: 'SUCCESS',
      recordsAffected: tenders.length + allQuotes.length,
      details: `${tenders.length} tender(s), ${allQuotes.length} competitor quote(s)`,
      user,
    });
  }

  return { buffer, fileName, recordCount: tenders.length, quotesCount: allQuotes.length };
}

// ==================== HISTORY & REPORTS ====================

export function listExcelImportJobs(limit = 40) {
  return getDb()
    .prepare(
      `SELECT id, job_code, file_name, detected_format, sheets_json, status, total_rows,
              new_count, updated_count, unchanged_count, duplicate_count, invalid_count,
              manual_review_count, quote_new_count, quote_updated_count, warnings_json,
              imported_by_name, created_at, committed_at, rolled_back_at, rolled_back_by,
              CASE WHEN rollback_snapshot_json IS NOT NULL THEN 1 ELSE 0 END AS can_rollback
       FROM excel_import_jobs
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(Math.max(1, Math.min(200, limit)))
    .map((r: any) => ({
      ...r,
      sheets: JSON.parse(r.sheets_json || '[]'),
      warnings: JSON.parse(r.warnings_json || '[]'),
    }));
}

export function getExcelImportJobDetail(jobId: string) {
  const db = getDb();
  const job = db
    .prepare(
      `SELECT id, job_code, file_name, detected_format, sheets_json, status, total_rows,
              new_count, updated_count, unchanged_count, duplicate_count, invalid_count,
              manual_review_count, quote_new_count, quote_updated_count, warnings_json,
              imported_by_name, created_at, committed_at, rolled_back_at, rolled_back_by
       FROM excel_import_jobs WHERE id = ?`
    )
    .get(jobId) as Record<string, any> | undefined;
  if (!job) throw new NotFoundError('Import job not found');
  const changes = db
    .prepare('SELECT * FROM excel_import_changes WHERE job_id = ? ORDER BY sheet_name, row_number')
    .all(jobId)
    .map((c: any) => ({
      ...c,
      changes: JSON.parse(c.changes_json || '[]'),
      issues: JSON.parse(c.issues_json || '[]'),
      rawRow: JSON.parse(c.raw_row_json || '{}'),
    }));
  return {
    ...job,
    sheets: JSON.parse(job.sheets_json || '[]'),
    warnings: JSON.parse(job.warnings_json || '[]'),
    changes,
  };
}

export function listExcelExportJobs(limit = 40) {
  return getDb()
    .prepare('SELECT * FROM excel_export_jobs ORDER BY created_at DESC LIMIT ?')
    .all(Math.max(1, Math.min(200, limit)));
}

export function listExcelSyncLogs(limit = 60) {
  return getDb()
    .prepare('SELECT * FROM excel_sync_logs ORDER BY created_at DESC LIMIT ?')
    .all(Math.max(1, Math.min(200, limit)));
}

export function listExchangeHistory(limit = 40) {
  return {
    exports: listExcelExportJobs(limit),
    imports: listExcelImportJobs(limit),
  };
}

export function updateTenderVerificationStatus(
  tenderId: string,
  verificationStatus: 'Unverified' | 'Verified' | 'Needs Review',
  user: AuthUser
) {
  const db = getDb();
  const existing = db.prepare('SELECT id, tender_number FROM tenders WHERE id = ?').get(tenderId) as
    | { id: string; tender_number: string }
    | undefined;
  if (!existing) throw new NotFoundError('Tender not found');

  db.prepare("UPDATE tenders SET verification_status = ?, updated_at = datetime('now') WHERE id = ?").run(
    verificationStatus,
    tenderId
  );
  db.prepare(
    `INSERT INTO audit_logs (id, user_id, username, action, module, entity_id, details)
     VALUES (?, ?, ?, 'VERIFY_TENDER', 'TENDER_EXCEL', ?, ?)`
  ).run(
    crypto.randomUUID(),
    user.id,
    user.username,
    tenderId,
    `${existing.tender_number} verification status set to ${verificationStatus}`
  );
  return { id: tenderId, tenderNumber: existing.tender_number, verificationStatus };
}

export function generateInModuleTenderReport(
  reportKey: string,
  filters: {
    dateFrom?: string;
    dateTo?: string;
    category?: string;
    province?: string;
    district?: string;
    organization?: string;
    verificationStatus?: string;
  }
) {
  const db = getDb();
  const meta = IN_MODULE_REPORTS.find((r) => r.key === reportKey);
  if (!meta) throw new NotFoundError(`Unknown report key: ${reportKey}`);

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filters.dateFrom) {
    clauses.push('t.publication_date >= ?');
    params.push(filters.dateFrom);
  }
  if (filters.dateTo) {
    clauses.push('t.publication_date <= ?');
    params.push(filters.dateTo);
  }
  if (filters.category) {
    clauses.push('t.product_category = ?');
    params.push(filters.category);
  }
  if (filters.province) {
    clauses.push('t.province LIKE ?');
    params.push(`%${filters.province}%`);
  }
  if (filters.district) {
    clauses.push('t.district LIKE ?');
    params.push(`%${filters.district}%`);
  }
  if (filters.organization) {
    clauses.push('t.organization_name LIKE ?');
    params.push(`%${filters.organization}%`);
  }
  if (filters.verificationStatus) {
    clauses.push('t.verification_status = ?');
    params.push(filters.verificationStatus);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

  if (reportKey === 'complete-register') {
    const rows = db
      .prepare(
        `SELECT t.tender_number, t.ifb_number, t.tender_name, t.organization_name,
                t.province, t.district, t.product_category, t.quantity, t.unit_name,
                t.procurement_type, t.publication_date, t.submission_deadline,
                t.estimated_budget, t.bid_security_amount, t.submitted_yn, t.bid_yn,
                t.sample_status, t.delivery_location, t.verification_status, t.lifecycle_status AS status
         FROM tenders t ${where}
         ORDER BY t.publication_date DESC`
      )
      .all(...params);
    return { key: meta.key, title: meta.title, rows };
  }

  if (reportKey === 'monthly-publication') {
    const rows = db
      .prepare(
        `SELECT SUBSTR(t.publication_date, 1, 7) AS month,
                COUNT(*) AS tender_count,
                COALESCE(SUM(t.estimated_budget), 0) AS total_budget
         FROM tenders t ${where}
         GROUP BY SUBSTR(t.publication_date, 1, 7)
         ORDER BY month DESC`
      )
      .all(...params);
    return { key: meta.key, title: meta.title, rows };
  }

  if (reportKey === 'procurement-entity') {
    const rows = db
      .prepare(
        `SELECT t.organization_name AS public_entity,
                COUNT(*) AS tender_count,
                COALESCE(SUM(t.estimated_budget), 0) AS total_budget,
                SUM(CASE WHEN t.tender_result = 'Win' THEN 1 ELSE 0 END) AS won_count
         FROM tenders t ${where}
         GROUP BY t.organization_name
         ORDER BY tender_count DESC, total_budget DESC`
      )
      .all(...params);
    return { key: meta.key, title: meta.title, rows };
  }

  if (reportKey === 'category-wise') {
    const rows = db
      .prepare(
        `SELECT COALESCE(NULLIF(t.product_category, ''), 'Others') AS category,
                COUNT(*) AS tender_count,
                COALESCE(SUM(t.estimated_budget), 0) AS total_budget,
                COALESCE(SUM(t.quantity), 0) AS total_quantity
         FROM tenders t ${where}
         GROUP BY COALESCE(NULLIF(t.product_category, ''), 'Others')
         ORDER BY tender_count DESC`
      )
      .all(...params);
    return { key: meta.key, title: meta.title, rows };
  }

  if (reportKey === 'province-district') {
    const rows = db
      .prepare(
        `SELECT COALESCE(NULLIF(t.province, ''), 'Unspecified') || ' / ' || COALESCE(NULLIF(t.district, ''), 'Unspecified') AS province_district,
                COUNT(*) AS tender_count,
                COALESCE(SUM(t.estimated_budget), 0) AS total_budget
         FROM tenders t ${where}
         GROUP BY province_district
         ORDER BY tender_count DESC`
      )
      .all(...params);
    return { key: meta.key, title: meta.title, rows };
  }

  if (reportKey === 'deadline-report') {
    const rows = db
      .prepare(
        `SELECT t.tender_number, t.ifb_number, t.tender_name, t.organization_name,
                t.product_category, t.submission_deadline, t.submission_time,
                CAST(julianday(t.submission_deadline) - julianday(date('now')) AS INTEGER) AS days_left,
                CASE
                  WHEN julianday(t.submission_deadline) < julianday(date('now')) THEN 'Overdue'
                  WHEN julianday(t.submission_deadline) - julianday(date('now')) <= 7 THEN 'Critical'
                  WHEN julianday(t.submission_deadline) - julianday(date('now')) <= 30 THEN 'Upcoming'
                  ELSE 'Open'
                END AS urgency,
                t.verification_status
         FROM tenders t ${where}
         ORDER BY t.submission_deadline ASC`
      )
      .all(...params);
    return { key: meta.key, title: meta.title, rows };
  }

  if (reportKey === 'amendment-report') {
    const rows = db
      .prepare(
        `SELECT a.amendment_number, t.tender_number, t.ifb_number, t.tender_name,
                a.amendment_type, a.previous_deadline, a.new_deadline,
                a.description, a.published_date
         FROM tender_amendments a
         JOIN tenders t ON t.id = a.tender_id
         ORDER BY a.created_at DESC`
      )
      .all();
    return { key: meta.key, title: meta.title, rows };
  }

  if (reportKey === 'estimated-budget') {
    const rows = db
      .prepare(
        `SELECT t.tender_number, t.ifb_number, t.tender_name, t.organization_name,
                t.product_category, t.province, t.estimated_budget, t.bid_security_amount,
                t.verification_status
         FROM tenders t ${where}
         ORDER BY COALESCE(t.estimated_budget, 0) DESC`
      )
      .all(...params);
    return { key: meta.key, title: meta.title, rows };
  }

  // data-import-report
  const rows = db
    .prepare(
      `SELECT job_code AS batch_code, file_name, detected_format, status, total_rows,
              new_count, updated_count, duplicate_count, invalid_count, manual_review_count,
              quote_new_count, quote_updated_count, imported_by_name,
              COALESCE(committed_at, created_at) AS run_date
       FROM excel_import_jobs
       ORDER BY created_at DESC`
    )
    .all();
  return { key: meta.key, title: meta.title, rows };
}
