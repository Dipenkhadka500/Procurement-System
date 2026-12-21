import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { seedInitialData } from './seed/seedData.ts';

let dbInstance: Database.Database | null = null;

export function getDbPath(): string {
  const configuredPath =
    process.env.DB_PATH ||
    (process.env.VERCEL ? '/tmp/dipen_erp.db' : './database/data/dipen_erp.db');
  return path.isAbsolute(configuredPath)
    ? configuredPath
    : path.resolve(process.cwd(), configuredPath);
}

export function getDb(): Database.Database {
  if (dbInstance) {
    return dbInstance;
  }

  const dbFilePath = getDbPath();
  const dbDir = path.dirname(dbFilePath);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }

  const db = new Database(dbFilePath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  runMigrations(db);
  seedInitialData(db);

  dbInstance = db;
  return db;
}

function ensureColumn(db: Database.Database, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function runMigrations(db: Database.Database): void {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidatePaths = [
    ...(process.env.DIPEN_MIGRATION_PATH ? [process.env.DIPEN_MIGRATION_PATH] : []),
    path.resolve(process.cwd(), 'database/migrations/001_init_schema.sql'),
    path.resolve(moduleDir, 'migrations/001_init_schema.sql'),
    path.resolve(moduleDir, '../database/migrations/001_init_schema.sql'),
  ];
  const migrationPath = candidatePaths.find((p) => fs.existsSync(p));
  if (!migrationPath) {
    throw new Error('Could not locate database/migrations/001_init_schema.sql');
  }
  const sql = fs.readFileSync(migrationPath, 'utf-8');
  db.exec(sql);

  // Safe idempotent schema upgrades for existing databases
  ensureColumn(db, 'inventory_transactions', 'cost_basis', "TEXT DEFAULT 'STANDARD'");
  ensureColumn(db, 'inventory_transactions', 'overhead_details', 'TEXT');
  ensureColumn(db, 'production_receipts', 'material_issue_cost', 'REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'production_receipts', 'packing_cost_per_unit', 'REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'production_receipts', 'electricity_cost_per_unit', 'REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'production_receipts', 'transport_cost_per_unit', 'REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'production_receipts', 'overhead_cost_per_unit', 'REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'bom', 'bom_type', "TEXT NOT NULL DEFAULT 'FG'");
  ensureColumn(db, 'bom', 'total_overhead_cost', 'REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'bom', 'total_actual_output_qty', 'REAL');
  ensureColumn(db, 'bom', 'updated_at', 'TEXT');
  ensureColumn(db, 'bom_items', 'spec_width', 'TEXT');
  ensureColumn(db, 'bom_items', 'spec_length', 'TEXT');
  ensureColumn(db, 'bom_items', 'spec_gsm', 'TEXT');
  ensureColumn(db, 'bom_items', 'rate_source', "TEXT DEFAULT 'FIFO'");
  ensureColumn(db, 'bom_items', 'overhead_per_unit', 'REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'bom_items', 'actual_qty', 'REAL');
  ensureColumn(db, 'shipments', 'freight_quotation_id', 'TEXT');

  // Freight Forwarder Quotations (after LC/TT Payment, before Import Shipments)
  db.exec(`
    CREATE TABLE IF NOT EXISTS freight_quotations (
      id TEXT PRIMARY KEY,
      quotation_number TEXT NOT NULL UNIQUE,
      quotation_date TEXT NOT NULL,
      etd_date TEXT,
      payment_id TEXT NOT NULL REFERENCES payments(id),
      po_id TEXT REFERENCES purchase_orders(id),
      freight_forwarder_id TEXT NOT NULL REFERENCES freight_forwarders(id),
      dealing_person_name TEXT NOT NULL,
      contact_number TEXT NOT NULL,
      origin_label TEXT DEFAULT 'Supplier Port to Kolkata',
      container_info TEXT,
      sea_freight_usd REAL NOT NULL DEFAULT 0,
      lorry_freight_inr REAL NOT NULL DEFAULT 0,
      usd_rate_npr REAL NOT NULL DEFAULT 1,
      inr_rate_npr REAL NOT NULL DEFAULT 1,
      sea_freight_npr REAL NOT NULL DEFAULT 0,
      lorry_freight_npr REAL NOT NULL DEFAULT 0,
      total_cost_npr REAL NOT NULL DEFAULT 0,
      shipping_line TEXT,
      free_time_days INTEGER NOT NULL DEFAULT 14,
      remarks TEXT,
      approval_status TEXT NOT NULL DEFAULT 'Pending' CHECK (approval_status IN ('Pending', 'Approved', 'Rejected')),
      approved_by TEXT REFERENCES users(id),
      approved_at TEXT,
      created_by TEXT REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_freight_quotations_payment ON freight_quotations(payment_id);
  `);

  // Internal server-only runtime store (never returned by any API endpoint)
  db.exec(`
    CREATE TABLE IF NOT EXISTS _internal_runtime (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Create FIFO cost layers table if missing (derived & synchronized with OPENING and GRN_RECEIPT)
  db.exec(`
    CREATE TABLE IF NOT EXISTS inventory_cost_layers (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL REFERENCES items(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      source_type TEXT NOT NULL CHECK (source_type IN ('OPENING', 'GRN_RECEIPT', 'ADJUSTMENT')),
      source_txn_id TEXT REFERENCES inventory_transactions(id),
      layer_date TEXT NOT NULL,
      original_qty REAL NOT NULL,
      remaining_qty REAL NOT NULL CHECK (remaining_qty >= 0),
      unit_cost_npr REAL NOT NULL,
      batch_number TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_cost_layers_fifo ON inventory_cost_layers(item_id, warehouse_id, layer_date, created_at);
  `);

  // Backfill FIFO cost layers once from existing OPENING / GRN_RECEIPT transactions if table is empty
  const layerCount = db.prepare('SELECT COUNT(*) AS cnt FROM inventory_cost_layers').get() as { cnt: number };
  if (layerCount.cnt === 0) {
    const receipts = db
      .prepare(
        `SELECT id, item_id, warehouse_id, txn_type, txn_date, in_qty, unit_rate, batch_number
         FROM inventory_transactions
         WHERE txn_type IN ('OPENING', 'GRN_RECEIPT') AND in_qty > 0
         ORDER BY txn_date ASC, created_at ASC`
      )
      .all() as Array<{
        id: string;
        item_id: string;
        warehouse_id: string;
        txn_type: string;
        txn_date: string;
        in_qty: number;
        unit_rate: number;
        batch_number: string | null;
      }>;

    const insertLayer = db.prepare(
      `INSERT INTO inventory_cost_layers
       (id, item_id, warehouse_id, source_type, source_txn_id, layer_date, original_qty, remaining_qty, unit_cost_npr, batch_number)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const r of receipts) {
      insertLayer.run(
        `lyr-${r.id}`,
        r.item_id,
        r.warehouse_id,
        r.txn_type,
        r.id,
        r.txn_date,
        r.in_qty,
        r.in_qty,
        r.unit_rate,
        r.batch_number
      );
    }

    // Consume already-posted PROD_ISSUE quantities using FIFO order so layers stay reconciled
    const issues = db
      .prepare(
        `SELECT item_id, warehouse_id, out_qty FROM inventory_transactions
         WHERE txn_type = 'PROD_ISSUE' AND out_qty > 0
         ORDER BY txn_date ASC, created_at ASC`
      )
      .all() as Array<{ item_id: string; warehouse_id: string; out_qty: number }>;

    for (const iss of issues) {
      let rem = iss.out_qty;
      const openLayers = db
        .prepare(
          `SELECT id, remaining_qty FROM inventory_cost_layers
           WHERE item_id = ? AND warehouse_id = ? AND remaining_qty > 0
           ORDER BY layer_date ASC, created_at ASC`
        )
        .all(iss.item_id, iss.warehouse_id) as Array<{ id: string; remaining_qty: number }>;
      for (const lyr of openLayers) {
        if (rem <= 0) break;
        const take = Math.min(rem, lyr.remaining_qty);
        db.prepare('UPDATE inventory_cost_layers SET remaining_qty = remaining_qty - ? WHERE id = ?').run(take, lyr.id);
        rem -= take;
      }
    }

    // Label existing transactions with accurate cost_basis
    db.exec(`
      UPDATE inventory_transactions SET cost_basis = 'OPENING' WHERE txn_type = 'OPENING';
      UPDATE inventory_transactions SET cost_basis = 'GRN_LANDED' WHERE txn_type = 'GRN_RECEIPT';
      UPDATE inventory_transactions SET cost_basis = 'FIFO' WHERE txn_type = 'PROD_ISSUE';
      UPDATE inventory_transactions SET cost_basis = 'ISSUE_PLUS_OVERHEAD' WHERE txn_type = 'PROD_RECEIPT';
      UPDATE inventory_transactions SET cost_basis = 'BILLING_RATE' WHERE txn_type = 'DISPATCH';
      UPDATE inventory_transactions SET cost_basis = 'ADJUSTMENT' WHERE txn_type = 'ADJUSTMENT';
    `);
  }

  // Date-wise Currency Exchange Rate History (Base: NPR)
  db.exec(`
    CREATE TABLE IF NOT EXISTS exchange_rate_history (
      id TEXT PRIMARY KEY,
      effective_date TEXT NOT NULL UNIQUE,
      usd_rate REAL NOT NULL,
      inr_rate REAL NOT NULL,
      eur_rate REAL NOT NULL,
      gbp_rate REAL NOT NULL,
      cny_rate REAL NOT NULL,
      remarks TEXT,
      updated_by TEXT,
      updated_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_fx_history_date ON exchange_rate_history(effective_date DESC);
  `);

  // Ensure GBP exists in legacy exchange_rates table as well
  db.prepare(
    `INSERT OR IGNORE INTO exchange_rates (id, currency_code, currency_name, rate_to_npr, effective_date)
     VALUES (?, 'GBP', 'British Pound Sterling', 172.80, ?)`
  ).run(crypto.randomUUID(), '2026-11-16');

  // Seed baseline date-wise exchange rate row once from existing exchange_rates
  const fxHistoryCount = db
    .prepare('SELECT COUNT(*) AS cnt FROM exchange_rate_history')
    .get() as { cnt: number };
  if (fxHistoryCount.cnt === 0) {
    const legacyRates = db
      .prepare('SELECT currency_code, rate_to_npr, effective_date FROM exchange_rates')
      .all() as Array<{ currency_code: string; rate_to_npr: number; effective_date: string }>;
    const rateMap = new Map<string, number>();
    let earliestDate = '';
    for (const row of legacyRates) {
      rateMap.set(row.currency_code.toUpperCase(), Number(row.rate_to_npr));
      if (row.effective_date && (!earliestDate || row.effective_date < earliestDate)) {
        earliestDate = row.effective_date.slice(0, 10);
      }
    }
    const baselineDate = earliestDate || '2026-11-16';
    db.prepare(
      `INSERT INTO exchange_rate_history
       (id, effective_date, usd_rate, inr_rate, eur_rate, gbp_rate, cny_rate, remarks, updated_by, updated_by_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'system')`
    ).run(
      crypto.randomUUID(),
      baselineDate,
      rateMap.get('USD') ?? 135.5,
      rateMap.get('INR') ?? 1.6015,
      rateMap.get('EUR') ?? 146.2,
      rateMap.get('GBP') ?? 172.8,
      rateMap.get('CNY') ?? 18.6,
      'Initial baseline exchange rate'
    );
  }
}

export function withTransaction<T>(fn: (db: Database.Database) => T): T {
  const db = getDb();
  const tx = db.transaction(() => fn(db));
  return tx.immediate();
}
