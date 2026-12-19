import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { seedInitialData } from './seed/seedData.ts';

let dbInstance: Database.Database | null = null;

export function getDbPath(): string {
  const configuredPath = process.env.DB_PATH || './database/data/dipen_erp.db';
  return path.resolve(process.cwd(), configuredPath);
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
  const migrationPath = path.resolve(process.cwd(), 'database/migrations/001_init_schema.sql');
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
}

export function withTransaction<T>(fn: (db: Database.Database) => T): T {
  const db = getDb();
  const tx = db.transaction(() => fn(db));
  return tx.immediate();
}
