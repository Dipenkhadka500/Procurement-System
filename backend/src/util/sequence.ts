import type Database from 'better-sqlite3';
import crypto from 'crypto';

export function nextDocNumber(
  db: Database.Database,
  table: string,
  column: string,
  prefix: string
): string {
  const year = new Date().getFullYear();
  const fullPrefix = `${prefix}-${year}-`;
  const row = db
    .prepare(`SELECT ${column} AS doc_no FROM ${table} WHERE ${column} LIKE ? ORDER BY ${column} DESC LIMIT 1`)
    .get(`${fullPrefix}%`) as { doc_no: string } | undefined;

  let seq = 1;
  if (row?.doc_no) {
    const parts = row.doc_no.split('-');
    const lastNum = Number(parts[parts.length - 1]);
    if (!Number.isNaN(lastNum)) {
      seq = lastNum + 1;
    }
  }
  return `${fullPrefix}${String(seq).padStart(4, '0')}`;
}

export function getExchangeRateToNpr(db: Database.Database, currencyCode: string): number {
  const code = currencyCode.toUpperCase();
  if (code === 'NPR') return 1.0;
  const row = db
    .prepare('SELECT rate_to_npr FROM exchange_rates WHERE currency_code = ?')
    .get(code) as { rate_to_npr: number } | undefined;
  return row ? row.rate_to_npr : 1.0;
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
