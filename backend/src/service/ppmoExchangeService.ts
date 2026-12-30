import crypto from 'crypto';
import * as XLSX from 'xlsx';
import {
  detectTenderItemCategory,
  getDb,
  normalizeTenderType,
  withTransaction,
} from '../../../database/db.ts';
import { getPpmoApiKey } from '../config/env.ts';
import { BadRequestError, NotFoundError } from '../exception/AppError.ts';
import { logAudit, nextDocNumber } from '../util/sequence.ts';
import type { AuthUser } from '../security/auth.ts';
import {
  PPMO_CONNECTOR_ADAPTERS,
  deriveNepalFiscalYear,
  evaluateTenderEligibility,
  loadCompanyProfile,
  parseRawNoticesText,
  resolveConnectorStatus,
  sanitizeExternalUrl,
  type NormalizedNotice,
} from './ppmoSyncService.ts';

export const PPMO_TEMPLATE_SHEET_NAME = 'PPMO_Tenders';

/**
 * Exact standardized Yantra Excel template columns matching the user's template screenshot.
 */
export const PPMO_TEMPLATE_COLUMNS = [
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

export type TemplateFieldKey =
  | 'ifbNo'
  | 'projectTitle'
  | 'publicEntityName'
  | 'address'
  | 'procurementCategory'
  | 'quantity'
  | 'units'
  | 'procurementType'
  | 'noticePublishedDate'
  | 'deadline'
  | 'estimatedBudget'
  | 'bidSecurity'
  | 'sampleStatus'
  | 'deliveryLocation'
  | 'officialSourceUrl';

export interface TemplateTenderRecord {
  ifbNo: string;
  projectTitle: string;
  publicEntityName: string;
  address: string;
  district: string;
  province: string;
  procurementCategory: string;
  detectedCategory: string;
  quantity: number | null;
  units: string;
  procurementType: string;
  noticePublishedDate: string;
  deadline: string;
  estimatedBudget: number | null;
  bidSecurity: number | null;
  sampleStatus: string;
  deliveryLocation: string;
  officialSourceUrl: string;
  rawRow: Record<string, unknown>;
}

export type PreviewClassification = 'NEW' | 'AMENDED' | 'UPDATED' | 'DUPLICATE' | 'INVALID';

export interface AnalyzedRowPreview {
  rowNumber: number;
  classification: PreviewClassification;
  ifbNo: string;
  projectTitle: string;
  publicEntityName: string;
  address: string;
  district: string;
  province: string;
  procurementCategory: string;
  detectedCategory: string;
  quantity: number | null;
  units: string;
  procurementType: string;
  noticePublishedDate: string;
  deadline: string;
  estimatedBudget: number | null;
  bidSecurity: number | null;
  sampleStatus: string;
  deliveryLocation: string;
  officialSourceUrl: string;
  existingTenderId: string | null;
  existingTenderNumber: string | null;
  changes: string[];
  issues: string[];
  rawRow: Record<string, unknown>;
}

const NEPAL_PROVINCES = [
  'Koshi',
  'Madhesh',
  'Bagmati',
  'Gandaki',
  'Lumbini',
  'Karnali',
  'Sudurpashchim',
];

const HEADER_ALIASES: Record<TemplateFieldKey, string[]> = {
  ifbNo: [
    'ifbrfpeoipqno',
    'tenderidifbrfpeoipqno',
    'tenderid',
    'ifbnumber',
    'ifbno',
    'ifb',
    'rfpno',
    'eoino',
    'pqno',
    'govttenderid',
    'tenderno',
    'contractid',
    'noticeid',
  ],
  projectTitle: [
    'projecttitle',
    'title',
    'tendername',
    'projectname',
    'tendertitle',
    'description',
    'workdescription',
    'subject',
  ],
  publicEntityName: [
    'publicentityname',
    'publicentity',
    'procuringentity',
    'procuringentityname',
    'organizationname',
    'organization',
    'entityname',
    'office',
    'buyer',
  ],
  address: [
    'address',
    'addressdistrictprovince',
    'location',
    'districtprovince',
    'entityaddress',
  ],
  procurementCategory: [
    'procurementcategory',
    'itemcategory',
    'productcategory',
    'category',
  ],
  quantity: [
    'quantity',
    'quantitiy', // accommodates screenshot spelling
    'qty',
    'totalquantity',
    'totalqty',
  ],
  units: [
    'units',
    'unit',
    'uom',
    'unitname',
  ],
  procurementType: [
    'procurementtype',
    'method',
    'procurementmethod',
    'contracttype',
    'tendertype',
    'biddingtype',
  ],
  noticePublishedDate: [
    'noticepublisheddate',
    'noticedpublisheddate',
    'publisheddate',
    'publicationdate',
    'pubdate',
    'noticedate',
    'datepublished',
  ],
  deadline: [
    'deadline',
    'submissiondeadline',
    'lastsubmissiondate',
    'closingdate',
    'biddeadline',
    'duedate',
  ],
  estimatedBudget: [
    'estimatedbudget',
    'estimatedcost',
    'budget',
    'estimate',
    'costestimate',
    'estimatedamount',
  ],
  bidSecurity: [
    'bidsecurity',
    'bidsecurityamount',
    'bidbond',
    'earnestmoney',
  ],
  sampleStatus: [
    'samplestatus',
    'sample',
    'samplerequired',
    'samplesubmission',
  ],
  deliveryLocation: [
    'deliverylocation',
    'deliveryaddress',
    'deliveryplace',
    'supplylocation',
    'destination',
  ],
  officialSourceUrl: [
    'officialsourceurl',
    'sourceurl',
    'officialurl',
    'ppmourl',
    'url',
    'link',
    'portalurl',
    'noticeurl',
  ],
};

function normHeader(h: string): string {
  return String(h || '')
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Neutralizes spreadsheet formula injection for untrusted string cells.
 */
function safeExcelCell(val: unknown): string | number {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'number') return Number.isFinite(val) ? val : '';
  const s = String(val).trim();
  if (!s) return '';
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function parseExcelDate(val: unknown): { iso: string; valid: boolean; raw: string } {
  if (val === null || val === undefined || String(val).trim() === '') {
    return { iso: '', valid: true, raw: '' };
  }
  if (typeof val === 'number' && val > 20000 && val < 90000) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return {
        iso: `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`,
        valid: true,
        raw: String(val),
      };
    }
  }
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return { iso: val.toISOString().slice(0, 10), valid: true, raw: val.toISOString() };
  }
  const s = String(val).trim();
  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return {
        iso: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        valid: true,
        raw: s,
      };
    }
  }
  // M/D/YYYY or D/M/YYYY (matches screenshot's 2/20/2026 & 3/15/2026!)
  const slashMatch = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    const y = Number(slashMatch[3]);
    let month = a;
    let day = b;
    if (a > 12 && b <= 12) {
      day = a;
      month = b;
    } else if (b > 12 && a <= 12) {
      month = a;
      day = b;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        iso: `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        valid: true,
        raw: s,
      };
    }
  }
  const dt = new Date(s);
  if (!Number.isNaN(dt.getTime())) {
    return { iso: dt.toISOString().slice(0, 10), valid: true, raw: s };
  }
  return { iso: '', valid: false, raw: s };
}

function parseOptionalNumber(val: unknown): { num: number | null; valid: boolean; raw: string } {
  if (val === null || val === undefined || String(val).trim() === '') {
    return { num: null, valid: true, raw: '' };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val < 0) return { num: null, valid: false, raw: String(val) };
    return { num: Number(val.toFixed(4)), valid: true, raw: String(val) };
  }
  const raw = String(val).trim();
  const cleaned = raw.replace(/^(npr|rs\.?|usd|inr)\s*/i, '').replace(/,/g, '').trim();
  if (!cleaned) return { num: null, valid: true, raw };
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) {
    return { num: null, valid: false, raw };
  }
  return { num: Number(n.toFixed(4)), valid: true, raw };
}

function splitAddress(addressRaw: string): { district: string; province: string } {
  const clean = addressRaw.trim();
  if (!clean) return { district: '', province: '' };
  let province = '';
  for (const p of NEPAL_PROVINCES) {
    if (new RegExp(`\\b${p}\\b`, 'i').test(clean)) {
      province = `${p} Province`;
      break;
    }
  }
  const parts = clean.split(',').map((s) => s.trim()).filter(Boolean);
  const district =
    parts.find((p) => !/province/i.test(p)) || parts[0] || '';
  return { district, province };
}

function mapRawRowToTemplateRecord(raw: Record<string, unknown>, headerMap: Map<string, TemplateFieldKey>): TemplateTenderRecord {
  const read = (field: TemplateFieldKey): unknown => {
    for (const [colName, fKey] of headerMap.entries()) {
      if (fKey === field && raw[colName] !== undefined && raw[colName] !== null && String(raw[colName]).trim() !== '') {
        return raw[colName];
      }
    }
    return '';
  };

  const ifbNo = String(read('ifbNo') || '').trim();
  const projectTitle = String(read('projectTitle') || '').trim();
  const publicEntityName = String(read('publicEntityName') || '').trim();
  const address = String(read('address') || '').trim();
  const { district, province } = splitAddress(address);
  const procurementCategory = String(read('procurementCategory') || '').trim();
  const detectedCategory = detectTenderItemCategory(`${projectTitle} ${procurementCategory}`);
  const qtyParsed = parseOptionalNumber(read('quantity'));
  const units = String(read('units') || '').trim();
  const procurementType = String(read('procurementType') || '').trim();
  const pubDate = parseExcelDate(read('noticePublishedDate'));
  const deadline = parseExcelDate(read('deadline'));
  const budgetParsed = parseOptionalNumber(read('estimatedBudget'));
  const securityParsed = parseOptionalNumber(read('bidSecurity'));
  const sampleStatus = String(read('sampleStatus') || '').trim();
  const deliveryLocation = String(read('deliveryLocation') || '').trim();
  const rawUrl = String(read('officialSourceUrl') || '').trim();
  const safeUrl = rawUrl ? sanitizeExternalUrl(rawUrl) || '' : '';

  return {
    ifbNo,
    projectTitle,
    publicEntityName,
    address,
    district,
    province,
    procurementCategory: procurementCategory || detectedCategory,
    detectedCategory,
    quantity: qtyParsed.num,
    units,
    procurementType,
    noticePublishedDate: pubDate.iso,
    deadline: deadline.iso,
    estimatedBudget: budgetParsed.num,
    bidSecurity: securityParsed.num,
    sampleStatus,
    deliveryLocation,
    officialSourceUrl: safeUrl,
    rawRow: raw,
  };
}

/**
 * Generates a standardized Yantra Excel workbook matching the attached screenshot layout.
 */
export function buildTemplateWorkbookBuffer(records: Array<{
  ifbNo: string;
  projectTitle: string;
  publicEntityName: string;
  address: string;
  procurementCategory: string;
  quantity?: number | null;
  units?: string;
  procurementType?: string;
  noticePublishedDate?: string;
  deadline?: string;
  estimatedBudget?: number | null;
  bidSecurity?: number | null;
  sampleStatus?: string;
  deliveryLocation?: string;
  officialSourceUrl?: string;
}>): Buffer {
  const aoa: Array<Array<string | number>> = [
    [...PPMO_TEMPLATE_COLUMNS],
    ...records.map((r, idx) => [
      idx + 1,
      safeExcelCell(r.ifbNo),
      safeExcelCell(r.projectTitle),
      safeExcelCell(r.publicEntityName),
      safeExcelCell(r.address),
      safeExcelCell(r.procurementCategory),
      r.quantity !== null && r.quantity !== undefined && Number.isFinite(Number(r.quantity))
        ? Number(r.quantity)
        : '',
      safeExcelCell(r.units),
      safeExcelCell(r.procurementType),
      safeExcelCell(r.noticePublishedDate),
      safeExcelCell(r.deadline),
      r.estimatedBudget !== null && r.estimatedBudget !== undefined && Number.isFinite(Number(r.estimatedBudget))
        ? Number(r.estimatedBudget)
        : '',
      r.bidSecurity !== null && r.bidSecurity !== undefined && Number.isFinite(Number(r.bidSecurity))
        ? Number(r.bidSecurity)
        : '',
      safeExcelCell(r.sampleStatus),
      safeExcelCell(r.deliveryLocation),
      safeExcelCell(r.officialSourceUrl),
    ]),
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 5 },  // SN
    { wch: 28 }, // IFB / RFP / EOI / PQ No.
    { wch: 48 }, // Project Title
    { wch: 36 }, // Public Entity Name
    { wch: 24 }, // Address
    { wch: 22 }, // Procurement Category
    { wch: 12 }, // Quantity
    { wch: 10 }, // Units
    { wch: 16 }, // Procurement Type
    { wch: 18 }, // Notice Published Date
    { wch: 14 }, // Deadline
    { wch: 18 }, // Estimated Budget
    { wch: 15 }, // Bid Security
    { wch: 20 }, // Sample Status
    { wch: 30 }, // Delivery Location
    { wch: 38 }, // Official Source URL
  ];
  ws['!autofilter'] = {
    ref: `A1:P${Math.max(1, aoa.length)}`,
  };
  XLSX.utils.book_append_sheet(wb, ws, PPMO_TEMPLATE_SHEET_NAME);

  // Add a compact Instructions sheet so template users know exact field expectations
  const infoAoa = [
    ['Yantra ERP — Official PPMO / Bolpatra Tender Export Template'],
    ['Active Nepal e-GP Portal', 'https://bolpatra.gov.np (Regulated by https://ppmo.gov.np)'],
    ['Date Format', 'YYYY-MM-DD (M/D/YYYY is also accepted on upload)'],
    ['Monetary Format', 'Numeric NPR without commas or currency prefix'],
    ['Standard Categories', 'Sanitary Pads, Diapers, Gloves and Surgical, Others (auto-detected on upload)'],
    ['Official Source URL', 'Direct HTTPS link to the published tender notice on ppmo.gov.np or bolpatra.gov.np'],
    ['Important Note', 'Missing tenders in later exports are never auto-cancelled. Manually maintained bid/result/tracking data is never overwritten.'],
  ];
  const infoWs = XLSX.utils.aoa_to_sheet(infoAoa);
  infoWs['!cols'] = [{ wch: 28 }, { wch: 76 }];
  XLSX.utils.book_append_sheet(wb, infoWs, 'Template_Guide');

  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}

function recordExportHistory(entry: {
  exportType: 'PPMO_LIVE' | 'BLANK_TEMPLATE' | 'REGISTER_BACKUP';
  sourceName: string;
  sourceUrl?: string | null;
  status: 'SUCCESS' | 'NOT_CONFIGURED' | 'FAILED';
  recordsExported: number;
  fileName?: string | null;
  errorMessage?: string | null;
  user: AuthUser;
}): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO tender_export_history
     (id, export_type, source_name, source_url, status, records_exported, file_name, error_message, exported_by, exported_by_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    entry.exportType,
    entry.sourceName,
    entry.sourceUrl || null,
    entry.status,
    entry.recordsExported,
    entry.fileName || null,
    entry.errorMessage || null,
    entry.user.id,
    entry.user.fullName || entry.user.username
  );
}

/**
 * Attempts to retrieve public notices from the configured official PPMO/e-GP source
 * (with bounded pagination support up to 10 pages) and builds the standardized XLSX file.
 * NEVER fabricates records or labels an empty template as a successful live export.
 */
export async function exportPpmoDataToExcel(
  user: AuthUser,
  options?: { category?: string }
): Promise<{
  buffer: Buffer;
  fileName: string;
  recordCount: number;
  sourceName: string;
  sourceUrl: string;
}> {
  const db = getDb();
  const settings = db.prepare('SELECT * FROM tender_sync_settings WHERE id = 1').get() as
    | {
        ppmo_feed_url: string | null;
        api_key_header_name: string;
        authorized_feed_hosts: string;
        connector_mode?: string;
      }
    | undefined;

  const feedUrl = settings?.ppmo_feed_url?.trim() || '';
  if (!feedUrl) {
    const msg =
      'No authorized PPMO/e-GP feed URL is configured. Nepal\'s official portal (bolpatra.gov.np / ppmo.gov.np) does not expose an open unauthenticated REST API or public OCDS feed. Configure an authorized HTTPS feed URL under PPMO Sync & Logs (with optional PPMO_API_KEY if issued), or use "Download Blank Template" to prepare notices copied from bolpatra.gov.np and upload them.';
    recordExportHistory({
      exportType: 'PPMO_LIVE',
      sourceName: 'PUBLIC ACCESS / NOT CONFIGURED',
      sourceUrl: null,
      status: 'NOT_CONFIGURED',
      recordsExported: 0,
      errorMessage: msg,
      user,
    });
    const err = new Error(msg) as Error & { statusCode?: number; code?: string };
    err.statusCode = 503;
    err.code = 'PPMO_NOT_CONFIGURED';
    throw err;
  }

  const apiKeyConfigured = Boolean(getPpmoApiKey());
  const preferredMode = (settings?.connector_mode || 'AUTO').toUpperCase();
  const adapterKey: 'OFFICIAL_API' | 'PUBLIC_FEED' =
    preferredMode === 'PUBLIC_FEED'
      ? 'PUBLIC_FEED'
      : apiKeyConfigured
        ? 'OFFICIAL_API'
        : 'PUBLIC_FEED';
  const adapter = PPMO_CONNECTOR_ADAPTERS[adapterKey];

  const allNotices: NormalizedNotice[] = [];
  const seenIds = new Set<string>();
  const MAX_PAGES = 10;

  try {
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const pageUrl = new URL(feedUrl);
      if (page > 1) {
        pageUrl.searchParams.set('page', String(page));
      }
      if (options?.category?.trim() && options.category !== 'ALL') {
        pageUrl.searchParams.set('category', options.category.trim());
      }

      const text = await adapter.fetchText({
        url: pageUrl.toString(),
        allowedHostsCsv: settings?.authorized_feed_hosts || 'bolpatra.gov.np,ppmo.gov.np',
        headerName: settings?.api_key_header_name || 'Authorization',
      });

      const pageNotices = parseRawNoticesText(text);
      let newOnPage = 0;
      for (const n of pageNotices) {
        if (!seenIds.has(n.govtTenderId)) {
          seenIds.add(n.govtTenderId);
          allNotices.push(n);
          newOnPage += 1;
        }
      }

      // Stop if first page returned no pagination growth or no more records
      if (pageNotices.length === 0 || newOnPage === 0) break;
      // Only paginate automatically if feed signals more pages or returned a full typical page
      const looksPaginated = pageUrl.searchParams.has('page') || /"next"|rel=["']next["']|"totalPages"/i.test(text);
      if (!looksPaginated && pageNotices.length < 50) break;
    }
  } catch (err) {
    const message =
      err instanceof Error
        ? `Unable to connect to configured PPMO source: ${err.message}`
        : 'Unable to connect to configured PPMO source.';
    recordExportHistory({
      exportType: 'PPMO_LIVE',
      sourceName: adapter.label,
      sourceUrl: feedUrl,
      status: 'FAILED',
      recordsExported: 0,
      errorMessage: message,
      user,
    });
    const outErr = new Error(message) as Error & { statusCode?: number; code?: string };
    outErr.statusCode = err instanceof BadRequestError ? 400 : 502;
    outErr.code = 'PPMO_SOURCE_UNREACHABLE';
    throw outErr;
  }

  if (allNotices.length === 0) {
    const message =
      'Connected to the configured source, but 0 tender notices were returned. No empty file was labeled as a successful PPMO export.';
    recordExportHistory({
      exportType: 'PPMO_LIVE',
      sourceName: adapter.label,
      sourceUrl: feedUrl,
      status: 'FAILED',
      recordsExported: 0,
      errorMessage: message,
      user,
    });
    const outErr = new Error(message) as Error & { statusCode?: number; code?: string };
    outErr.statusCode = 404;
    outErr.code = 'PPMO_EMPTY_RESPONSE';
    throw outErr;
  }

  const mapped = allNotices.map((n) => {
    const raw = (n.rawPayload || {}) as Record<string, unknown>;
    const qty = parseOptionalNumber(raw.quantity ?? raw.qty).num;
    const units = String(raw.units ?? raw.unit ?? '').trim();
    const sampleStatus = String(raw.sample_status ?? raw.sampleStatus ?? '').trim();
    const deliveryLocation = String(raw.delivery_location ?? raw.deliveryLocation ?? '').trim();
    const bidSecurity = parseOptionalNumber(raw.bid_security ?? raw.bidSecurity ?? raw.bid_security_amount).num;
    const address =
      n.address || [n.district, n.province].filter(Boolean).join(', ') || '';
    return {
      ifbNo: n.ifbNumber || n.govtTenderId,
      projectTitle: n.title,
      publicEntityName: n.procuringEntity,
      address,
      procurementCategory: n.productCategory || n.procurementCategory || detectTenderItemCategory(n.title),
      quantity: qty,
      units,
      procurementType: n.procurementCategory || n.tenderType || '',
      noticePublishedDate: n.publicationDate || '',
      deadline: n.submissionDeadline || '',
      estimatedBudget: n.estimatedBudget ?? null,
      bidSecurity,
      sampleStatus,
      deliveryLocation,
      officialSourceUrl: n.sourceUrl || '',
    };
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  const fileName = `yantra_ppmo_export_${dateTag}.xlsx`;
  const buffer = buildTemplateWorkbookBuffer(mapped);

  recordExportHistory({
    exportType: 'PPMO_LIVE',
    sourceName: adapter.label,
    sourceUrl: feedUrl,
    status: 'SUCCESS',
    recordsExported: mapped.length,
    fileName,
    user,
  });

  logAudit(
    db,
    user.id,
    user.username,
    'EXPORT_PPMO_DATA',
    'TENDER',
    null,
    `Exported ${mapped.length} official tender record(s) from ${adapter.label} to ${fileName}`
  );

  return {
    buffer,
    fileName,
    recordCount: mapped.length,
    sourceName: adapter.label,
    sourceUrl: feedUrl,
  };
}

/**
 * Generates a blank standardized Yantra Excel template (clearly recorded as BLANK_TEMPLATE, never PPMO_LIVE).
 */
export function generateBlankTemplateWorkbook(user: AuthUser): { buffer: Buffer; fileName: string } {
  const fileName = 'yantra_ppmo_blank_template.xlsx';
  const buffer = buildTemplateWorkbookBuffer([]);
  recordExportHistory({
    exportType: 'BLANK_TEMPLATE',
    sourceName: 'Standard Blank Template',
    sourceUrl: 'https://bolpatra.gov.np',
    status: 'SUCCESS',
    recordsExported: 0,
    fileName,
    user,
  });
  return { buffer, fileName };
}

/**
 * Exports existing Tender Master database records in the exact Yantra Excel template format.
 */
export function exportExistingRegisterWorkbook(user: AuthUser): {
  buffer: Buffer;
  fileName: string;
  recordCount: number;
} {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT t.*, gr.product_details, gr.procurement_category
       FROM tenders t
       LEFT JOIN tender_govt_records gr ON gr.linked_tender_id = t.id
       ORDER BY t.publication_date DESC, t.created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const mapped = rows.map((r) => ({
    ifbNo: String(r.ifb_number || r.govt_tender_id || r.tender_number || ''),
    projectTitle: String(r.tender_name || ''),
    publicEntityName: String(r.organization_name || ''),
    address: String(
      r.address || [r.district, r.province].filter(Boolean).join(', ') || ''
    ),
    procurementCategory: String(r.product_category || r.procurement_category || 'Others'),
    quantity: r.quantity !== null && r.quantity !== undefined ? Number(r.quantity) : null,
    units: String(r.unit_name || ''),
    procurementType: String(r.procurement_type || r.tender_type || ''),
    noticePublishedDate: String(r.publication_date || ''),
    deadline: String(r.submission_deadline || ''),
    estimatedBudget:
      r.estimated_budget !== null && r.estimated_budget !== undefined
        ? Number(r.estimated_budget)
        : null,
    bidSecurity:
      r.bid_security_amount !== null && r.bid_security_amount !== undefined && Number(r.bid_security_amount) > 0
        ? Number(r.bid_security_amount)
        : null,
    sampleStatus: String(r.sample_status || ''),
    deliveryLocation: String(r.delivery_location || ''),
    officialSourceUrl: String(r.source_url || ''),
  }));

  const dateTag = new Date().toISOString().slice(0, 10);
  const fileName = `yantra_tender_register_${dateTag}.xlsx`;
  const buffer = buildTemplateWorkbookBuffer(mapped);

  recordExportHistory({
    exportType: 'REGISTER_BACKUP',
    sourceName: 'Yantra Tender Master Database',
    sourceUrl: null,
    status: 'SUCCESS',
    recordsExported: mapped.length,
    fileName,
    user,
  });

  return { buffer, fileName, recordCount: mapped.length };
}

/**
 * Parses an uploaded Excel (.xlsx / .xls) or CSV file against the predefined Yantra template,
 * validates rows, detects new / amended / updated / duplicate / invalid rows, and stores a
 * preview batch for authorized confirmation before modifying the Tender Master Database.
 */
export function analyzeUploadedWorkbook(
  buffer: Buffer,
  originalName: string,
  user: AuthUser
) {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  } catch {
    throw new BadRequestError('Unable to read the uploaded spreadsheet. Please upload a valid .xlsx, .xls, or .csv file.');
  }

  const sheetName =
    wb.SheetNames.find((n) => n.toLowerCase().includes('ppmo') || n.toLowerCase().includes('tender')) ||
    wb.SheetNames[0];
  if (!sheetName) {
    throw new BadRequestError('The uploaded workbook contains no worksheets.');
  }

  const ws = wb.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<Array<unknown>>(ws, {
    header: 1,
    defval: '',
    blankrows: false,
  });

  if (matrix.length < 2) {
    throw new BadRequestError('The uploaded sheet is empty or has no data rows beneath the header row.');
  }

  // Locate header row (handles optional title row above column headers)
  let headerRowIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < Math.min(5, matrix.length); i += 1) {
    const cells = matrix[i].map((c) => normHeader(String(c || '')));
    let score = 0;
    for (const c of cells) {
      if (!c) continue;
      for (const aliases of Object.values(HEADER_ALIASES)) {
        if (aliases.includes(c)) {
          score += 1;
          break;
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      headerRowIdx = i;
    }
  }

  if (bestScore < 2) {
    throw new BadRequestError(
      'Column headers do not match the Yantra PPMO Excel template. Please use the standardized template containing IFB / RFP / EOI / PQ No., Project Title, and Public Entity Name.'
    );
  }

  const rawHeaders = matrix[headerRowIdx].map((h) => String(h || '').replace(/^\uFEFF/, '').trim());
  const headerMap = new Map<string, TemplateFieldKey>();
  const matchedFields = new Set<TemplateFieldKey>();

  rawHeaders.forEach((h) => {
    const n = normHeader(h);
    if (!n || n === 'sn' || n === 'sno' || n === 'serial') return;
    for (const [field, aliases] of Object.entries(HEADER_ALIASES) as Array<[TemplateFieldKey, string[]]>) {
      if (aliases.includes(n)) {
        headerMap.set(h, field);
        matchedFields.add(field);
        break;
      }
    }
  });

  const warnings: string[] = [];
  if (!matchedFields.has('ifbNo')) {
    throw new BadRequestError('Missing required column: "IFB / RFP / EOI / PQ No."');
  }
  if (!matchedFields.has('projectTitle')) {
    throw new BadRequestError('Missing required column: "Project Title"');
  }
  if (!matchedFields.has('publicEntityName')) {
    warnings.push('Column "Public Entity Name" not found; empty entities will be flagged.');
  }

  const missingOptional = [
    ['address', 'Address'],
    ['procurementCategory', 'Procurement Category'],
    ['quantity', 'Quantity'],
    ['units', 'Units'],
    ['procurementType', 'Procurement Type'],
    ['noticePublishedDate', 'Notice Published Date'],
    ['deadline', 'Deadline'],
    ['estimatedBudget', 'Estimated Budget'],
    ['bidSecurity', 'Bid Security'],
    ['sampleStatus', 'Sample Status'],
    ['deliveryLocation', 'Delivery Location'],
    ['officialSourceUrl', 'Official Source URL'],
  ].filter(([k]) => !matchedFields.has(k as TemplateFieldKey));

  if (missingOptional.length > 0) {
    warnings.push(`Optional columns not present in file: ${missingOptional.map((m) => m[1]).join(', ')}.`);
  }

  const db = getDb();
  const existingRows = db
    .prepare(
      `SELECT t.id, t.tender_number, t.ifb_number, t.govt_tender_id, t.tender_name, t.organization_name,
              t.address, t.district, t.province, t.product_category, t.quantity, t.unit_name,
              t.procurement_type, t.publication_date, t.submission_deadline, t.estimated_budget,
              t.bid_security_amount, t.sample_status, t.delivery_location, t.source_url
       FROM tenders t`
    )
    .all() as Array<Record<string, unknown>>;

  const existingByIfb = new Map<string, Record<string, unknown>>();
  for (const r of existingRows) {
    const keys = [r.ifb_number, r.govt_tender_id, r.tender_number];
    for (const k of keys) {
      const s = String(k || '').trim().toLowerCase();
      if (s) existingByIfb.set(s, r);
    }
  }

  const seenInFile = new Set<string>();
  const previewRows: AnalyzedRowPreview[] = [];
  let newCount = 0;
  let updatedCount = 0;
  let amendedCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;

  const dataRows = matrix.slice(headerRowIdx + 1);
  dataRows.forEach((cells, idx) => {
    const rowObj: Record<string, unknown> = {};
    rawHeaders.forEach((h, cIdx) => {
      if (h) rowObj[h] = cells[cIdx] ?? '';
    });

    // Skip fully blank rows
    const hasAnyValue = Object.entries(rowObj).some(
      ([k, v]) => normHeader(k) !== 'sn' && String(v ?? '').trim() !== ''
    );
    if (!hasAnyValue) return;

    const excelRowNumber = headerRowIdx + 2 + idx;
    const issues: string[] = [];
    const changes: string[] = [];

    const rec = mapRawRowToTemplateRecord(rowObj, headerMap);

    // Raw validation checks
    const findRaw = (field: TemplateFieldKey): unknown => {
      for (const [colName, fKey] of headerMap.entries()) {
        if (fKey === field) return rowObj[colName];
      }
      return '';
    };

    if (!rec.ifbNo) issues.push('Missing Tender ID (IFB / RFP / EOI / PQ No.)');
    if (!rec.projectTitle) issues.push('Missing Project Title');
    if (!rec.publicEntityName) issues.push('Missing Public Entity Name');

    const rawPub = findRaw('noticePublishedDate');
    const pubCheck = parseExcelDate(rawPub);
    if (!pubCheck.valid) issues.push(`Invalid published date "${pubCheck.raw}"`);

    const rawDeadline = findRaw('deadline');
    const dlCheck = parseExcelDate(rawDeadline);
    if (!dlCheck.valid) issues.push(`Invalid deadline "${dlCheck.raw}"`);

    const qtyCheck = parseOptionalNumber(findRaw('quantity'));
    if (!qtyCheck.valid) issues.push(`Invalid quantity "${qtyCheck.raw}"`);

    const budgetCheck = parseOptionalNumber(findRaw('estimatedBudget'));
    if (!budgetCheck.valid) issues.push(`Invalid estimated budget "${budgetCheck.raw}"`);

    const secCheck = parseOptionalNumber(findRaw('bidSecurity'));
    if (!secCheck.valid) issues.push(`Invalid bid security "${secCheck.raw}"`);

    const rawUrl = String(findRaw('officialSourceUrl') || '').trim();
    if (rawUrl && !sanitizeExternalUrl(rawUrl)) {
      issues.push(`Unsafe or invalid URL "${rawUrl}" (only http/https allowed)`);
    }

    if (pubCheck.iso && dlCheck.iso && dlCheck.iso < pubCheck.iso) {
      issues.push(`Deadline (${dlCheck.iso}) is earlier than Published Date (${pubCheck.iso})`);
    }

    const ifbKey = rec.ifbNo.toLowerCase();
    const isFileDuplicate = Boolean(ifbKey && seenInFile.has(ifbKey));
    if (ifbKey) seenInFile.add(ifbKey);

    let classification: PreviewClassification = 'NEW';
    let existingTenderId: string | null = null;
    let existingTenderNumber: string | null = null;

    const hasInvalidUrl = Boolean(rawUrl && !sanitizeExternalUrl(rawUrl));
    const hasInvertedDates = Boolean(pubCheck.iso && dlCheck.iso && dlCheck.iso < pubCheck.iso);

    if (
      issues.length > 0 &&
      (!rec.ifbNo ||
        !rec.projectTitle ||
        !pubCheck.valid ||
        !dlCheck.valid ||
        !qtyCheck.valid ||
        !budgetCheck.valid ||
        !secCheck.valid ||
        hasInvalidUrl ||
        hasInvertedDates)
    ) {
      classification = 'INVALID';
      invalidCount += 1;
    } else if (isFileDuplicate) {
      classification = 'DUPLICATE';
      issues.push('Duplicate IFB / Tender ID inside this uploaded file.');
      duplicateCount += 1;
    } else if (existingByIfb.has(ifbKey)) {
      const ex = existingByIfb.get(ifbKey)!;
      existingTenderId = String(ex.id);
      existingTenderNumber = String(ex.tender_number);

      const exDeadline = String(ex.submission_deadline || '').slice(0, 10);
      const exTitle = String(ex.tender_name || '').trim();
      const exBudget = ex.estimated_budget !== null && ex.estimated_budget !== undefined ? Number(ex.estimated_budget) : null;

      if (rec.deadline && exDeadline && rec.deadline !== exDeadline) {
        changes.push(`Deadline: ${exDeadline} → ${rec.deadline}`);
      }
      if (rec.estimatedBudget !== null && exBudget !== null && Math.abs(rec.estimatedBudget - exBudget) > 0.01) {
        changes.push(`Est. Budget: ${exBudget} → ${rec.estimatedBudget}`);
      }
      if (rec.projectTitle && exTitle && rec.projectTitle !== exTitle) {
        changes.push('Project Title updated');
      }

      const metaUpdates: string[] = [];
      if (rec.quantity !== null && (ex.quantity === null || ex.quantity === undefined || Number(ex.quantity) !== rec.quantity)) {
        metaUpdates.push(`Qty: ${rec.quantity}`);
      }
      if (rec.units && String(ex.unit_name || '') !== rec.units) metaUpdates.push(`Units: ${rec.units}`);
      if (rec.procurementType && String(ex.procurement_type || '') !== rec.procurementType) metaUpdates.push(`Type: ${rec.procurementType}`);
      if (rec.sampleStatus && String(ex.sample_status || '') !== rec.sampleStatus) metaUpdates.push(`Sample: ${rec.sampleStatus}`);
      if (rec.deliveryLocation && String(ex.delivery_location || '') !== rec.deliveryLocation) metaUpdates.push(`Delivery: ${rec.deliveryLocation}`);
      if (rec.officialSourceUrl && String(ex.source_url || '') !== rec.officialSourceUrl) metaUpdates.push('Official Source URL');
      if (rec.estimatedBudget !== null && exBudget === null) metaUpdates.push(`Est. Budget: ${rec.estimatedBudget}`);
      const exSecurity =
        ex.bid_security_amount !== null && ex.bid_security_amount !== undefined
          ? Number(ex.bid_security_amount)
          : null;
      if (rec.bidSecurity !== null && (exSecurity === null || Math.abs(rec.bidSecurity - exSecurity) > 0.01)) {
        metaUpdates.push(`Bid Security: ${rec.bidSecurity}`);
      }

      if (changes.length > 0) {
        classification = 'AMENDED';
        changes.push(...metaUpdates);
        amendedCount += 1;
      } else if (metaUpdates.length > 0) {
        classification = 'UPDATED';
        changes.push(...metaUpdates);
        updatedCount += 1;
      } else {
        classification = 'DUPLICATE';
        duplicateCount += 1;
      }
    } else {
      classification = 'NEW';
      newCount += 1;
    }

    previewRows.push({
      rowNumber: excelRowNumber,
      classification,
      ifbNo: rec.ifbNo,
      projectTitle: rec.projectTitle,
      publicEntityName: rec.publicEntityName || 'Government Entity',
      address: rec.address,
      district: rec.district,
      province: rec.province,
      procurementCategory: rec.procurementCategory,
      detectedCategory: rec.detectedCategory,
      quantity: rec.quantity,
      units: rec.units,
      procurementType: rec.procurementType,
      noticePublishedDate: rec.noticePublishedDate,
      deadline: rec.deadline,
      estimatedBudget: rec.estimatedBudget,
      bidSecurity: rec.bidSecurity,
      sampleStatus: rec.sampleStatus,
      deliveryLocation: rec.deliveryLocation,
      officialSourceUrl: rec.officialSourceUrl,
      existingTenderId,
      existingTenderNumber,
      changes,
      issues,
      rawRow: rowObj,
    });
  });

  if (previewRows.length === 0) {
    throw new BadRequestError('No tender data rows were found beneath the header row.');
  }

  const batchId = crypto.randomUUID();
  const batchCode = `IMP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${batchId.slice(0, 4).toUpperCase()}`;

  db.prepare(
    `INSERT INTO tender_import_batches
     (id, batch_code, file_name, sheet_name, source_label, status, total_rows, new_count, updated_count, amended_count, duplicate_count, invalid_count, warnings_json, preview_rows_json, imported_by, imported_by_name)
     VALUES (?, ?, ?, ?, ?, 'PREVIEWED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    batchId,
    batchCode,
    originalName,
    sheetName,
    'PPMO Excel Template Upload',
    previewRows.length,
    newCount,
    updatedCount,
    amendedCount,
    duplicateCount,
    invalidCount,
    JSON.stringify(warnings),
    JSON.stringify(previewRows),
    user.id,
    user.fullName || user.username
  );

  return {
    batchId,
    batchCode,
    fileName: originalName,
    sheetName,
    totalRows: previewRows.length,
    newCount,
    updatedCount,
    amendedCount,
    duplicateCount,
    invalidCount,
    warnings,
    rows: previewRows,
  };
}

