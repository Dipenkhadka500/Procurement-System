import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import * as XLSX from 'xlsx';
import { detectTenderItemCategory, getDb, normalizeTenderType, withTransaction } from '../../../database/db.ts';
import { getPpmoApiKey } from '../config/env.ts';
import { BadRequestError } from '../exception/AppError.ts';
import { logAudit, nextDocNumber } from '../util/sequence.ts';
import type { AuthUser } from '../security/auth.ts';

export { detectTenderItemCategory, normalizeTenderType };

export type SyncType = 'TENDERS_AMENDMENTS' | 'RESULTS' | 'FILE_IMPORT' | 'MANUAL';
export type SyncStatus = 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'UNAVAILABLE' | 'NOT_CONFIGURED';
export type ConnectorMode = 'AUTO' | 'OFFICIAL_API' | 'PUBLIC_FEED';
export type ResolvedConnectorKind = 'OFFICIAL_API' | 'PUBLIC_FEED' | 'PUBLIC_ACCESS_NOT_CONFIGURED';
export type AutoRecommendation = 'Potentially Eligible' | 'Not Eligible' | 'Manual Verification Required';
export type EligibilityStatus =
  | 'Potentially Eligible'
  | 'Not Eligible'
  | 'Manual Verification Required'
  | 'Approved for Participation'
  | 'Not Selected';

export interface CompanyDocChecklistItem {
  key: string;
  label: string;
  available: boolean;
  refNo: string;
  expiryDate: string;
  notes: string;
}

export interface CompanyTenderProfile {
  companyName: string;
  targetProducts: string[];
  documents: CompanyDocChecklistItem[];
  updatedBy?: string | null;
  updatedAt?: string | null;
}

export interface NormalizedNotice {
  govtTenderId: string;
  ifbNumber?: string;
  title: string;
  procuringEntity: string;
  province?: string;
  district?: string;
  municipality?: string;
  address?: string;
  contactInfo?: string;
  procurementCategory?: string;
  productCategory?: string;
  tenderType?: 'BOQ' | 'SOR';
  productDetails?: string;
  requiredDocuments: string[];
  publicationDate?: string;
  submissionDeadline?: string;
  estimatedBudget?: number | null;
  currency?: string;
  fiscalYear?: string;
  sourceUrl?: string;
  noticeStatus: 'Published' | 'Amended' | 'Cancelled' | 'Closed' | 'Awarded';
  amendmentNote?: string;
  amendmentType?: 'Deadline Extension' | 'Corrigendum' | 'Cancellation' | 'Clarification' | 'Other';
  winningBidder?: string;
  contractAwardAmount?: number | null;
  awardDate?: string;
  evaluationSummary?: string;
  isPubliclyDisclosed?: boolean;
  rawPayload?: Record<string, unknown>;
}

const DEFAULT_ALLOWED_HOSTS = ['bolpatra.gov.np', 'ppmo.gov.np'];
const MAX_FETCH_BYTES = 10 * 1024 * 1024; // 10 MB
const FETCH_TIMEOUT_MS = 12_000;

export function deriveNepalFiscalYear(dateStr?: string | null): string {
  const iso = (dateStr || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return 'FY 2083/84';
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  // Nepal FY starts on Shrawan 1 (around July 16)
  const startBs = month > 7 || (month === 7 && day >= 16) ? year + 57 : year + 56;
  const endBsShort = String((startBs + 1) % 100).padStart(2, '0');
  return `FY ${startBs}/${endBsShort}`;
}

export function sanitizeExternalUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

function isPrivateOrReservedIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (family === 6) {
    const normalized = ip.toLowerCase();
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA
    if (normalized.startsWith('fe80') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) return true;
    if (normalized.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(normalized.slice(7));
    }
    return false;
  }
  return true;
}

function hostMatchesAllowlist(hostname: string, allowlist: string[]): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  return allowlist.some((entry) => {
    const e = entry.trim().toLowerCase().replace(/^\*\./, '').replace(/\.$/, '');
    if (!e) return false;
    return h === e || h.endsWith(`.${e}`);
  });
}

export async function validateAuthorizedFeedUrl(rawUrl: string, configuredHostsCsv?: string | null): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new BadRequestError('Invalid feed URL format.');
  }

  if (parsed.protocol !== 'https:') {
    throw new BadRequestError('Only authorized HTTPS feed URLs are allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new BadRequestError('Embedded credentials in feed URLs are not permitted.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new BadRequestError('Local or internal hostnames are blocked for security.');
  }

  const extraHosts = (configuredHostsCsv || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowlist = Array.from(new Set([...DEFAULT_ALLOWED_HOSTS, ...extraHosts]));

  if (!hostMatchesAllowlist(hostname, allowlist)) {
    throw new BadRequestError(
      `Host "${hostname}" is not in the authorized PPMO feed host allowlist (${allowlist.join(', ')}).`
    );
  }

  if (net.isIP(hostname) && isPrivateOrReservedIp(hostname)) {
    throw new BadRequestError('Private or loopback IP addresses are blocked.');
  }

  try {
    const addrs = await dns.lookup(hostname, { all: true });
    if (!addrs.length || addrs.some((a) => isPrivateOrReservedIp(a.address))) {
      throw new BadRequestError('Feed host resolved to a restricted internal IP address.');
    }
  } catch (err) {
    if (err instanceof BadRequestError) throw err;
    throw new Error(`DNS lookup failed for ${hostname}: ${err instanceof Error ? err.message : 'unreachable'}`);
  }

  return parsed;
}

export interface PpmoConnectorAdapter {
  id: 'OFFICIAL_API' | 'PUBLIC_FEED';
  label: string;
  fetchText(params: { url: string; allowedHostsCsv: string; headerName: string }): Promise<string>;
}

async function fetchAuthorizedText(
  urlStr: string,
  allowedHostsCsv: string,
  headerName: string,
  includeOptionalApiKey: boolean
): Promise<string> {
  let currentUrl = urlStr;
  for (let hop = 0; hop < 3; hop += 1) {
    const safeUrl = await validateAuthorizedFeedUrl(currentUrl, allowedHostsCsv);
    const headers: Record<string, string> = {
      Accept: 'application/json, text/csv, application/xml, text/xml;q=0.9, text/plain;q=0.5',
      'User-Agent': 'YantraERP-PPMO-Connector/1.0 (+Birat Healthcare Industries Pvt. Ltd.)',
    };

    if (includeOptionalApiKey) {
      const apiKey = getPpmoApiKey();
      if (apiKey) {
        const safeHeader = /^[A-Za-z0-9-]+$/.test(headerName || '') ? headerName : 'Authorization';
        headers[safeHeader] =
          safeHeader.toLowerCase() === 'authorization' && !apiKey.includes(' ')
            ? `Bearer ${apiKey}`
            : apiKey;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(safeUrl.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`Redirect response (${response.status}) missing Location header.`);
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }

    if (!response.ok) {
      throw new Error(`Portal returned HTTP ${response.status} ${response.statusText || ''}`.trim());
    }

    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > MAX_FETCH_BYTES) {
      throw new Error('Remote feed payload exceeds 10 MB safety limit.');
    }

    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_FETCH_BYTES) {
      throw new Error('Remote feed payload exceeds 10 MB safety limit.');
    }
    return text;
  }
  throw new Error('Too many redirects from authorized feed URL.');
}

