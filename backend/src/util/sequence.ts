import type Database from 'better-sqlite3';
import crypto from 'crypto';

export const FISCAL_YEAR_LABEL = '83/84';

function findMaxSuffix(
  rows: Array<{ doc_no: string }>,
  regex: RegExp
): number {
  let maxSeq = 0;
  for (const r of rows) {
    if (!r?.doc_no) continue;
    const match = r.doc_no.match(regex);
    if (match) {
      const n = Number(match[1]);
      if (!Number.isNaN(n) && n > maxSeq) {
        maxSeq = n;
      }
    }
  }
  return maxSeq;
}

/**
 * Generates sequential fiscal-year voucher numbers: e.g. PI-83/84-0001
 * Uses safe numeric max lookup rather than lexicographical sort.
 */
export function nextDocNumber(
  db: Database.Database,
  table: string,
  column: string,
  prefix: string,
  useFiscalYear = true
): string {
  const fullPrefix = useFiscalYear ? `${prefix}-${FISCAL_YEAR_LABEL}-` : `${prefix}-`;
  const rows = db
    .prepare(`SELECT ${column} AS doc_no FROM ${table} WHERE ${column} LIKE ?`)
    .all(`${fullPrefix}%`) as Array<{ doc_no: string }>;

  const escaped = fullPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const maxSeq = findMaxSuffix(rows, new RegExp(`^${escaped}(\\d+)$`));
  return `${fullPrefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

/**
 * Generates BOM voucher numbers:
 * - WIP -> Routine-WIP-0001
 * - FG  -> Routine-0001 (strictly excludes Routine-WIP-*)
 */
export function nextBomCode(db: Database.Database, bomType: 'WIP' | 'FG'): string {
  if (bomType === 'WIP') {
    const rows = db
      .prepare(`SELECT bom_code AS doc_no FROM bom WHERE bom_code LIKE 'Routine-WIP-%'`)
      .all() as Array<{ doc_no: string }>;
    const maxSeq = findMaxSuffix(rows, /^Routine-WIP-(\d+)$/);
    return `Routine-WIP-${String(maxSeq + 1).padStart(4, '0')}`;
  }

  const rows = db
    .prepare(`SELECT bom_code AS doc_no FROM bom WHERE bom_code LIKE 'Routine-%' AND bom_code NOT LIKE 'Routine-WIP-%'`)
    .all() as Array<{ doc_no: string }>;
  const maxSeq = findMaxSuffix(rows, /^Routine-(\d+)$/);
  return `Routine-${String(maxSeq + 1).padStart(4, '0')}`;
}

/**
 * Generates successor codes for setup/master entities (e.g., ITM-0001, SUP-0001, FF-0001, WH-0001, CUS-0001).
 * Inspects matching prefix codes AND preserves padding width if existing codes use >= padLength digits.
 */
export function nextMasterCode(
  db: Database.Database,
  table: string,
  column: string,
  prefix: string,
  padLength = 4
): string {
  const rows = db
    .prepare(`SELECT ${column} AS doc_no FROM ${table} WHERE ${column} LIKE ?`)
    .all(`${prefix}-%`) as Array<{ doc_no: string }>;

  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const maxSeq = findMaxSuffix(rows, new RegExp(`^${escaped}-(\\d+)$`, 'i'));
  return `${prefix}-${String(maxSeq + 1).padStart(padLength, '0')}`;
}

export function peekNextCode(db: Database.Database, entity: string): string {
  switch (entity.toLowerCase()) {
    case 'indent':
      return nextDocNumber(db, 'indents', 'indent_number', 'PI');
    case 'quotation':
      return nextDocNumber(db, 'quotations', 'quotation_number', 'QTN');
    case 'po':
      return nextDocNumber(db, 'purchase_orders', 'po_number', 'PO');
    case 'payment':
      return nextDocNumber(db, 'payments', 'payment_number', 'PAY');
    case 'receipt':
      return nextDocNumber(db, 'payments', 'payment_number', 'REC');
    case 'freight_quotation':
      return nextDocNumber(db, 'freight_quotations', 'quotation_number', 'Frieght');
    case 'shipment':
      return nextDocNumber(db, 'shipments', 'shipment_number', 'SHP');
    case 'tender':
      return nextDocNumber(db, 'tenders', 'tender_number', 'TND');
    case 'bom_wip':
      return nextBomCode(db, 'WIP');
    case 'bom_fg':
      return nextBomCode(db, 'FG');
    case 'prod_order':
      return nextDocNumber(db, 'production_orders', 'prod_order_number', 'PRO');
    case 'prod_issue':
      return nextDocNumber(db, 'production_issues', 'issue_number', 'PIP');
    case 'prod_receipt':
      return nextDocNumber(db, 'production_receipts', 'receipt_number', 'PRP');
    case 'grn':
      return nextDocNumber(db, 'grn', 'grn_number', 'GRN');
    case 'dispatch':
      return nextDocNumber(db, 'dispatch', 'dispatch_number', 'DSP');
    case 'adjustment':
      return nextDocNumber(db, 'inventory_transactions', 'reference_number', 'ADJ');
    case 'item':
      return nextMasterCode(db, 'items', 'item_code', 'ITM', 4);
    case 'supplier':
      return nextMasterCode(db, 'suppliers', 'supplier_code', 'SUP', 4);
    case 'freight_forwarder':
      return nextMasterCode(db, 'freight_forwarders', 'code', 'FF', 4);
    case 'warehouse':
      return nextMasterCode(db, 'warehouses', 'code', 'WH', 4);
    case 'customer':
      return nextMasterCode(db, 'customers', 'code', 'CUS', 4);
    default:
      return '';
  }
}

export function getExchangeRateToNpr(
  db: Database.Database,
  currencyCode: string,
  asOfDate?: string
): number {
  const code = currencyCode.toUpperCase();
  if (code === 'NPR') return 1.0;

  const columnMap: Record<string, string> = {
    USD: 'usd_rate',
    INR: 'inr_rate',
    EUR: 'eur_rate',
    GBP: 'gbp_rate',
    CNY: 'cny_rate',
  };
  const col = columnMap[code];
  if (col) {
    try {
      const normalizedDate = asOfDate ? asOfDate.slice(0, 10) : '';
      const histRow = normalizedDate
        ? (db
            .prepare(
              `SELECT ${col} AS rate_val
               FROM exchange_rate_history
               WHERE effective_date <= ?
               ORDER BY effective_date DESC
               LIMIT 1`
            )
            .get(normalizedDate) as { rate_val: number } | undefined)
        : (db
            .prepare(
              `SELECT ${col} AS rate_val
               FROM exchange_rate_history
               ORDER BY effective_date DESC
               LIMIT 1`
            )
            .get() as { rate_val: number } | undefined);

      if (histRow && Number(histRow.rate_val) > 0) {
        return Number(histRow.rate_val);
      }

      // If requested date precedes the earliest configured row, fall back to earliest history row
      if (normalizedDate) {
        const earliestRow = db
          .prepare(
            `SELECT ${col} AS rate_val
             FROM exchange_rate_history
             ORDER BY effective_date ASC
             LIMIT 1`
          )
          .get() as { rate_val: number } | undefined;
        if (earliestRow && Number(earliestRow.rate_val) > 0) {
          return Number(earliestRow.rate_val);
        }
      }
    } catch {
      // Fall back to legacy exchange_rates table if history table isn't initialized yet
    }
  }

  const row = db
    .prepare('SELECT rate_to_npr FROM exchange_rates WHERE currency_code = ?')
    .get(code) as { rate_to_npr: number } | undefined;
  return row ? Number(row.rate_to_npr) : 1.0;
}

export function logAudit(
  db: Database.Database,
  userId: string | null,
  username: string,
  action: string,
  module: string,
  entityId: string | null,
  details: string
): void {
  db.prepare(
    'INSERT INTO audit_logs (id, user_id, username, action, module, entity_id, details) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(crypto.randomUUID(), userId, username, action, module, entityId, details);
}