/**
 * Commits a previously analyzed preview batch inside a single database transaction.
 * - Inserts NEW tenders with sequential TND-83/84-XXXX numbering.
 * - Updates source metadata & records tender_amendments for AMENDED/UPDATED rows.
 * - NEVER overwrites manually maintained bid/result/tracking/remarks/finalized eligibility fields.
 * - NEVER cancels tenders missing from the uploaded file.
 */
export function confirmImportBatch(batchId: string, user: AuthUser) {
  return withTransaction((db) => {
    const batch = db
      .prepare('SELECT * FROM tender_import_batches WHERE id = ?')
      .get(batchId) as
      | {
          id: string;
          batch_code: string;
          file_name: string;
          status: string;
          preview_rows_json: string;
        }
      | undefined;

    if (!batch) throw new NotFoundError('Import preview batch not found.');
    if (batch.status === 'COMMITTED') {
      throw new BadRequestError('This import batch has already been committed.');
    }

    const rows = JSON.parse(batch.preview_rows_json || '[]') as AnalyzedRowPreview[];
    const profile = loadCompanyProfile(db);

    let inserted = 0;
    let updated = 0;
    let amended = 0;
    let skipped = 0;

    for (const r of rows) {
      if (r.classification === 'INVALID' || r.classification === 'DUPLICATE') {
        skipped += 1;
        continue;
      }

      const pubDate = r.noticePublishedDate || new Date().toISOString().slice(0, 10);
      const deadline = r.deadline || pubDate;
      const fy = deriveNepalFiscalYear(pubDate);
      const detectedCat = r.detectedCategory || detectTenderItemCategory(`${r.projectTitle} ${r.procurementCategory}`);
      const tenderType = normalizeTenderType(r.procurementType);
      const addressLabel = r.address || [r.district, r.province].filter(Boolean).join(', ') || 'Nepal';
      const payloadJson = JSON.stringify(r.rawRow || {});

      if (r.classification === 'NEW') {
        const tenderId = crypto.randomUUID();
        const tenderNumber = nextDocNumber(db, 'tenders', 'tender_number', 'TND');

        db.prepare(
          `INSERT INTO tenders
           (id, tender_number, tender_name, organization_name, address, contact_info, publication_date, submission_deadline, bid_security_amount, bid_security_status, tender_result, remarks, created_by, source_type, govt_tender_id, ifb_number, tender_type, lifecycle_status, province, district, product_category, fiscal_year, estimated_budget, source_url, is_cancelled, quantity, unit_name, procurement_type, sample_status, delivery_location, verification_status, original_payload_json, import_batch_id)
           VALUES (?, ?, ?, ?, ?, 'See official notice', ?, ?, ?, 'Pending', 'Pending', NULL, ?, 'PPMO_FILE_IMPORT', ?, ?, ?, 'Published', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 'Unverified', ?, ?)`
        ).run(
          tenderId,
          tenderNumber,
          r.projectTitle,
          r.publicEntityName,
          addressLabel,
          pubDate,
          deadline,
          r.bidSecurity ?? 0,
          user.id,
          r.ifbNo,
          r.ifbNo,
          tenderType,
          r.province || null,
          r.district || null,
          detectedCat,
          fy,
          r.estimatedBudget ?? null,
          r.officialSourceUrl || null,
          r.quantity ?? null,
          r.units || null,
          r.procurementType || null,
          r.sampleStatus || null,
          r.deliveryLocation || null,
          payloadJson,
          batch.id
        );

        db.prepare(
          `INSERT OR IGNORE INTO tender_govt_records
           (id, govt_tender_id, ifb_number, title, procuring_entity, province, district, address, procurement_category, product_category, tender_type, product_details, publication_date, submission_deadline, estimated_budget, currency, fiscal_year, source_url, data_source, notice_status, raw_payload_json, linked_tender_id, quantity, unit_name, procurement_type, sample_status, delivery_location, verification_status, import_batch_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NPR', ?, ?, 'PPMO_FILE_IMPORT', 'Published', ?, ?, ?, ?, ?, ?, ?, 'Unverified', ?)`
        ).run(
          crypto.randomUUID(),
          r.ifbNo,
          r.ifbNo,
          r.projectTitle,
          r.publicEntityName,
          r.province || null,
          r.district || null,
          addressLabel,
          r.procurementCategory || detectedCat,
          detectedCat,
          tenderType,
          r.deliveryLocation ? `Delivery: ${r.deliveryLocation}` : null,
          pubDate,
          deadline,
          r.estimatedBudget ?? null,
          fy,
          r.officialSourceUrl || null,
          payloadJson,
          tenderId,
          r.quantity ?? null,
          r.units || null,
          r.procurementType || null,
          r.sampleStatus || null,
          r.deliveryLocation || null,
          batch.id
        );

        if (r.officialSourceUrl) {
          db.prepare(
            `INSERT INTO tender_documents (id, tender_id, govt_tender_id, doc_type, title, source_url, uploaded_by)
             VALUES (?, ?, ?, 'Notice Link', ?, ?, ?)`
          ).run(
            crypto.randomUUID(),
            tenderId,
            r.ifbNo,
            `Official PPMO Notice — ${r.ifbNo}`,
            r.officialSourceUrl,
            user.id
          );
        }

        const evalNotice: NormalizedNotice = {
          govtTenderId: r.ifbNo,
          ifbNumber: r.ifbNo,
          title: r.projectTitle,
          procuringEntity: r.publicEntityName,
          productCategory: detectedCat,
          procurementCategory: r.procurementCategory,
          productDetails: r.deliveryLocation || undefined,
          requiredDocuments: [],
          publicationDate: pubDate,
          submissionDeadline: deadline,
          estimatedBudget: r.estimatedBudget ?? null,
          noticeStatus: 'Published',
        };
        const ev = evaluateTenderEligibility(evalNotice, profile);

        db.prepare(
          `INSERT INTO tender_eligibility
           (id, tender_id, matched_products_json, required_docs_json, matched_docs_json, missing_docs_json, auto_recommendation, eligibility_status, confidence_note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          `elg-${tenderId}`,
          tenderId,
          JSON.stringify(ev.matchedProducts),
          JSON.stringify(ev.requiredDocs),
          JSON.stringify(ev.matchedDocs),
          JSON.stringify(ev.missingDocs),
          ev.autoRecommendation,
          ev.autoRecommendation,
          ev.confidenceNote
        );

        db.prepare(
          `INSERT INTO tender_bids
           (id, tender_id, lifecycle_status, bid_prep_status, bid_submission_status, quoted_bid_amount, bid_security_amount, bid_security_status, bid_item_name, bid_unit_name, bid_quantity, updated_by)
           VALUES (?, ?, 'Published', 'Not Started', 'Pending', 0, ?, 'Pending', ?, ?, ?, ?)`
        ).run(
          `bid-${tenderId}`,
          tenderId,
          r.bidSecurity ?? 0,
          r.projectTitle.slice(0, 120),
          r.units || 'PCS',
          r.quantity ?? 0,
          user.id
        );

        db.prepare(
          `INSERT INTO tender_results
           (id, tender_id, result_status, is_publicly_disclosed, data_source, updated_by)
           VALUES (?, ?, 'Pending', 0, 'PPMO_FILE_IMPORT', ?)`
        ).run(`res-${tenderId}`, tenderId, user.id);

        inserted += 1;
      } else if (r.existingTenderId && (r.classification === 'AMENDED' || r.classification === 'UPDATED')) {
        const existing = db
          .prepare('SELECT submission_deadline FROM tenders WHERE id = ?')
          .get(r.existingTenderId) as { submission_deadline: string } | undefined;

        // Only update source-published fields; NEVER overwrite manual bid/result/tracking/remarks!
        db.prepare(
          `UPDATE tenders SET
            tender_name = COALESCE(NULLIF(?, ''), tender_name),
            submission_deadline = COALESCE(NULLIF(?, ''), submission_deadline),
            estimated_budget = COALESCE(?, estimated_budget),
            bid_security_amount = COALESCE(?, bid_security_amount),
            quantity = COALESCE(?, quantity),
            unit_name = COALESCE(NULLIF(?, ''), unit_name),
            procurement_type = COALESCE(NULLIF(?, ''), procurement_type),
            sample_status = COALESCE(NULLIF(?, ''), sample_status),
            delivery_location = COALESCE(NULLIF(?, ''), delivery_location),
            source_url = COALESCE(NULLIF(?, ''), source_url),
            import_batch_id = ?,
            updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          r.classification === 'AMENDED' ? r.projectTitle : '',
          r.classification === 'AMENDED' ? r.deadline : '',
          r.estimatedBudget,
          r.bidSecurity,
          r.quantity,
          r.units,
          r.procurementType,
          r.sampleStatus,
          r.deliveryLocation,
          r.officialSourceUrl,
          batch.id,
          r.existingTenderId
        );

        db.prepare(
          `UPDATE tender_govt_records SET
            title = COALESCE(NULLIF(?, ''), title),
            submission_deadline = COALESCE(NULLIF(?, ''), submission_deadline),
            estimated_budget = COALESCE(?, estimated_budget),
            quantity = COALESCE(?, quantity),
            unit_name = COALESCE(NULLIF(?, ''), unit_name),
            procurement_type = COALESCE(NULLIF(?, ''), procurement_type),
            sample_status = COALESCE(NULLIF(?, ''), sample_status),
            delivery_location = COALESCE(NULLIF(?, ''), delivery_location),
            source_url = COALESCE(NULLIF(?, ''), source_url),
            notice_status = CASE WHEN ? = 'AMENDED' THEN 'Amended' ELSE notice_status END,
            import_batch_id = ?,
            last_synced_at = datetime('now'),
            updated_at = datetime('now')
           WHERE linked_tender_id = ?`
        ).run(
          r.classification === 'AMENDED' ? r.projectTitle : '',
          r.classification === 'AMENDED' ? r.deadline : '',
          r.estimatedBudget,
          r.quantity,
          r.units,
          r.procurementType,
          r.sampleStatus,
          r.deliveryLocation,
          r.officialSourceUrl,
          r.classification,
          batch.id,
          r.existingTenderId
        );

        if (r.classification === 'AMENDED') {
          const prevDl = existing?.submission_deadline || null;
          const isDlExt = Boolean(r.deadline && prevDl && r.deadline !== prevDl);
          db.prepare(
            `INSERT INTO tender_amendments
             (id, tender_id, govt_tender_id, amendment_number, amendment_type, previous_deadline, new_deadline, description, published_date, source_url, data_source, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PPMO_FILE_IMPORT', ?)`
          ).run(
            crypto.randomUUID(),
            r.existingTenderId,
            r.ifbNo,
            `AMD-${batch.batch_code}-${amended + 1}`,
            isDlExt ? 'Deadline Extension' : 'Corrigendum',
            prevDl,
            r.deadline || prevDl,
            r.changes.join('; ') || 'Updated from uploaded PPMO Excel file.',
            new Date().toISOString().slice(0, 10),
            r.officialSourceUrl || null,
            user.id
          );
          amended += 1;
        } else {
          updated += 1;
        }
      }
    }

    const committedAt = new Date().toISOString();
    db.prepare(
      `UPDATE tender_import_batches
       SET status = 'COMMITTED', committed_at = ?
       WHERE id = ?`
    ).run(committedAt, batch.id);

    db.prepare(
      `INSERT INTO tender_sync_logs
       (id, sync_type, source_name, source_url, status, records_fetched, records_inserted, records_updated, duplicates_skipped, retry_count, error_message, started_at, finished_at, triggered_by)
       VALUES (?, 'FILE_IMPORT', ?, NULL, 'SUCCESS', ?, ?, ?, ?, 0, NULL, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      `PPMO Excel Import (${batch.file_name})`,
      rows.length,
      inserted,
      updated + amended,
      skipped,
      committedAt,
      committedAt,
      user.username
    );

    db.prepare(
      "UPDATE tender_sync_settings SET last_tender_sync_at = ?, updated_at = datetime('now') WHERE id = 1"
    ).run(committedAt);

    logAudit(
      db,
      user.id,
      user.username,
      'COMMIT_PPMO_IMPORT_BATCH',
      'TENDER',
      batch.id,
      `Batch ${batch.batch_code} (${batch.file_name}): ${inserted} new, ${amended} amended, ${updated} updated, ${skipped} skipped.`
    );

    return {
      batchId: batch.id,
      batchCode: batch.batch_code,
      inserted,
      amended,
      updated,
      skipped,
      committedAt,
    };
  });
}

export function updateTenderVerificationStatus(
  tenderId: string,
  verificationStatus: 'Unverified' | 'Verified' | 'Needs Review',
  user: AuthUser
) {
  const db = getDb();
  const row = db
    .prepare('SELECT id, tender_number FROM tenders WHERE id = ? OR tender_number = ?')
    .get(tenderId, tenderId) as { id: string; tender_number: string } | undefined;
  if (!row) throw new NotFoundError('Tender not found.');

  db.prepare(
    "UPDATE tenders SET verification_status = ?, updated_at = datetime('now') WHERE id = ?"
  ).run(verificationStatus, row.id);
  db.prepare(
    "UPDATE tender_govt_records SET verification_status = ?, updated_at = datetime('now') WHERE linked_tender_id = ?"
  ).run(verificationStatus, row.id);

  logAudit(
    db,
    user.id,
    user.username,
    'UPDATE_TENDER_VERIFICATION',
    'TENDER',
    row.id,
    `Verification status for ${row.tender_number} set to ${verificationStatus}`
  );
  return { id: row.id, tenderNumber: row.tender_number, verificationStatus };
}

export function getExchangeSummary() {
  const db = getDb();
  const settings = db
    .prepare('SELECT ppmo_feed_url, ppmo_results_url, connector_mode, last_portal_status FROM tender_sync_settings WHERE id = 1')
    .get() as
    | {
        ppmo_feed_url: string | null;
        ppmo_results_url: string | null;
        connector_mode?: string;
        last_portal_status?: string;
      }
    | undefined;

  const connector = resolveConnectorStatus({
    ppmoFeedUrl: settings?.ppmo_feed_url,
    ppmoResultsUrl: settings?.ppmo_results_url,
    connectorMode: settings?.connector_mode,
  });

  const lastExport = db
    .prepare(
      `SELECT * FROM tender_export_history
       WHERE export_type = 'PPMO_LIVE' AND status = 'SUCCESS'
       ORDER BY created_at DESC LIMIT 1`
    )
    .get() as Record<string, unknown> | undefined;

  const lastImport = db
    .prepare(
      `SELECT id, batch_code, file_name, status, total_rows, new_count, updated_count, amended_count, duplicate_count, invalid_count, imported_by_name, created_at, committed_at
       FROM tender_import_batches
       WHERE status = 'COMMITTED'
       ORDER BY committed_at DESC LIMIT 1`
    )
    .get() as Record<string, unknown> | undefined;

  const counts = db
    .prepare(
      `SELECT
        COUNT(*) AS total_tenders,
        SUM(CASE WHEN source_type != 'MANUAL' THEN 1 ELSE 0 END) AS imported_count,
        SUM(CASE WHEN verification_status = 'Verified' THEN 1 ELSE 0 END) AS verified_count,
        SUM(CASE WHEN COALESCE(verification_status, 'Unverified') != 'Verified' THEN 1 ELSE 0 END) AS unverified_count
       FROM tenders`
    )
    .get() as {
    total_tenders: number;
    imported_count: number;
    verified_count: number;
    unverified_count: number;
  };

  return {
    connector,
    lastPortalStatus: settings?.last_portal_status || 'PUBLIC ACCESS / NOT CONFIGURED',
    lastSuccessfulExport: lastExport
      ? {
          fileName: String(lastExport.file_name || ''),
          recordsExported: Number(lastExport.records_exported || 0),
          sourceName: String(lastExport.source_name || ''),
          createdAt: String(lastExport.created_at || ''),
        }
      : null,
    lastSuccessfulImport: lastImport
      ? {
          batchCode: String(lastImport.batch_code || ''),
          fileName: String(lastImport.file_name || ''),
          totalRows: Number(lastImport.total_rows || 0),
          newCount: Number(lastImport.new_count || 0),
          updatedCount: Number(lastImport.updated_count || 0) + Number(lastImport.amended_count || 0),
          duplicateCount: Number(lastImport.duplicate_count || 0),
          invalidCount: Number(lastImport.invalid_count || 0),
          committedAt: String(lastImport.committed_at || lastImport.created_at || ''),
        }
      : null,
    totals: {
      totalTenders: Number(counts?.total_tenders || 0),
      importedTenders: Number(counts?.imported_count || 0),
      verifiedTenders: Number(counts?.verified_count || 0),
      unverifiedTenders: Number(counts?.unverified_count || 0),
    },
  };
}

export function listExchangeHistory(limit = 30) {
  const db = getDb();
  const safeLimit = Math.max(5, Math.min(200, Math.floor(limit)));
  const exports = db
    .prepare('SELECT * FROM tender_export_history ORDER BY created_at DESC LIMIT ?')
    .all(safeLimit);
  const imports = db
    .prepare(
      `SELECT id, batch_code, file_name, sheet_name, source_label, status, total_rows, new_count, updated_count, amended_count, duplicate_count, invalid_count, imported_by_name, created_at, committed_at
       FROM tender_import_batches
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(safeLimit);
  return { exports, imports };
}

export interface InModuleReportFilters {
  dateFrom?: string;
  dateTo?: string;
  category?: string;
  province?: string;
  district?: string;
  organization?: string;
  verificationStatus?: string;
}

export const IN_MODULE_REPORTS = [
  { key: 'complete-register', label: 'Complete Tender Register' },
  { key: 'monthly-publication', label: 'Monthly Tender Publication Report' },
  { key: 'procurement-entity', label: 'Procurement Entity Report' },
  { key: 'category-wise', label: 'Category-wise Report' },
  { key: 'province-district', label: 'Province / District Report' },
  { key: 'deadline-report', label: 'Deadline Report' },
  { key: 'amendment-report', label: 'Amendment Report' },
  { key: 'estimated-budget', label: 'Estimated Budget Report' },
  { key: 'data-import-report', label: 'Data Import Report' },
] as const;

export function generateInModuleTenderReport(reportKey: string, filters: InModuleReportFilters) {
  const db = getDb();

  if (reportKey === 'data-import-report') {
    const conds: string[] = ['1=1'];
    const args: unknown[] = [];
    if (filters.dateFrom) {
      conds.push('substr(created_at, 1, 10) >= ?');
      args.push(filters.dateFrom);
    }
    if (filters.dateTo) {
      conds.push('substr(created_at, 1, 10) <= ?');
      args.push(filters.dateTo);
    }
    const batches = db
      .prepare(
        `SELECT batch_code, file_name, sheet_name, status, total_rows, new_count, amended_count, updated_count, duplicate_count, invalid_count, imported_by_name, created_at, committed_at
         FROM tender_import_batches WHERE ${conds.join(' AND ')} ORDER BY created_at DESC`
      )
      .all(...args) as Array<Record<string, unknown>>;
    return {
      key: reportKey,
      title: 'Data Import Report',
      rows: batches,
    };
  }

  if (reportKey === 'amendment-report') {
    const conds: string[] = ['1=1'];
    const args: unknown[] = [];
    if (filters.dateFrom) {
      conds.push('COALESCE(ta.published_date, substr(ta.created_at, 1, 10)) >= ?');
      args.push(filters.dateFrom);
    }
    if (filters.dateTo) {
      conds.push('COALESCE(ta.published_date, substr(ta.created_at, 1, 10)) <= ?');
      args.push(filters.dateTo);
    }
    const amendments = db
      .prepare(
        `SELECT t.tender_number, COALESCE(NULLIF(t.ifb_number, ''), t.govt_tender_id) AS ifb_no,
                t.tender_name, t.organization_name, ta.amendment_number, ta.amendment_type,
                ta.previous_deadline, ta.new_deadline, ta.description, ta.published_date, ta.data_source
         FROM tender_amendments ta
         JOIN tenders t ON t.id = ta.tender_id
         WHERE ${conds.join(' AND ')}
         ORDER BY ta.created_at DESC`
      )
      .all(...args) as Array<Record<string, unknown>>;
    return {
      key: reportKey,
      title: 'Amendment Report',
      rows: amendments,
    };
  }

  const conds: string[] = ['1=1'];
  const args: unknown[] = [];
  if (filters.dateFrom) {
    conds.push('t.publication_date >= ?');
    args.push(filters.dateFrom);
  }
  if (filters.dateTo) {
    conds.push('t.publication_date <= ?');
    args.push(filters.dateTo);
  }
  if (filters.category) {
    conds.push("COALESCE(NULLIF(t.product_category, ''), gr.product_category, 'Others') = ?");
    args.push(filters.category);
  }
  if (filters.province) {
    conds.push("COALESCE(NULLIF(t.province, ''), gr.province, '') = ?");
    args.push(filters.province);
  }
  if (filters.district) {
    conds.push("COALESCE(NULLIF(t.district, ''), gr.district, '') = ?");
    args.push(filters.district);
  }
  if (filters.organization) {
    conds.push('t.organization_name LIKE ?');
    args.push(`%${filters.organization.trim()}%`);
  }
  if (filters.verificationStatus) {
    conds.push("COALESCE(t.verification_status, 'Unverified') = ?");
    args.push(filters.verificationStatus);
  }

  const baseRows = db
    .prepare(
      `SELECT t.tender_number,
              COALESCE(NULLIF(t.ifb_number, ''), COALESCE(NULLIF(t.govt_tender_id, ''), t.tender_number)) AS ifb_no,
              t.tender_name, t.organization_name,
              COALESCE(NULLIF(t.province, ''), gr.province, 'Unspecified') AS province,
              COALESCE(NULLIF(t.district, ''), gr.district, 'Unspecified') AS district,
              COALESCE(NULLIF(t.product_category, ''), gr.product_category, 'Others') AS category,
              COALESCE(NULLIF(t.procurement_type, ''), t.tender_type, 'BOQ') AS procurement_type,
              t.quantity, t.unit_name, t.sample_status, t.delivery_location,
              t.publication_date, t.submission_deadline,
              COALESCE(t.estimated_budget, gr.estimated_budget, 0) AS estimated_budget,
              t.bid_security_amount,
              COALESCE(tb.lifecycle_status, t.lifecycle_status) AS status,
              COALESCE(t.verification_status, 'Unverified') AS verification_status,
              t.source_type,
              COALESCE(t.source_url, gr.source_url) AS source_url
       FROM tenders t
       LEFT JOIN tender_govt_records gr ON gr.linked_tender_id = t.id
       LEFT JOIN tender_bids tb ON tb.tender_id = t.id
       WHERE ${conds.join(' AND ')}
       ORDER BY t.publication_date DESC, t.created_at DESC`
    )
    .all(...args) as Array<Record<string, unknown>>;

  const groupAgg = (keyFn: (r: Record<string, unknown>) => string, label: string) => {
    const map = new Map<string, { count: number; budget: number; verified: number }>();
    for (const r of baseRows) {
      const k = keyFn(r) || 'Unspecified';
      const cur = map.get(k) || { count: 0, budget: 0, verified: 0 };
      cur.count += 1;
      cur.budget += Number(r.estimated_budget || 0);
      if (r.verification_status === 'Verified') cur.verified += 1;
      map.set(k, cur);
    }
    return Array.from(map.entries())
      .map(([k, v]) => ({
        [label]: k,
        tender_count: v.count,
        verified_count: v.verified,
        total_estimated_budget_npr: Number(v.budget.toFixed(2)),
      }))
      .sort((a, b) => Number(b.tender_count) - Number(a.tender_count));
  };

  switch (reportKey) {
    case 'monthly-publication':
      return {
        key: reportKey,
        title: 'Monthly Tender Publication Report',
        rows: groupAgg((r) => String(r.publication_date || '').slice(0, 7) || 'Unknown', 'month'),
      };
    case 'procurement-entity':
      return {
        key: reportKey,
        title: 'Procurement Entity Report',
        rows: groupAgg((r) => String(r.organization_name || 'Unspecified'), 'public_entity'),
      };
    case 'category-wise':
      return {
        key: reportKey,
        title: 'Category-wise Report',
        rows: groupAgg((r) => String(r.category || 'Others'), 'category'),
      };
    case 'province-district':
      return {
        key: reportKey,
        title: 'Province / District Report',
        rows: groupAgg((r) => `${r.province || 'Unspecified'} / ${r.district || 'Unspecified'}`, 'province_district'),
      };
    case 'deadline-report': {
      const today = new Date().toISOString().slice(0, 10);
      const rows = [...baseRows]
        .map((r) => {
          const dl = String(r.submission_deadline || '');
          const daysLeft = dl
            ? Math.ceil((new Date(dl).getTime() - new Date(today).getTime()) / 86_400_000)
            : null;
          return {
            tender_number: r.tender_number,
            ifb_no: r.ifb_no,
            tender_name: r.tender_name,
            organization_name: r.organization_name,
            category: r.category,
            submission_deadline: dl,
            days_remaining: daysLeft,
            urgency:
              daysLeft === null
                ? 'Unspecified'
                : daysLeft < 0
                  ? 'Expired'
                  : daysLeft <= 7
                    ? 'Due Within 7 Days'
                    : daysLeft <= 15
                      ? 'Due Within 15 Days'
                      : 'Open',
            status: r.status,
          };
        })
        .sort((a, b) => Number(a.days_remaining ?? 9999) - Number(b.days_remaining ?? 9999));
      return { key: reportKey, title: 'Deadline Report', rows };
    }
    case 'estimated-budget': {
      const rows = [...baseRows]
        .sort((a, b) => Number(b.estimated_budget || 0) - Number(a.estimated_budget || 0))
        .map((r) => ({
          tender_number: r.tender_number,
          ifb_no: r.ifb_no,
          tender_name: r.tender_name,
          organization_name: r.organization_name,
          category: r.category,
          estimated_budget_npr: Number(r.estimated_budget || 0),
          bid_security_npr: Number(r.bid_security_amount || 0),
          verification_status: r.verification_status,
        }));
      return { key: reportKey, title: 'Estimated Budget Report', rows };
    }
    case 'complete-register':
    default:
      return {
        key: 'complete-register',
        title: 'Complete Tender Register',
        rows: baseRows,
      };
  }
}