function parseDateSafe(val: unknown): string | undefined {
  if (!val) return undefined;
  const s = String(val).trim();
  if (!s) return undefined;
  const isoMatch = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }
  const dmyMatch = s.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  }
  const dt = new Date(s);
  if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  return undefined;
}

function parseAmountSafe(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const cleaned = String(val).replace(/[^0-9.-]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function pick(obj: Record<string, unknown>, keys: string[]): unknown {
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    lowerMap.set(k.toLowerCase().replace(/[^a-z0-9]/g, ''), v);
  }
  for (const k of keys) {
    const normalized = k.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (lowerMap.has(normalized)) {
      const val = lowerMap.get(normalized);
      if (val !== undefined && val !== null && String(val).trim() !== '') return val;
    }
  }
  return undefined;
}

function normalizeStatus(val: unknown): NormalizedNotice['noticeStatus'] {
  const s = String(val || '').toLowerCase();
  if (s.includes('cancel')) return 'Cancelled';
  if (s.includes('award') || s.includes('contract')) return 'Awarded';
  if (s.includes('amend') || s.includes('extend') || s.includes('corrig')) return 'Amended';
  if (s.includes('close') || s.includes('expire')) return 'Closed';
  return 'Published';
}

function normalizeAmendmentType(val: unknown): NormalizedNotice['amendmentType'] {
  const s = String(val || '').toLowerCase();
  if (s.includes('cancel')) return 'Cancellation';
  if (s.includes('extend') || s.includes('deadline')) return 'Deadline Extension';
  if (s.includes('clarif')) return 'Clarification';
  if (s.includes('corrig') || s.includes('amend')) return 'Corrigendum';
  return 'Other';
}

function normalizeRequiredDocs(val: unknown): string[] {
  if (!val) return [];
  if (Array.isArray(val)) return val.map((x) => String(x).trim()).filter(Boolean);
  return String(val)
    .split(/[;,\n|]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function normalizeRecord(raw: Record<string, unknown>): NormalizedNotice | null {
  // Handle OCDS release format
  if (raw.tender && typeof raw.tender === 'object') {
    const tender = raw.tender as Record<string, unknown>;
    const buyer = (raw.buyer || {}) as Record<string, unknown>;
    const awards = Array.isArray(raw.awards) ? (raw.awards as Array<Record<string, unknown>>) : [];
    const firstAward = awards[0];
    const supplier = firstAward && Array.isArray(firstAward.suppliers)
      ? ((firstAward.suppliers[0] || {}) as Record<string, unknown>)
      : undefined;
    const valueObj = (tender.value || {}) as Record<string, unknown>;
    const periodObj = (tender.tenderPeriod || {}) as Record<string, unknown>;
    const awardValueObj = (firstAward?.value || {}) as Record<string, unknown>;
    const id = String(tender.id || raw.ocid || raw.id || '').trim();
    const title = String(tender.title || '').trim();
    if (!id || !title) return null;
    const detailsText = String(tender.description || '').trim();
    const rawCatText = String(tender.mainProcurementCategory || '').trim();
    const detectedCat = detectTenderItemCategory(`${title} ${detailsText} ${rawCatText}`);
    return {
      govtTenderId: id,
      ifbNumber: String(tender.id || '').trim() || undefined,
      title,
      procuringEntity: String(buyer.name || 'Government Entity').trim(),
      procurementCategory: String(tender.mainProcurementCategory || tender.procurementMethod || '').trim() || undefined,
      productCategory: detectedCat,
      tenderType: normalizeTenderType(String(tender.tenderType || tender.contractType || tender.procurementMethodDetails || '')),
      productDetails: detailsText || undefined,
      requiredDocuments: normalizeRequiredDocs(tender.eligibilityCriteria),
      publicationDate: parseDateSafe(periodObj.startDate || raw.date),
      submissionDeadline: parseDateSafe(periodObj.endDate),
      estimatedBudget: parseAmountSafe(valueObj.amount),
      currency: String(valueObj.currency || 'NPR'),
      fiscalYear: deriveNepalFiscalYear(parseDateSafe(periodObj.startDate || raw.date)),
      sourceUrl: sanitizeExternalUrl(String(raw.sourceUrl || tender.url || '')) || undefined,
      noticeStatus: firstAward ? 'Awarded' : normalizeStatus(tender.status),
      winningBidder: supplier?.name ? String(supplier.name).trim() : undefined,
      contractAwardAmount: parseAmountSafe(awardValueObj.amount),
      awardDate: parseDateSafe(firstAward?.date),
      isPubliclyDisclosed: Boolean(supplier?.name || awardValueObj.amount),
      rawPayload: raw,
    };
  }

  const govtTenderId = String(
    pick(raw, ['govt_tender_id', 'govtTenderId', 'tender_id', 'tenderId', 'ifb_number', 'ifbNumber', 'ifb_no', 'ifbNo', 'contract_id', 'tender_number', 'tenderNumber', 'id', 'notice_id']) || ''
  ).trim();
  const title = String(
    pick(raw, ['title', 'tender_name', 'tenderName', 'name', 'subject', 'notice_title', 'description']) || ''
  ).trim();
  if (!govtTenderId || !title) return null;

  const procuringEntity = String(
    pick(raw, ['procuring_entity', 'procuringEntity', 'organization_name', 'organizationName', 'organization', 'entity', 'office', 'department', 'buyer']) ||
      'Government Entity'
  ).trim();
  const publicationDate = parseDateSafe(
    pick(raw, ['publication_date', 'publicationDate', 'pub_date', 'published_date', 'notice_date', 'date'])
  );
  const submissionDeadline = parseDateSafe(
    pick(raw, ['submission_deadline', 'submissionDeadline', 'deadline', 'closing_date', 'last_submission_date', 'bid_deadline'])
  );
  const winningBidder = pick(raw, ['winning_bidder', 'winningBidder', 'winner', 'awarded_to', 'supplier_name', 'contractor']);
  const contractAwardAmount = parseAmountSafe(
    pick(raw, ['contract_award_amount', 'contractAwardAmount', 'award_amount', 'awardAmount', 'awarded_value', 'winning_amount'])
  );
  const statusRaw = pick(raw, ['notice_status', 'noticeStatus', 'status', 'tender_status']);
  const fiscalYearRaw = pick(raw, ['fiscal_year', 'fiscalYear', 'fy']);
  const sourceUrl = sanitizeExternalUrl(
    String(pick(raw, ['source_url', 'sourceUrl', 'url', 'link', 'portal_url', 'notice_url']) || '')
  );

  const rawProductCategory = String(pick(raw, ['product_category', 'productCategory', 'category', 'product', 'item_category']) || '').trim();
  const rawProductDetails = String(pick(raw, ['product_details', 'productDetails', 'details', 'description', 'items', 'specification']) || '').trim();
  const detectedCategory = detectTenderItemCategory(`${title} ${rawProductCategory} ${rawProductDetails}`);
  const tenderType = normalizeTenderType(String(pick(raw, ['tender_type', 'tenderType', 'basis', 'boq_sor', 'contract_type', 'procurement_basis']) || ''));

  return {
    govtTenderId,
    ifbNumber: String(pick(raw, ['ifb_number', 'ifbNumber', 'ifb_no', 'ifbNo', 'tender_number']) || govtTenderId).trim(),
    title,
    procuringEntity,
    province: String(pick(raw, ['province', 'state']) || '').trim() || undefined,
    district: String(pick(raw, ['district']) || '').trim() || undefined,
    municipality: String(pick(raw, ['municipality', 'local_level', 'palika', 'city']) || '').trim() || undefined,
    address: String(pick(raw, ['address', 'location']) || '').trim() || undefined,
    contactInfo: String(pick(raw, ['contact_info', 'contactInfo', 'contact', 'phone', 'email']) || '').trim() || undefined,
    procurementCategory: String(pick(raw, ['procurement_category', 'procurementCategory', 'procurement_type']) || '').trim() || undefined,
    productCategory: detectedCategory,
    tenderType,
    productDetails: rawProductDetails || undefined,
    requiredDocuments: normalizeRequiredDocs(pick(raw, ['required_documents', 'requiredDocuments', 'eligibility_docs', 'documents_required'])),
    publicationDate,
    submissionDeadline,
    estimatedBudget: parseAmountSafe(pick(raw, ['estimated_budget', 'estimatedBudget', 'estimated_cost', 'budget', 'estimate', 'cost_estimate'])),
    currency: String(pick(raw, ['currency']) || 'NPR').trim(),
    fiscalYear: fiscalYearRaw ? String(fiscalYearRaw).trim() : deriveNepalFiscalYear(publicationDate),
    sourceUrl: sourceUrl || undefined,
    noticeStatus: winningBidder || contractAwardAmount !== null ? 'Awarded' : normalizeStatus(statusRaw),
    amendmentNote: String(pick(raw, ['amendment_note', 'amendmentNote', 'corrigendum', 'change_summary']) || '').trim() || undefined,
    amendmentType: pick(raw, ['amendment_type', 'amendmentType']) ? normalizeAmendmentType(pick(raw, ['amendment_type', 'amendmentType'])) : undefined,
    winningBidder: winningBidder ? String(winningBidder).trim() : undefined,
    contractAwardAmount,
    awardDate: parseDateSafe(pick(raw, ['award_date', 'awardDate', 'contract_date'])),
    evaluationSummary: String(pick(raw, ['evaluation_summary', 'evaluationSummary', 'evaluation_result', 'result_remarks']) || '').trim() || undefined,
    isPubliclyDisclosed: Boolean(winningBidder || contractAwardAmount !== null),
    rawPayload: raw,
  };
}

function parseCsvRows(csvText: string): Array<Record<string, unknown>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i += 1) {
    const ch = csvText[i];
    const next = csvText[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i += 1;
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) rows.push(row);

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.replace(/^\uFEFF/, '').trim());
  return rows.slice(1).map((cols) => {
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = cols[idx] ?? '';
    });
    return obj;
  });
}

function extractXmlTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${tag}>`, 'i');
  const m = block.match(re);
  return m ? m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '';
}

function parseXmlNotices(xmlText: string): Array<Record<string, unknown>> {
  const itemMatches = xmlText.match(/<(?:item|entry)[\s\S]*?<\/(?:item|entry)>/gi) || [];
  return itemMatches.map((block, idx) => {
    const title = extractXmlTag(block, 'title');
    const guid = extractXmlTag(block, 'guid') || extractXmlTag(block, 'id') || `RSS-${idx + 1}-${title.slice(0, 20)}`;
    const link = extractXmlTag(block, 'link');
    const desc = extractXmlTag(block, 'description') || extractXmlTag(block, 'summary');
    const pubDate = extractXmlTag(block, 'pubDate') || extractXmlTag(block, 'published') || extractXmlTag(block, 'updated');
    const category = extractXmlTag(block, 'category');
    return {
      govt_tender_id: guid,
      title,
      procuring_entity: 'PPMO Public Notice',
      product_details: desc,
      product_category: category,
      publication_date: pubDate,
      source_url: link,
      notice_status: 'Published',
    };
  });
}

export function parseRawNoticesText(text: string): NormalizedNotice[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  let rawRecords: Array<Record<string, unknown>> = [];
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const json = JSON.parse(trimmed) as unknown;
    if (Array.isArray(json)) {
      rawRecords = json.filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'));
    } else if (json && typeof json === 'object') {
      const obj = json as Record<string, unknown>;
      const list =
        (Array.isArray(obj.releases) && obj.releases) ||
        (Array.isArray(obj.tenders) && obj.tenders) ||
        (Array.isArray(obj.notices) && obj.notices) ||
        (Array.isArray(obj.results) && obj.results) ||
        (Array.isArray(obj.data) && obj.data) ||
        [];
      rawRecords = list.filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'));
      if (rawRecords.length === 0 && (obj.govt_tender_id || obj.tender_id || obj.title)) {
        rawRecords = [obj];
      }
    }
  } else if (trimmed.startsWith('<')) {
    rawRecords = parseXmlNotices(trimmed);
  } else {
    rawRecords = parseCsvRows(trimmed);
  }

  return rawRecords.map(normalizeRecord).filter((n): n is NormalizedNotice => n !== null);
}

export function parseUploadedNoticeBuffer(buffer: Buffer, originalName: string): NormalizedNotice[] {
  const lower = (originalName || '').toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const wb = XLSX.read(buffer, { type: 'buffer' });
    const firstSheet = wb.SheetNames[0];
    if (!firstSheet) return [];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet], { defval: '' });
    return rows.map(normalizeRecord).filter((n): n is NormalizedNotice => n !== null);
  }
  const text = buffer.toString('utf8');
  return parseRawNoticesText(text);
}

export function loadCompanyProfile(db = getDb()): CompanyTenderProfile {
  const row = db.prepare('SELECT * FROM tender_company_profile WHERE id = 1').get() as
    | {
        company_name: string;
        target_products_json: string;
        documents_json: string;
        updated_by: string | null;
        updated_at: string | null;
      }
    | undefined;
  if (!row) {
    return {
      companyName: 'Birat Healthcare Industries Pvt. Ltd.',
      targetProducts: [
        'Sanitary Pads',
        'Surgical Gloves',
        'Examination Gloves',
        'Face Masks',
        'Medical and Surgical Supplies',
      ],
      documents: [],
    };
  }
  let targetProducts: string[] = [];
  let documents: CompanyDocChecklistItem[] = [];
  try {
    targetProducts = JSON.parse(row.target_products_json || '[]');
  } catch {
    targetProducts = [];
  }
  try {
    documents = JSON.parse(row.documents_json || '[]');
  } catch {
    documents = [];
  }
  return {
    companyName: row.company_name,
    targetProducts,
    documents,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

export function evaluateTenderEligibility(
  input: {
    title: string;
    productCategory?: string | null;
    productDetails?: string | null;
    requiredDocuments?: string[];
  },
  profile: CompanyTenderProfile
): {
  matchedProducts: string[];
  requiredDocs: string[];
  matchedDocs: string[];
  missingDocs: string[];
  autoRecommendation: AutoRecommendation;
  confidenceNote: string;
} {
  const haystack = `${input.title || ''} ${input.productCategory || ''} ${input.productDetails || ''}`.toLowerCase();

  const matchedProducts: string[] = [];
  for (const prod of profile.targetProducts) {
    const clean = prod.trim().toLowerCase();
    if (!clean) continue;
    const tokens = clean.split(/\s+/).filter((t) => t.length >= 3 && !['and', 'the', 'for', 'with'].includes(t));
    if (haystack.includes(clean) || (tokens.length >= 2 && tokens.filter((t) => haystack.includes(t)).length >= Math.min(2, tokens.length))) {
      matchedProducts.push(prod);
    } else if (clean.includes('sanitary') && (haystack.includes('pad') || haystack.includes('hygiene') || haystack.includes('napkin'))) {
      matchedProducts.push(prod);
    } else if (clean.includes('diaper') && (haystack.includes('diaper') || haystack.includes('nappy'))) {
      matchedProducts.push(prod);
    } else if (clean.includes('surgical glove') && haystack.includes('glove')) {
      matchedProducts.push(prod);
    } else if (clean.includes('examination glove') && haystack.includes('glove')) {
      matchedProducts.push(prod);
    } else if (clean.includes('face mask') && (haystack.includes('mask') || haystack.includes('n95') || haystack.includes('ppe'))) {
      matchedProducts.push(prod);
    } else if (clean.includes('medical') && (haystack.includes('medical') || haystack.includes('surgical') || haystack.includes('hospital') || haystack.includes('healthcare') || haystack.includes('consumable'))) {
      matchedProducts.push(prod);
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  const availableDocs = profile.documents.filter((d) => d.available && (!d.expiryDate || d.expiryDate >= today));
  const requiredDocs = (input.requiredDocuments || []).map((d) => d.trim()).filter(Boolean);
  const matchedDocs: string[] = [];
  const missingDocs: string[] = [];

  for (const reqDoc of requiredDocs) {
    const reqLower = reqDoc.toLowerCase();
    const matched = availableDocs.some((ad) => {
      const labelLower = ad.label.toLowerCase();
      const keyTokens = ad.key.toLowerCase().split('_').filter((t) => t.length >= 3);
      return (
        labelLower.includes(reqLower) ||
        reqLower.includes(labelLower) ||
        (reqLower.includes('vat') && ad.key.includes('vat')) ||
        (reqLower.includes('pan') && ad.key.includes('vat')) ||
        (reqLower.includes('tax') && ad.key.includes('tax')) ||
        (reqLower.includes('registration') && ad.key.includes('registration')) ||
        (reqLower.includes('iso') && ad.key.includes('cert')) ||
        (reqLower.includes('ce') && ad.key.includes('cert')) ||
        (reqLower.includes('dda') && ad.key.includes('dda')) ||
        (reqLower.includes('gmp') && ad.key.includes('dda')) ||
        (reqLower.includes('bank') && ad.key.includes('bank')) ||
        keyTokens.some((tok) => reqLower.includes(tok))
      );
    });
    if (matched) matchedDocs.push(reqDoc);
    else missingDocs.push(reqDoc);
  }

  let autoRecommendation: AutoRecommendation;
  let confidenceNote: string;

  if (matchedProducts.length === 0) {
    const nonHealthcareHint = /(road|bridge|building|construction|highway|asphalt|vehicle|excavator|software|transformer|solar)/i.test(haystack);
    autoRecommendation = nonHealthcareHint ? 'Not Eligible' : 'Manual Verification Required';
    confidenceNote = nonHealthcareHint
      ? 'Advisory: Does not match Birat Healthcare target product lines. Manual review still recommended before closing.'
      : 'Advisory: No direct keyword match with configured target products. Verify item specifications manually.';
  } else if (requiredDocs.length > 0 && missingDocs.length > 0) {
    autoRecommendation = availableDocs.length === 0 ? 'Manual Verification Required' : 'Not Eligible';
    confidenceNote =
      availableDocs.length === 0
        ? `Advisory: Matches ${matchedProducts.join(', ')}, but company compliance documents are not yet marked available in Company Profile.`
        : `Advisory: Matches ${matchedProducts.join(', ')}, but missing or expired required document(s): ${missingDocs.join(', ')}.`;
  } else if (requiredDocs.length > 0 && missingDocs.length === 0) {
    autoRecommendation = 'Potentially Eligible';
    confidenceNote = `Advisory: Matches ${matchedProducts.join(', ')} and all listed documents appear active. Final legal/procurement approval required by authorized staff.`;
  } else {
    autoRecommendation = 'Potentially Eligible';
    confidenceNote = `Advisory: Matches ${matchedProducts.join(', ')}. No specific document checklist listed in notice — verify bid document requirements manually before approval.`;
  }

  return {
    matchedProducts: Array.from(new Set(matchedProducts)),
    requiredDocs,
    matchedDocs,
    missingDocs,
    autoRecommendation,
    confidenceNote,
  };
}

export function ingestNotices(
  notices: NormalizedNotice[],
  options: {
    dataSource: 'PPMO_API' | 'PPMO_FILE_IMPORT' | 'MANUAL';
    syncType: SyncType;
    sourceName: string;
    sourceUrl?: string | null;
    user?: AuthUser | null;
  }
) {
  const startedAt = new Date().toISOString();
  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  let failed = 0;

  const result = withTransaction((db) => {
    const profile = loadCompanyProfile(db);

    for (const notice of notices) {
      try {
        const existingGovt = db
          .prepare('SELECT * FROM tender_govt_records WHERE govt_tender_id = ?')
          .get(notice.govtTenderId) as
          | {
              id: string;
              linked_tender_id: string | null;
              submission_deadline: string | null;
              notice_status: string;
              estimated_budget: number | null;
              title: string;
              procuring_entity: string;
              province: string | null;
              district: string | null;
              municipality: string | null;
              product_category: string | null;
              raw_payload_json: string | null;
            }
          | undefined;

        const payloadJson = notice.rawPayload ? JSON.stringify(notice.rawPayload) : null;
        const reqDocsJson = JSON.stringify(notice.requiredDocuments || []);
        const pubDate = notice.publicationDate || new Date().toISOString().slice(0, 10);
        const deadline = notice.submissionDeadline || pubDate;
        const fy = notice.fiscalYear || deriveNepalFiscalYear(pubDate);

        if (existingGovt) {
          let changed = false;
          const deadlineChanged = Boolean(notice.submissionDeadline && existingGovt.submission_deadline && notice.submissionDeadline !== existingGovt.submission_deadline);
          const statusChanged = notice.noticeStatus !== existingGovt.notice_status;
          const budgetChanged = notice.estimatedBudget !== null && notice.estimatedBudget !== undefined && notice.estimatedBudget !== existingGovt.estimated_budget;
          const hasResultData = Boolean(notice.winningBidder || notice.contractAwardAmount !== null && notice.contractAwardAmount !== undefined);
          const contentChanged =
            notice.title !== existingGovt.title ||
            notice.procuringEntity !== existingGovt.procuring_entity ||
            (notice.province || null) !== existingGovt.province ||
            (notice.district || null) !== existingGovt.district ||
            (notice.productCategory || null) !== existingGovt.product_category;

          if (!deadlineChanged && !statusChanged && !budgetChanged && !contentChanged && !hasResultData && !notice.amendmentNote) {
            db.prepare("UPDATE tender_govt_records SET last_synced_at = datetime('now') WHERE id = ?").run(existingGovt.id);
            skipped += 1;
            continue;
          }

          changed = true;
          db.prepare(
            `UPDATE tender_govt_records SET
              ifb_number = COALESCE(?, ifb_number),
              title = ?,
              procuring_entity = ?,
              province = COALESCE(?, province),
              district = COALESCE(?, district),
              municipality = COALESCE(?, municipality),
              address = COALESCE(?, address),
              contact_info = COALESCE(?, contact_info),
              procurement_category = COALESCE(?, procurement_category),
              product_category = COALESCE(?, product_category),
              tender_type = COALESCE(?, tender_type),
              product_details = COALESCE(?, product_details),
              required_documents_json = CASE WHEN ? != '[]' THEN ? ELSE required_documents_json END,
              submission_deadline = COALESCE(?, submission_deadline),
              estimated_budget = COALESCE(?, estimated_budget),
              source_url = COALESCE(?, source_url),
              notice_status = ?,
              raw_payload_json = COALESCE(?, raw_payload_json),
              last_synced_at = datetime('now'),
              updated_at = datetime('now')
             WHERE id = ?`
          ).run(
            notice.ifbNumber || null,
            notice.title,
            notice.procuringEntity,
            notice.province || null,
            notice.district || null,
            notice.municipality || null,
            notice.address || null,
            notice.contactInfo || null,
            notice.procurementCategory || null,
            notice.productCategory || 'Others',
            notice.tenderType || 'BOQ',
            notice.productDetails || null,
            reqDocsJson,
            reqDocsJson,
            notice.submissionDeadline || null,
            notice.estimatedBudget ?? null,
            notice.sourceUrl || null,
            notice.noticeStatus,
            payloadJson,
            existingGovt.id
          );

          const linkedId = existingGovt.linked_tender_id;
          if (linkedId) {
            db.prepare(
              `UPDATE tenders SET
                tender_name = ?,
                organization_name = ?,
                ifb_number = COALESCE(?, ifb_number),
                submission_deadline = COALESCE(?, submission_deadline),
                province = COALESCE(?, province),
                district = COALESCE(?, district),
                municipality = COALESCE(?, municipality),
                product_category = COALESCE(?, product_category),
                tender_type = COALESCE(?, tender_type),
                estimated_budget = COALESCE(?, estimated_budget),
                source_url = COALESCE(?, source_url),
                is_cancelled = CASE WHEN ? = 'Cancelled' THEN 1 ELSE is_cancelled END,
                lifecycle_status = CASE WHEN ? = 'Cancelled' THEN 'Cancelled' ELSE lifecycle_status END,
                updated_at = datetime('now')
               WHERE id = ?`
            ).run(
              notice.title,
              notice.procuringEntity,
              notice.ifbNumber || notice.govtTenderId,
              notice.submissionDeadline || null,
              notice.province || null,
              notice.district || null,
              notice.municipality || null,
              notice.productCategory || 'Others',
              notice.tenderType || 'BOQ',
              notice.estimatedBudget ?? null,
              notice.sourceUrl || null,
              notice.noticeStatus,
              notice.noticeStatus,
              linkedId
            );

            if (deadlineChanged || notice.noticeStatus === 'Cancelled' || notice.amendmentNote) {
              const amendCount = (
                db.prepare('SELECT COUNT(*) AS cnt FROM tender_amendments WHERE tender_id = ?').get(linkedId) as { cnt: number }
              ).cnt;
              const amendType =
                notice.amendmentType ||
                (notice.noticeStatus === 'Cancelled'
                  ? 'Cancellation'
                  : deadlineChanged
                    ? 'Deadline Extension'
                    : 'Corrigendum');
              db.prepare(
                `INSERT INTO tender_amendments
                 (id, tender_id, govt_tender_id, amendment_number, amendment_type, previous_deadline, new_deadline, description, published_date, source_url, data_source, created_by)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              ).run(
                crypto.randomUUID(),
                linkedId,
                notice.govtTenderId,
                `AMD-${amendCount + 1}`,
                amendType,
                existingGovt.submission_deadline,
                notice.submissionDeadline || existingGovt.submission_deadline,
                notice.amendmentNote ||
                  (notice.noticeStatus === 'Cancelled'
                    ? 'Notice marked Cancelled from synchronized feed.'
                    : deadlineChanged
                      ? `Deadline extended from ${existingGovt.submission_deadline} to ${notice.submissionDeadline}.`
                      : 'Notice details updated from synchronized feed.'),
                new Date().toISOString().slice(0, 10),
                notice.sourceUrl || null,
                options.dataSource,
                options.user?.id || null
              );

              if (notice.noticeStatus === 'Cancelled') {
                db.prepare("UPDATE tender_bids SET lifecycle_status = 'Cancelled', updated_at = datetime('now') WHERE tender_id = ?").run(linkedId);
                db.prepare("UPDATE tender_results SET result_status = 'Cancelled', updated_at = datetime('now') WHERE tender_id = ?").run(linkedId);
              }
            }

            if (hasResultData) {
              const winnerLower = (notice.winningBidder || '').toLowerCase();
              const isSelfWin = winnerLower.includes('birat healthcare');
              const inferredStatus = isSelfWin ? 'Won' : notice.winningBidder ? 'Lost' : 'Under Evaluation';
              db.prepare(
                `UPDATE tender_results SET
                  result_status = CASE WHEN result_status IN ('Won', 'Lost') AND ? = 'Under Evaluation' THEN result_status ELSE ? END,
                  winning_bidder = COALESCE(?, winning_bidder),
                  contract_award_amount = COALESCE(?, contract_award_amount),
                  award_date = COALESCE(?, award_date),
                  is_publicly_disclosed = CASE WHEN ? IS NOT NULL OR ? IS NOT NULL THEN 1 ELSE is_publicly_disclosed END,
                  evaluation_summary = COALESCE(?, evaluation_summary),
                  source_url = COALESCE(?, source_url),
                  data_source = ?,
                  updated_at = datetime('now')
                 WHERE tender_id = ?`
              ).run(
                inferredStatus,
                inferredStatus,
                notice.winningBidder || null,
                notice.contractAwardAmount ?? null,
                notice.awardDate || null,
                notice.winningBidder || null,
                notice.contractAwardAmount ?? null,
                notice.evaluationSummary || null,
                notice.sourceUrl || null,
                options.dataSource,
                linkedId
              );
              if (inferredStatus === 'Won' || inferredStatus === 'Lost') {
                db.prepare("UPDATE tenders SET tender_result = ?, lifecycle_status = ?, updated_at = datetime('now') WHERE id = ? AND tender_result = 'Pending'").run(
                  inferredStatus === 'Won' ? 'Win' : 'Lose',
                  inferredStatus,
                  linkedId
                );
              }
            }

            // Re-run advisory recommendation only if staff hasn't finalized Approved / Not Selected
            const eligRow = db.prepare('SELECT eligibility_status FROM tender_eligibility WHERE tender_id = ?').get(linkedId) as
              | { eligibility_status: string }
              | undefined;
            if (eligRow && !['Approved for Participation', 'Not Selected'].includes(eligRow.eligibility_status)) {
              const ev = evaluateTenderEligibility(notice, profile);
              db.prepare(
                `UPDATE tender_eligibility SET
                  matched_products_json = ?,
                  required_docs_json = ?,
                  matched_docs_json = ?,
                  missing_docs_json = ?,
                  auto_recommendation = ?,
                  eligibility_status = ?,
                  confidence_note = ?,
                  updated_at = datetime('now')
                 WHERE tender_id = ?`
              ).run(
                JSON.stringify(ev.matchedProducts),
                JSON.stringify(ev.requiredDocs),
                JSON.stringify(ev.matchedDocs),
                JSON.stringify(ev.missingDocs),
                ev.autoRecommendation,
                ev.autoRecommendation,
                ev.confidenceNote,
                linkedId
              );
            }
          }

          if (changed) updated += 1;
          continue;
        }

        // Insert new government tender + linked register/eligibility/bid/result rows
        const tenderId = crypto.randomUUID();
        const tenderNumber = nextDocNumber(db, 'tenders', 'tender_number', 'TND');
        const ifbNumber = notice.ifbNumber || notice.govtTenderId;
        const resolvedCategory = notice.productCategory || detectTenderItemCategory(`${notice.title} ${notice.productDetails || ''}`);
        const resolvedType = notice.tenderType || 'BOQ';

        const addressLabel =
          notice.address ||
          [notice.municipality, notice.district, notice.province].filter(Boolean).join(', ') ||
          'Nepal';

        const initialLifecycle = notice.noticeStatus === 'Cancelled' ? 'Cancelled' : 'Published';
        db.prepare(
          `INSERT INTO tenders
           (id, tender_number, tender_name, organization_name, address, contact_info, publication_date, submission_deadline, bid_security_amount, bid_security_status, tender_result, remarks, created_by, source_type, govt_tender_id, ifb_number, tender_type, lifecycle_status, province, district, municipality, product_category, fiscal_year, estimated_budget, source_url, is_cancelled)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'Pending', 'Pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          tenderId,
          tenderNumber,
          notice.title,
          notice.procuringEntity,
          addressLabel,
          notice.contactInfo || 'See official notice',
          pubDate,
          deadline,
          notice.productDetails || null,
          options.user?.id || null,
          options.dataSource,
          notice.govtTenderId,
          ifbNumber,
          resolvedType,
          initialLifecycle,
          notice.province || null,
          notice.district || null,
          notice.municipality || null,
          resolvedCategory,
          fy,
          notice.estimatedBudget ?? null,
          notice.sourceUrl || null,
          notice.noticeStatus === 'Cancelled' ? 1 : 0
        );

        db.prepare(
          `INSERT INTO tender_govt_records
           (id, govt_tender_id, ifb_number, title, procuring_entity, province, district, municipality, address, contact_info, procurement_category, product_category, tender_type, product_details, required_documents_json, publication_date, submission_deadline, estimated_budget, currency, fiscal_year, source_url, data_source, notice_status, raw_payload_json, linked_tender_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          notice.govtTenderId,
          ifbNumber,
          notice.title,
          notice.procuringEntity,
          notice.province || null,
          notice.district || null,
          notice.municipality || null,
          addressLabel,
          notice.contactInfo || null,
          notice.procurementCategory || null,
          resolvedCategory,
          resolvedType,
          notice.productDetails || null,
          reqDocsJson,
          pubDate,
          deadline,
          notice.estimatedBudget ?? null,
          notice.currency || 'NPR',
          fy,
          notice.sourceUrl || null,
          options.dataSource,
          notice.noticeStatus,
          payloadJson,
          tenderId
        );

        if (notice.sourceUrl) {
          db.prepare(
            `INSERT INTO tender_documents (id, tender_id, govt_tender_id, doc_type, title, source_url, uploaded_by)
             VALUES (?, ?, ?, 'Notice Link', ?, ?, ?)`
          ).run(crypto.randomUUID(), tenderId, notice.govtTenderId, `Official Notice — ${notice.govtTenderId}`, notice.sourceUrl, options.user?.id || null);
        }

        const ev = evaluateTenderEligibility(notice, profile);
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
           (id, tender_id, lifecycle_status, bid_prep_status, bid_submission_status, quoted_bid_amount, bid_security_amount, bid_security_status, updated_by)
           VALUES (?, ?, ?, 'Not Started', 'Pending', 0, 0, 'Pending', ?)`
        ).run(`bid-${tenderId}`, tenderId, initialLifecycle, options.user?.id || null);

        const hasResultData = Boolean(notice.winningBidder || (notice.contractAwardAmount !== null && notice.contractAwardAmount !== undefined));
        const winnerLower = (notice.winningBidder || '').toLowerCase();
        const resultStatus =
          notice.noticeStatus === 'Cancelled'
            ? 'Cancelled'
            : hasResultData
              ? winnerLower.includes('birat healthcare')
                ? 'Won'
                : 'Lost'
              : 'Pending';

        db.prepare(
          `INSERT INTO tender_results
           (id, tender_id, result_status, winning_bidder, contract_award_amount, award_date, is_publicly_disclosed, data_source, evaluation_summary, source_url, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          `res-${tenderId}`,
          tenderId,
          resultStatus,
          notice.winningBidder || null,
          notice.contractAwardAmount ?? null,
          notice.awardDate || null,
          hasResultData ? 1 : 0,
          options.dataSource,
          notice.evaluationSummary || null,
          notice.sourceUrl || null,
          options.user?.id || null
        );

        inserted += 1;
      } catch {
        failed += 1;
      }
    }

    const finishedAt = new Date().toISOString();
    const status: SyncStatus =
      failed > 0 && inserted + updated > 0 ? 'PARTIAL' : failed > 0 && inserted + updated === 0 ? 'FAILED' : 'SUCCESS';
    db.prepare(
      `INSERT INTO tender_sync_logs
       (id, sync_type, source_name, source_url, status, records_fetched, records_inserted, records_updated, duplicates_skipped, retry_count, error_message, started_at, finished_at, triggered_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      options.syncType,
      options.sourceName,
      options.sourceUrl || null,
      status,
      notices.length,
      inserted,
      updated,
      skipped,
      failed > 0 ? `${failed} record(s) could not be processed due to invalid fields.` : null,
      startedAt,
      finishedAt,
      options.user?.username || 'system'
    );

    if (options.syncType === 'RESULTS') {
      db.prepare("UPDATE tender_sync_settings SET last_result_sync_at = ?, updated_at = datetime('now') WHERE id = 1").run(finishedAt);
    } else if (inserted + updated > 0 || status === 'SUCCESS') {
      db.prepare("UPDATE tender_sync_settings SET last_tender_sync_at = ?, updated_at = datetime('now') WHERE id = 1").run(finishedAt);
    }

    if (options.user) {
      logAudit(
        db,
        options.user.id,
        options.user.username,
        'IMPORT_PPMO_NOTICES',
        'TENDER',
        null,
        `${options.sourceName}: fetched ${notices.length}, inserted ${inserted}, updated ${updated}, skipped ${skipped}`
      );
    }

    return {
      status,
      fetched: notices.length,
      inserted,
      updated,
      duplicatesSkipped: skipped,
      failed,
      finishedAt,
    };
  });

  return result;
}

export const PPMO_CONNECTOR_ADAPTERS: Record<'OFFICIAL_API' | 'PUBLIC_FEED', PpmoConnectorAdapter> = {
  OFFICIAL_API: {
    id: 'OFFICIAL_API',
    label: 'Official PPMO API',
    fetchText: ({ url, allowedHostsCsv, headerName }) =>
      fetchAuthorizedText(url, allowedHostsCsv, headerName, true),
  },
  PUBLIC_FEED: {
    id: 'PUBLIC_FEED',
    label: 'Authorized Public Feed (No API Key)',
    fetchText: ({ url, allowedHostsCsv, headerName }) =>
      fetchAuthorizedText(url, allowedHostsCsv, headerName, false),
  },
};

export function resolveConnectorStatus(settings: {
  ppmoFeedUrl?: string | null;
  ppmoResultsUrl?: string | null;
  connectorMode?: string | null;
}): {
  connectorKind: ResolvedConnectorKind;
  connectorLabel: string;
  apiKeyConfigured: boolean;
  requiresApiKey: boolean;
  hasFeedUrl: boolean;
  authState: 'API_KEY_CONFIGURED' | 'NO_API_KEY_REQUIRED' | 'OPTIONAL_API_KEY_NOT_SET';
} {
  const apiKeyConfigured = Boolean(getPpmoApiKey());
  const hasFeedUrl = Boolean(settings.ppmoFeedUrl?.trim() || settings.ppmoResultsUrl?.trim());
  const preferred = (settings.connectorMode || 'AUTO').toUpperCase();

  if (!hasFeedUrl) {
    return {
      connectorKind: 'PUBLIC_ACCESS_NOT_CONFIGURED',
      connectorLabel: 'PUBLIC ACCESS / NOT CONFIGURED',
      apiKeyConfigured,
      requiresApiKey: false,
      hasFeedUrl: false,
      authState: apiKeyConfigured ? 'API_KEY_CONFIGURED' : 'OPTIONAL_API_KEY_NOT_SET',
    };
  }

  if (preferred === 'PUBLIC_FEED') {
    return {
      connectorKind: 'PUBLIC_FEED',
      connectorLabel: 'PUBLIC FEED',
      apiKeyConfigured,
      requiresApiKey: false,
      hasFeedUrl: true,
      authState: 'NO_API_KEY_REQUIRED',
    };
  }

  if (preferred === 'OFFICIAL_API') {
    return {
      connectorKind: apiKeyConfigured ? 'OFFICIAL_API' : 'PUBLIC_FEED',
      connectorLabel: apiKeyConfigured ? 'OFFICIAL API' : 'PUBLIC ACCESS / NOT CONFIGURED',
      apiKeyConfigured,
      requiresApiKey: false,
      hasFeedUrl: true,
      authState: apiKeyConfigured ? 'API_KEY_CONFIGURED' : 'OPTIONAL_API_KEY_NOT_SET',
    };
  }

  // AUTO mode: automatically use OFFICIAL_API if deployment secret exists, otherwise PUBLIC_FEED with no key required
  if (apiKeyConfigured) {
    return {
      connectorKind: 'OFFICIAL_API',
      connectorLabel: 'OFFICIAL API',
      apiKeyConfigured: true,
      requiresApiKey: false,
      hasFeedUrl: true,
      authState: 'API_KEY_CONFIGURED',
    };
  }

  return {
    connectorKind: 'PUBLIC_FEED',
    connectorLabel: 'PUBLIC FEED',
    apiKeyConfigured: false,
    requiresApiKey: false,
    hasFeedUrl: true,
    authState: 'NO_API_KEY_REQUIRED',
  };
}

export async function runPpmoSync(
  syncType: 'TENDERS_AMENDMENTS' | 'RESULTS',
  user?: AuthUser | null
) {
  const db = getDb();
  const settings = db.prepare('SELECT * FROM tender_sync_settings WHERE id = 1').get() as {
    ppmo_feed_url: string | null;
    ppmo_results_url: string | null;
    api_key_header_name: string;
    authorized_feed_hosts: string;
    connector_mode?: string;
    max_retries: number;
  };

  const targetUrl = syncType === 'RESULTS' ? settings?.ppmo_results_url : settings?.ppmo_feed_url;
  const startedAt = new Date().toISOString();
  const apiKeyConfigured = Boolean(getPpmoApiKey());

  if (!targetUrl || !targetUrl.trim()) {
    const msg =
      syncType === 'RESULTS'
        ? 'PUBLIC ACCESS / NOT CONFIGURED — No official API key is required to run Yantra ERP. Nepal PPMO/Bolpatra does not publish an open REST API or RSS feed; configure an authorized HTTPS public results feed URL or import official CSV/JSON/Excel files directly.'
        : 'PUBLIC ACCESS / NOT CONFIGURED — No official API key is required to run Yantra ERP. Nepal PPMO/Bolpatra does not publish an open REST API or RSS feed; configure an authorized HTTPS public feed URL or import official CSV/JSON/Excel files directly.';
    db.prepare(
      `INSERT INTO tender_sync_logs
       (id, sync_type, source_name, source_url, status, records_fetched, records_inserted, records_updated, duplicates_skipped, retry_count, error_message, started_at, finished_at, triggered_by)
       VALUES (?, ?, 'PUBLIC ACCESS / NOT CONFIGURED', NULL, 'NOT_CONFIGURED', 0, 0, 0, 0, 0, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), syncType, msg, startedAt, new Date().toISOString(), user?.username || 'scheduler');
    db.prepare(
      "UPDATE tender_sync_settings SET last_portal_status = 'PUBLIC ACCESS / NOT CONFIGURED', updated_at = datetime('now') WHERE id = 1"
    ).run();
    return {
      status: 'NOT_CONFIGURED' as SyncStatus,
      connectorLabel: 'PUBLIC ACCESS / NOT CONFIGURED',
      fetched: 0,
      inserted: 0,
      updated: 0,
      duplicatesSkipped: 0,
      message: msg,
    };
  }

  const preferredMode = (settings.connector_mode || 'AUTO').toUpperCase();
  const adapterKey: 'OFFICIAL_API' | 'PUBLIC_FEED' =
    preferredMode === 'PUBLIC_FEED'
      ? 'PUBLIC_FEED'
      : preferredMode === 'OFFICIAL_API' && apiKeyConfigured
        ? 'OFFICIAL_API'
        : apiKeyConfigured
          ? 'OFFICIAL_API'
          : 'PUBLIC_FEED';
  const adapter = PPMO_CONNECTOR_ADAPTERS[adapterKey];

  const maxRetries = Math.max(0, Math.min(5, Number(settings.max_retries ?? 3)));
  let lastError: unknown = null;
  let attempts = 0;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    attempts = attempt;
    try {
      const text = await adapter.fetchText({
        url: targetUrl,
        allowedHostsCsv: settings.authorized_feed_hosts,
        headerName: settings.api_key_header_name,
      });
      const notices = parseRawNoticesText(text);
      const ingest = ingestNotices(notices, {
        dataSource: 'PPMO_API',
        syncType,
        sourceName: adapter.label,
        sourceUrl: targetUrl,
        user,
      });
      db.prepare("UPDATE tender_sync_settings SET last_portal_status = 'Reachable', updated_at = datetime('now') WHERE id = 1").run();
      return {
        ...ingest,
        connectorLabel: adapter.label,
        retryCount: attempts,
        message: `Synchronized ${ingest.fetched} notice(s) via ${adapter.label}: ${ingest.inserted} new, ${ingest.updated} updated, ${ingest.duplicatesSkipped} unchanged.`,
      };
    } catch (err) {
      lastError = err;
      if (err instanceof BadRequestError) break; // do not retry SSRF/validation errors
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, Math.min(4000, 500 * Math.pow(2, attempt))));
      }
    }
  }

  const errorMessage = lastError instanceof Error ? lastError.message : 'Authorized PPMO feed unavailable';
  const finishedAt = new Date().toISOString();
  const isBlocked = lastError instanceof BadRequestError;
  const logStatus: SyncStatus = isBlocked ? 'FAILED' : 'UNAVAILABLE';
  db.prepare(
    `INSERT INTO tender_sync_logs
     (id, sync_type, source_name, source_url, status, records_fetched, records_inserted, records_updated, duplicates_skipped, retry_count, error_message, started_at, finished_at, triggered_by)
     VALUES (?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), syncType, adapter.label, targetUrl, logStatus, attempts, errorMessage, startedAt, finishedAt, user?.username || 'scheduler');
  db.prepare("UPDATE tender_sync_settings SET last_portal_status = 'Unavailable', updated_at = datetime('now') WHERE id = 1").run();

  return {
    status: logStatus,
    connectorLabel: adapter.label,
    fetched: 0,
    inserted: 0,
    updated: 0,
    duplicatesSkipped: 0,
    retryCount: attempts,
    message: errorMessage,
  };
}

let tenderSyncTimer: ReturnType<typeof setInterval> | null = null;
let resultSyncTimer: ReturnType<typeof setInterval> | null = null;
let activeTenderMin = 0;
let activeResultMin = 0;

export function startPpmoSyncScheduler(): void {
  if (process.env.VERCEL) return;
  try {
    const db = getDb();
    const s = db.prepare('SELECT auto_sync_enabled, tender_sync_interval_min, result_sync_interval_min FROM tender_sync_settings WHERE id = 1').get() as
      | { auto_sync_enabled: number; tender_sync_interval_min: number; result_sync_interval_min: number }
      | undefined;
    if (!s) return;

    const tenderMin = Math.max(5, Math.min(1440, Number(s.tender_sync_interval_min || 15)));
    const resultMin = Math.max(15, Math.min(1440, Number(s.result_sync_interval_min || 60)));

    if (tenderSyncTimer && activeTenderMin !== tenderMin) {
      clearInterval(tenderSyncTimer);
      tenderSyncTimer = null;
    }
    if (resultSyncTimer && activeResultMin !== resultMin) {
      clearInterval(resultSyncTimer);
      resultSyncTimer = null;
    }

    if (!s.auto_sync_enabled) {
      if (tenderSyncTimer) {
        clearInterval(tenderSyncTimer);
        tenderSyncTimer = null;
      }
      if (resultSyncTimer) {
        clearInterval(resultSyncTimer);
        resultSyncTimer = null;
      }
      return;
    }

    if (!tenderSyncTimer) {
      activeTenderMin = tenderMin;
      tenderSyncTimer = setInterval(() => {
        void runPpmoSync('TENDERS_AMENDMENTS', null).catch(() => undefined);
      }, tenderMin * 60_000);
      tenderSyncTimer.unref?.();
    }

    if (!resultSyncTimer) {
      activeResultMin = resultMin;
      resultSyncTimer = setInterval(() => {
        void runPpmoSync('RESULTS', null).catch(() => undefined);
      }, resultMin * 60_000);
      resultSyncTimer.unref?.();
    }
  } catch {
    // Non-fatal: scheduler stays paused if DB is not ready
  }
}
