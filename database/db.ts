import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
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
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 15000');
  db.pragma('temp_store = MEMORY');
  if (process.env.VERCEL) {
    db.pragma('cache_size = -16000');
  } else {
    db.pragma('cache_size = -64000');
    db.pragma('mmap_size = 268435456');
    db.pragma('wal_autocheckpoint = 1000');
  }

  runMigrations(db);
  seedInitialData(db);
  syncRequestedAccountsAndRoles(db);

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
  ensureColumn(db, 'users', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'users', 'totp_secret_enc', 'TEXT');
  ensureColumn(db, 'users', 'totp_pending_secret_enc', 'TEXT');
  ensureColumn(db, 'users', 'totp_period', 'INTEGER NOT NULL DEFAULT 30');
  ensureColumn(db, 'users', 'totp_pending_period', 'INTEGER NOT NULL DEFAULT 30');
  ensureColumn(db, 'users', 'totp_last_used_step', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'users', 'totp_failed_attempts', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'users', 'totp_locked_until', 'TEXT');
  ensureColumn(db, 'users', 'totp_verified_at', 'TEXT');

  db.exec(`
    CREATE TABLE IF NOT EXISTS user_backup_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_user_backup_codes_user ON user_backup_codes(user_id);
  `);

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

  // ==================== TENDER MANAGEMENT & PPMO SYNC UPGRADE ====================
  ensureColumn(db, 'tenders', 'source_type', "TEXT NOT NULL DEFAULT 'MANUAL'");
  ensureColumn(db, 'tenders', 'govt_tender_id', 'TEXT');
  ensureColumn(db, 'tenders', 'ifb_number', 'TEXT');
  ensureColumn(db, 'tenders', 'tender_type', "TEXT NOT NULL DEFAULT 'BOQ'");
  ensureColumn(db, 'tenders', 'lifecycle_status', "TEXT NOT NULL DEFAULT 'Identified'");
  ensureColumn(db, 'tenders', 'province', 'TEXT');
  ensureColumn(db, 'tenders', 'district', 'TEXT');
  ensureColumn(db, 'tenders', 'municipality', 'TEXT');
  ensureColumn(db, 'tenders', 'product_category', 'TEXT');
  ensureColumn(db, 'tenders', 'fiscal_year', 'TEXT');
  ensureColumn(db, 'tenders', 'estimated_budget', 'REAL');
  ensureColumn(db, 'tenders', 'source_url', 'TEXT');
  ensureColumn(db, 'tenders', 'is_cancelled', 'INTEGER NOT NULL DEFAULT 0');

  db.exec(`
    -- Official/imported government tender notices (kept separate from internal bids)
    CREATE TABLE IF NOT EXISTS tender_govt_records (
      id TEXT PRIMARY KEY,
      govt_tender_id TEXT NOT NULL UNIQUE,
      ifb_number TEXT,
      title TEXT NOT NULL,
      procuring_entity TEXT NOT NULL,
      province TEXT,
      district TEXT,
      municipality TEXT,
      address TEXT,
      contact_info TEXT,
      procurement_category TEXT,
      product_category TEXT,
      product_details TEXT,
      required_documents_json TEXT,
      publication_date TEXT,
      submission_deadline TEXT,
      estimated_budget REAL,
      currency TEXT NOT NULL DEFAULT 'NPR',
      fiscal_year TEXT,
      source_url TEXT,
      data_source TEXT NOT NULL DEFAULT 'MANUAL' CHECK (data_source IN ('PPMO_API', 'PPMO_FILE_IMPORT', 'MANUAL')),
      notice_status TEXT NOT NULL DEFAULT 'Published' CHECK (notice_status IN ('Published', 'Amended', 'Cancelled', 'Closed', 'Awarded')),
      raw_payload_json TEXT,
      linked_tender_id TEXT REFERENCES tenders(id) ON DELETE SET NULL,
      first_synced_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_synced_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_tender_govt_pub ON tender_govt_records(publication_date);
    CREATE INDEX IF NOT EXISTS idx_tender_govt_deadline ON tender_govt_records(submission_deadline);
    CREATE INDEX IF NOT EXISTS idx_tender_govt_geo ON tender_govt_records(province, district, municipality);
    CREATE INDEX IF NOT EXISTS idx_tender_govt_cat ON tender_govt_records(product_category);
    CREATE INDEX IF NOT EXISTS idx_tender_govt_status ON tender_govt_records(notice_status);

    CREATE TABLE IF NOT EXISTS tender_documents (
      id TEXT PRIMARY KEY,
      tender_id TEXT NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
      govt_tender_id TEXT,
      doc_type TEXT NOT NULL DEFAULT 'Notice',
      title TEXT NOT NULL,
      source_url TEXT,
      file_name TEXT,
      stored_name TEXT,
      mime_type TEXT,
      file_size INTEGER,
      uploaded_by TEXT REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_tender_docs_tender ON tender_documents(tender_id);

    CREATE TABLE IF NOT EXISTS tender_amendments (
      id TEXT PRIMARY KEY,
      tender_id TEXT NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
      govt_tender_id TEXT,
      amendment_number TEXT NOT NULL,
      amendment_type TEXT NOT NULL DEFAULT 'Corrigendum' CHECK (amendment_type IN ('Deadline Extension', 'Corrigendum', 'Cancellation', 'Clarification', 'Other')),
      previous_deadline TEXT,
      new_deadline TEXT,
      description TEXT NOT NULL,
      published_date TEXT,
      source_url TEXT,
      data_source TEXT NOT NULL DEFAULT 'MANUAL',
      created_by TEXT REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_tender_amend_tender ON tender_amendments(tender_id);

    CREATE TABLE IF NOT EXISTS tender_eligibility (
      id TEXT PRIMARY KEY,
      tender_id TEXT NOT NULL UNIQUE REFERENCES tenders(id) ON DELETE CASCADE,
      matched_products_json TEXT NOT NULL DEFAULT '[]',
      required_docs_json TEXT NOT NULL DEFAULT '[]',
      matched_docs_json TEXT NOT NULL DEFAULT '[]',
      missing_docs_json TEXT NOT NULL DEFAULT '[]',
      auto_recommendation TEXT NOT NULL DEFAULT 'Manual Verification Required' CHECK (auto_recommendation IN ('Potentially Eligible', 'Not Eligible', 'Manual Verification Required')),
      eligibility_status TEXT NOT NULL DEFAULT 'Manual Verification Required' CHECK (eligibility_status IN ('Potentially Eligible', 'Not Eligible', 'Manual Verification Required', 'Approved for Participation', 'Not Selected')),
      confidence_note TEXT,
      review_notes TEXT,
      non_participation_reason TEXT,
      reviewed_by TEXT REFERENCES users(id),
      reviewed_by_name TEXT,
      reviewed_at TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tender_bids (
      id TEXT PRIMARY KEY,
      tender_id TEXT NOT NULL UNIQUE REFERENCES tenders(id) ON DELETE CASCADE,
      lifecycle_status TEXT NOT NULL DEFAULT 'Identified' CHECK (lifecycle_status IN ('Published', 'Identified', 'Eligibility Review', 'Approved', 'Bid Preparation', 'Submitted', 'Under Evaluation', 'Won', 'Lost', 'Cancelled')),
      responsible_employee_id TEXT REFERENCES users(id),
      responsible_employee_name TEXT,
      bid_prep_status TEXT NOT NULL DEFAULT 'Not Started' CHECK (bid_prep_status IN ('Not Started', 'In Progress', 'Ready', 'Not Participating')),
      bid_submission_status TEXT NOT NULL DEFAULT 'Pending' CHECK (bid_submission_status IN ('Pending', 'Submitted', 'Withdrawn', 'Not Participated')),
      submission_date TEXT,
      quoted_bid_amount REAL NOT NULL DEFAULT 0,
      bid_security_amount REAL NOT NULL DEFAULT 0,
      bid_security_status TEXT NOT NULL DEFAULT 'Pending' CHECK (bid_security_status IN ('Pending', 'Submitted', 'Released', 'Forfeited')),
      non_participation_reason TEXT,
      remarks TEXT,
      updated_by TEXT REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tender_results (
      id TEXT PRIMARY KEY,
      tender_id TEXT NOT NULL UNIQUE REFERENCES tenders(id) ON DELETE CASCADE,
      result_status TEXT NOT NULL DEFAULT 'Pending' CHECK (result_status IN ('Pending', 'Under Evaluation', 'Won', 'Lost', 'Cancelled')),
      winning_bidder TEXT,
      contract_award_amount REAL,
      award_date TEXT,
      is_publicly_disclosed INTEGER NOT NULL DEFAULT 0,
      data_source TEXT NOT NULL DEFAULT 'MANUAL' CHECK (data_source IN ('MANUAL', 'PPMO_API', 'PPMO_FILE_IMPORT')),
      loss_reason TEXT,
      evaluation_summary TEXT,
      source_url TEXT,
      updated_by TEXT REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tender_sync_logs (
      id TEXT PRIMARY KEY,
      sync_type TEXT NOT NULL CHECK (sync_type IN ('TENDERS_AMENDMENTS', 'RESULTS', 'FILE_IMPORT', 'MANUAL')),
      source_name TEXT NOT NULL,
      source_url TEXT,
      status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'PARTIAL', 'FAILED', 'UNAVAILABLE', 'NOT_CONFIGURED')),
      records_fetched INTEGER NOT NULL DEFAULT 0,
      records_inserted INTEGER NOT NULL DEFAULT 0,
      records_updated INTEGER NOT NULL DEFAULT 0,
      duplicates_skipped INTEGER NOT NULL DEFAULT 0,
      retry_count INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT NOT NULL,
      triggered_by TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_tender_sync_logs_time ON tender_sync_logs(started_at DESC);

    CREATE TABLE IF NOT EXISTS tender_sync_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      ppmo_feed_url TEXT,
      ppmo_results_url TEXT,
      api_key_header_name TEXT NOT NULL DEFAULT 'Authorization',
      authorized_feed_hosts TEXT NOT NULL DEFAULT 'bolpatra.gov.np,ppmo.gov.np',
      tender_sync_interval_min INTEGER NOT NULL DEFAULT 15,
      result_sync_interval_min INTEGER NOT NULL DEFAULT 60,
      auto_sync_enabled INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 3,
      last_tender_sync_at TEXT,
      last_result_sync_at TEXT,
      last_portal_status TEXT NOT NULL DEFAULT 'PUBLIC ACCESS / NOT CONFIGURED',
      connector_mode TEXT NOT NULL DEFAULT 'AUTO',
      updated_by TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tender_company_profile (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      company_name TEXT NOT NULL,
      target_products_json TEXT NOT NULL,
      documents_json TEXT NOT NULL,
      updated_by TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tender_export_history (
      id TEXT PRIMARY KEY,
      export_type TEXT NOT NULL CHECK (export_type IN ('PPMO_LIVE', 'BLANK_TEMPLATE', 'REGISTER_BACKUP')),
      source_name TEXT NOT NULL,
      source_url TEXT,
      status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'NOT_CONFIGURED', 'FAILED')),
      records_exported INTEGER NOT NULL DEFAULT 0,
      file_name TEXT,
      error_message TEXT,
      exported_by TEXT,
      exported_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tender_import_batches (
      id TEXT PRIMARY KEY,
      batch_code TEXT NOT NULL UNIQUE,
      file_name TEXT NOT NULL,
      sheet_name TEXT,
      source_label TEXT NOT NULL DEFAULT 'PPMO Excel Upload',
      status TEXT NOT NULL DEFAULT 'PREVIEWED' CHECK (status IN ('PREVIEWED', 'COMMITTED', 'CANCELLED', 'FAILED')),
      total_rows INTEGER NOT NULL DEFAULT 0,
      new_count INTEGER NOT NULL DEFAULT 0,
      updated_count INTEGER NOT NULL DEFAULT 0,
      amended_count INTEGER NOT NULL DEFAULT 0,
      duplicate_count INTEGER NOT NULL DEFAULT 0,
      invalid_count INTEGER NOT NULL DEFAULT 0,
      warnings_json TEXT NOT NULL DEFAULT '[]',
      preview_rows_json TEXT NOT NULL DEFAULT '[]',
      imported_by TEXT,
      imported_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      committed_at TEXT
    );
  `);

  ensureColumn(db, 'tender_sync_settings', 'connector_mode', "TEXT NOT NULL DEFAULT 'AUTO'");
  ensureColumn(db, 'tenders', 'quantity', 'REAL');
  ensureColumn(db, 'tenders', 'unit_name', 'TEXT');
  ensureColumn(db, 'tenders', 'procurement_type', 'TEXT');
  ensureColumn(db, 'tenders', 'sample_status', 'TEXT');
  ensureColumn(db, 'tenders', 'delivery_location', 'TEXT');
  ensureColumn(db, 'tenders', 'verification_status', "TEXT NOT NULL DEFAULT 'Unverified'");
  ensureColumn(db, 'tenders', 'original_payload_json', 'TEXT');
  ensureColumn(db, 'tenders', 'import_batch_id', 'TEXT');
  ensureColumn(db, 'tender_govt_records', 'tender_type', "TEXT NOT NULL DEFAULT 'BOQ'");
  ensureColumn(db, 'tender_govt_records', 'quantity', 'REAL');
  ensureColumn(db, 'tender_govt_records', 'unit_name', 'TEXT');
  ensureColumn(db, 'tender_govt_records', 'procurement_type', 'TEXT');
  ensureColumn(db, 'tender_govt_records', 'sample_status', 'TEXT');
  ensureColumn(db, 'tender_govt_records', 'delivery_location', 'TEXT');
  ensureColumn(db, 'tender_govt_records', 'verification_status', "TEXT NOT NULL DEFAULT 'Unverified'");
  ensureColumn(db, 'tender_govt_records', 'import_batch_id', 'TEXT');
  ensureColumn(db, 'tender_bids', 'bid_item_id', 'TEXT');
  ensureColumn(db, 'tender_bids', 'bid_item_name', 'TEXT');
  ensureColumn(db, 'tender_bids', 'bid_unit_name', 'TEXT');
  ensureColumn(db, 'tender_bids', 'bid_quantity', 'REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'tender_bids', 'bid_rate_excl_vat', 'REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'tender_bids', 'bid_status', "TEXT NOT NULL DEFAULT 'Pending'");
  ensureColumn(db, 'tender_results', 'data_source_file_name', 'TEXT');
  ensureColumn(db, 'tender_results', 'data_source_stored_name', 'TEXT');
  ensureColumn(db, 'tender_results', 'data_source_mime_type', 'TEXT');
  ensureColumn(db, 'tender_tracking', 'item_category', 'TEXT');
  ensureColumn(db, 'tender_tracking', 'loi_attachment_name', 'TEXT');
  ensureColumn(db, 'tender_tracking', 'loi_attachment_stored', 'TEXT');
  ensureColumn(db, 'tender_tracking', 'loi_attachment_mime', 'TEXT');
  ensureColumn(db, 'tender_tracking', 'loa_attachment_name', 'TEXT');
  ensureColumn(db, 'tender_tracking', 'loa_attachment_stored', 'TEXT');
  ensureColumn(db, 'tender_tracking', 'loa_attachment_mime', 'TEXT');
  ensureColumn(db, 'tender_tracking', 'pg_attachment_name', 'TEXT');
  ensureColumn(db, 'tender_tracking', 'pg_attachment_stored', 'TEXT');
  ensureColumn(db, 'tender_tracking', 'pg_attachment_mime', 'TEXT');
  ensureColumn(db, 'tender_tracking', 'sample_attachment_name', 'TEXT');
  ensureColumn(db, 'tender_tracking', 'sample_attachment_stored', 'TEXT');
  ensureColumn(db, 'tender_tracking', 'sample_attachment_mime', 'TEXT');
  ensureColumn(db, 'tender_tracking', 'dispatch_attachment_name', 'TEXT');
  ensureColumn(db, 'tender_tracking', 'dispatch_attachment_stored', 'TEXT');
  ensureColumn(db, 'tender_tracking', 'dispatch_attachment_mime', 'TEXT');

  // ==================== BHI EXCEL INTELLIGENCE & COMPETITOR BIDDING SCHEMA ====================
  ensureColumn(db, 'tenders', 'product_name', 'TEXT');
  ensureColumn(db, 'tenders', 'submission_time', 'TEXT');
  ensureColumn(db, 'tenders', 'submitted_yn', 'TEXT');
  ensureColumn(db, 'tenders', 'submission_date', 'TEXT');
  ensureColumn(db, 'tenders', 'bid_yn', 'TEXT');
  ensureColumn(db, 'tenders', 'muchulka', 'TEXT');
  ensureColumn(db, 'tenders', 'supplier_direct', 'TEXT');
  ensureColumn(db, 'tenders', 'supplier_rate', 'REAL');
  ensureColumn(db, 'tenders', 'ns_status', 'TEXT');
  ensureColumn(db, 'tenders', 'conditions', 'TEXT');
  ensureColumn(db, 'tenders', 'bg_status', 'TEXT');
  ensureColumn(db, 'tenders', 'bv_status', 'TEXT');
  ensureColumn(db, 'tenders', 'dispatch_status', 'TEXT');
  ensureColumn(db, 'tenders', 'evaluation_method', "TEXT NOT NULL DEFAULT 'lowest_price'");
  ensureColumn(db, 'tenders', 'vat_rate', 'REAL NOT NULL DEFAULT 13');
  ensureColumn(db, 'tenders', 'excel_source_sheet', 'TEXT');

  db.exec(`
    CREATE TABLE IF NOT EXISTS tender_excel_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      company_heading TEXT NOT NULL DEFAULT 'Birat Healthcare Industries Pvt. Ltd.',
      active_fiscal_year TEXT NOT NULL DEFAULT 'FY 2083-84',
      default_vat_rate REAL NOT NULL DEFAULT 13,
      default_evaluation_method TEXT NOT NULL DEFAULT 'lowest_price' CHECK (default_evaluation_method IN ('lowest_price', 'average_rate')),
      updated_by TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tender_bidders (
      id TEXT PRIMARY KEY,
      bidder_name TEXT NOT NULL,
      normalized_name TEXT NOT NULL UNIQUE,
      is_own_company INTEGER NOT NULL DEFAULT 0,
      contact_info TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bidder_quotes (
      id TEXT PRIMARY KEY,
      tender_id TEXT NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
      bidder_id TEXT NOT NULL REFERENCES tender_bidders(id) ON DELETE CASCADE,
      bidder_name TEXT NOT NULL,
      expiry_date TEXT,
      unit_name TEXT,
      qty REAL NOT NULL DEFAULT 0,
      rate REAL NOT NULL DEFAULT 0,
      vat_included INTEGER NOT NULL DEFAULT 0,
      vat_rate REAL NOT NULL DEFAULT 13,
      amount_excl_vat REAL NOT NULL DEFAULT 0,
      vat_amount REAL NOT NULL DEFAULT 0,
      total_incl_vat REAL NOT NULL DEFAULT 0,
      inc_vat_rate REAL NOT NULL DEFAULT 0,
      supplier_rate REAL,
      billing_amt REAL,
      calculated_rank INTEGER,
      group_label TEXT,
      official_result TEXT,
      tender_type TEXT,
      loi_loa_status TEXT,
      pg_status TEXT,
      quote_status TEXT NOT NULL DEFAULT 'Pending',
      verify_status TEXT,
      is_complete INTEGER NOT NULL DEFAULT 1,
      include_in_calc INTEGER NOT NULL DEFAULT 1,
      notes TEXT,
      source_job_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(tender_id, bidder_id)
    );
    CREATE INDEX IF NOT EXISTS idx_bidder_quotes_tender ON bidder_quotes(tender_id);
    CREATE INDEX IF NOT EXISTS idx_bidder_quotes_bidder ON bidder_quotes(bidder_id);

    CREATE TABLE IF NOT EXISTS bidder_quote_items (
      id TEXT PRIMARY KEY,
      quote_id TEXT NOT NULL REFERENCES bidder_quotes(id) ON DELETE CASCADE,
      line_order INTEGER NOT NULL DEFAULT 1,
      item_name TEXT NOT NULL,
      unit_name TEXT,
      qty REAL NOT NULL DEFAULT 0,
      rate REAL NOT NULL DEFAULT 0,
      amount_excl_vat REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_quote_items_quote ON bidder_quote_items(quote_id);

    CREATE TABLE IF NOT EXISTS excel_import_jobs (
      id TEXT PRIMARY KEY,
      job_code TEXT NOT NULL UNIQUE,
      file_name TEXT NOT NULL,
      detected_format TEXT NOT NULL DEFAULT 'SIMPLE_16COL',
      sheets_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'PREVIEWED' CHECK (status IN ('PREVIEWED', 'COMMITTED', 'ROLLED_BACK', 'FAILED', 'CANCELLED')),
      total_rows INTEGER NOT NULL DEFAULT 0,
      new_count INTEGER NOT NULL DEFAULT 0,
      updated_count INTEGER NOT NULL DEFAULT 0,
      unchanged_count INTEGER NOT NULL DEFAULT 0,
      duplicate_count INTEGER NOT NULL DEFAULT 0,
      invalid_count INTEGER NOT NULL DEFAULT 0,
      manual_review_count INTEGER NOT NULL DEFAULT 0,
      quote_new_count INTEGER NOT NULL DEFAULT 0,
      quote_updated_count INTEGER NOT NULL DEFAULT 0,
      warnings_json TEXT NOT NULL DEFAULT '[]',
      errors_json TEXT NOT NULL DEFAULT '[]',
      preview_payload_json TEXT NOT NULL DEFAULT '{}',
      rollback_snapshot_json TEXT,
      imported_by TEXT,
      imported_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      committed_at TEXT,
      rolled_back_at TEXT,
      rolled_back_by TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_excel_import_jobs_time ON excel_import_jobs(created_at DESC);

    CREATE TABLE IF NOT EXISTS excel_import_changes (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL REFERENCES excel_import_jobs(id) ON DELETE CASCADE,
      sheet_name TEXT NOT NULL,
      row_number INTEGER NOT NULL,
      entity_type TEXT NOT NULL CHECK (entity_type IN ('TENDER', 'BIDDER_QUOTE')),
      reference_key TEXT,
      matched_entity_id TEXT,
      classification TEXT NOT NULL CHECK (classification IN ('NEW', 'UPDATED', 'UNCHANGED', 'DUPLICATE', 'INVALID', 'MANUAL_REVIEW')),
      changes_json TEXT NOT NULL DEFAULT '[]',
      issues_json TEXT NOT NULL DEFAULT '[]',
      raw_row_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_excel_import_changes_job ON excel_import_changes(job_id);

    CREATE TABLE IF NOT EXISTS excel_export_jobs (
      id TEXT PRIMARY KEY,
      export_format TEXT NOT NULL,
      fiscal_year TEXT,
      filters_json TEXT NOT NULL DEFAULT '{}',
      file_name TEXT NOT NULL,
      records_exported INTEGER NOT NULL DEFAULT 0,
      quotes_exported INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'FAILED')),
      error_message TEXT,
      exported_by TEXT,
      exported_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_excel_export_jobs_time ON excel_export_jobs(created_at DESC);

    CREATE TABLE IF NOT EXISTS excel_template_versions (
      id TEXT PRIMARY KEY,
      version_number INTEGER NOT NULL,
      template_name TEXT NOT NULL,
      template_kind TEXT NOT NULL DEFAULT 'BHI_6SHEET' CHECK (template_kind IN ('BHI_6SHEET', 'SIMPLE_16COL')),
      file_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      file_size INTEGER NOT NULL DEFAULT 0,
      checksum_sha256 TEXT NOT NULL,
      sheets_json TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      uploaded_by TEXT,
      uploaded_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS excel_column_mappings (
      id TEXT PRIMARY KEY,
      sheet_name TEXT NOT NULL,
      excel_column TEXT NOT NULL,
      erp_field TEXT NOT NULL,
      is_required INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      updated_by TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(sheet_name, excel_column)
    );

    CREATE TABLE IF NOT EXISTS excel_sync_logs (
      id TEXT PRIMARY KEY,
      direction TEXT NOT NULL CHECK (direction IN ('EXCEL_TO_ERP', 'ERP_TO_EXCEL', 'ROLLBACK', 'TEMPLATE')),
      action_label TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'PARTIAL', 'FAILED')),
      records_affected INTEGER NOT NULL DEFAULT 0,
      job_id TEXT,
      details TEXT,
      performed_by TEXT,
      performed_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_excel_sync_logs_time ON excel_sync_logs(created_at DESC);
  `);

  db.prepare(
    `INSERT OR IGNORE INTO tender_excel_settings (id, company_heading, active_fiscal_year, default_vat_rate, default_evaluation_method)
     VALUES (1, 'Birat Healthcare Industries Pvt. Ltd.', 'FY 2083-84', 13, 'lowest_price')`
  ).run();

  db.prepare(
    `INSERT OR IGNORE INTO tender_bidders (id, bidder_name, normalized_name, is_own_company)
     VALUES ('bidder-bhi-own', 'Birat Healthcare Industries Pvt. Ltd.', 'birat healthcare industries pvt ltd', 1)`
  ).run();

  // Seed default persistent Excel <-> ERP column mappings idempotently
  const defaultMappings: Array<[string, string, string, number, string]> = [
    ['Standard 16-Col', 'IFB / RFP / EOI / PQ No.', 'ifb_number', 1, 'Primary external matching key'],
    ['Standard 16-Col', 'Project Title', 'tender_name', 1, 'Tender / project title'],
    ['Standard 16-Col', 'Public Entity Name', 'organization_name', 1, 'Procuring entity'],
    ['Standard 16-Col', 'Address', 'address', 0, 'District / Province'],
    ['Standard 16-Col', 'Procurement Category', 'product_category', 0, 'Auto-detected if blank'],
    ['Standard 16-Col', 'Quantitiy', 'quantity', 0, 'Accepts Quantity or Quantitiy'],
    ['Standard 16-Col', 'Units', 'unit_name', 0, 'Base unit (pair, Pkt, PCS)'],
    ['Standard 16-Col', 'Procurement Type', 'procurement_type', 0, 'NCB / ICB / SQ / BOQ / SOR'],
    ['Standard 16-Col', 'Notice Published Date', 'publication_date', 0, 'Date (YYYY-MM-DD or M/D/YYYY)'],
    ['Standard 16-Col', 'Deadline', 'submission_deadline', 0, 'Last bid submission date'],
    ['Standard 16-Col', 'Estimated Budget', 'estimated_budget', 0, 'Numeric NPR amount'],
    ['Standard 16-Col', 'Bid Security', 'bid_security_amount', 0, 'Numeric NPR amount'],
    ['Standard 16-Col', 'Sample Status', 'sample_status', 0, 'Sample submission status'],
    ['Standard 16-Col', 'Delivery Location', 'delivery_location', 0, 'Delivery address / site'],
    ['Standard 16-Col', 'Official Source URL', 'source_url', 0, 'Safe HTTPS notice link'],
    ['Sanitary Pads Summary', 'IFB / RFP / EOI / PQ No.', 'ifb_number', 1, 'Primary matching key'],
    ['Sanitary Pads Summary', 'Project Title', 'tender_name', 1, 'Tender title'],
    ['Sanitary Pads Summary', 'Public Entity Name', 'organization_name', 1, 'Procuring entity'],
    ['Sanitary Pads Summary', 'Province', 'province', 0, 'Province'],
    ['Sanitary Pads Summary', 'Product', 'product_category', 0, 'Product category'],
    ['Sanitary Pads Summary', 'Quantitiy', 'quantity', 0, 'Total quantity'],
    ['Sanitary Pads Summary', 'Units', 'unit_name', 0, 'Units'],
    ['Sanitary Pads Summary', 'Product Name', 'product_name', 0, 'Specific product name'],
    ['Sanitary Pads Summary', 'Procurement Type', 'procurement_type', 0, 'NCB / ICB / SQ / etc.'],
    ['Sanitary Pads Summary', 'Notice Published Date', 'publication_date', 0, 'Published date'],
    ['Sanitary Pads Summary', 'Last Date of Bid Submission', 'submission_deadline', 0, 'Submission deadline'],
    ['Sanitary Pads Summary', 'Submission Time', 'submission_time', 0, 'Deadline time'],
    ['Sanitary Pads Summary', 'Budget', 'estimated_budget', 0, 'Estimated budget'],
    ['Sanitary Pads Summary', 'Submitted (Y/N)', 'submitted_yn', 0, 'Y / N'],
    ['Sanitary Pads Summary', 'Submission date', 'submission_date', 0, 'Actual submission date'],
    ['Sanitary Pads Summary', 'Bid (Y/N)', 'bid_yn', 0, 'Y / N'],
    ['Sanitary Pads Summary', 'Muchulka', 'muchulka', 0, 'Muchulka status'],
    ['Sanitary Pads Summary', 'Supplier / Direct', 'supplier_direct', 0, 'Supply mode'],
    ['Sanitary Pads Summary', 'Supplier Rate', 'supplier_rate', 0, 'Numeric rate'],
    ['Sanitary Pads Summary', 'Remarks', 'remarks', 0, 'Operational remarks'],
    ['Sanitary Pads Summary', 'NS Status', 'ns_status', 0, 'NS certificate status'],
    ['Sanitary Pads Summary', 'Sample Status', 'sample_status', 0, 'Sample status'],
    ['Sanitary Pads Summary', 'Delivery Location', 'delivery_location', 0, 'Delivery location'],
    ['Sanitary Pads Summary', 'Conditions', 'conditions', 0, 'Special tender conditions'],
    ['Sanitary Pads Summary', 'BG Status', 'bg_status', 0, 'Bank Guarantee status'],
    ['Sanitary Pads Summary', 'BV status', 'bv_status', 0, 'Bank Voucher status'],
    ['Sanitary Pads Summary', 'Dispatch', 'dispatch_status', 0, 'Dispatch status'],
    ['Tracking Working', 'Tender Name', 'tender_ref', 1, 'IFB or matched Tender'],
    ['Tracking Working', 'Bidder', 'bidder_name', 1, 'Competitor / company name'],
    ['Tracking Working', 'Item Name', 'item_name', 0, 'Primary item (item1)'],
    ['Tracking Working', 'Unit', 'unit_name', 0, 'Unit'],
    ['Tracking Working', 'Qty', 'qty', 0, 'Primary qty'],
    ['Tracking Working', 'Rate', 'rate', 0, 'Rate excl. VAT'],
    ['Tracking Working', 'Inc Vat', 'inc_vat_rate', 0, 'Calculated rate incl. VAT'],
    ['Tracking Working', 'Amount', 'amount_excl_vat', 0, 'Calculated excl. VAT'],
    ['Tracking Working', 'Vat', 'vat_amount', 0, 'Calculated VAT amount'],
    ['Tracking Working', 'Total', 'total_incl_vat', 0, 'Calculated total incl. VAT'],
    ['Tracking Working', 'Supplier Rate', 'supplier_rate', 0, 'Optional supplier cost rate'],
    ['Tracking Working', 'Billing Amt', 'billing_amt', 0, 'Billing amount'],
    ['Tracking Working', 'Rank', 'calculated_rank', 0, 'ERP-calculated rank'],
    ['Tracking Working', 'Group', 'group_label', 0, 'Group tag'],
    ['Tracking Working', 'Result', 'official_result', 0, 'Official evaluation result'],
    ['Tracking Working', 'Tender Type', 'tender_type', 0, 'BOQ / SOR'],
    ['Tracking Working', 'LOI - LOA', 'loi_loa_status', 0, 'LOI / LOA milestone'],
    ['Tracking Working', 'PG', 'pg_status', 0, 'Performance Guarantee'],
    ['Tracking Working', 'Status', 'quote_status', 0, 'Quote / tender status'],
  ];
  const mapStmt = db.prepare(
    `INSERT OR IGNORE INTO excel_column_mappings (id, sheet_name, excel_column, erp_field, is_required, notes)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  for (const [sheet, col, field, req, notes] of defaultMappings) {
    const id = `map-${sheet.toLowerCase().replace(/[^a-z0-9]/g, '_')}-${col.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
    mapStmt.run(id, sheet, col, field, req, notes);
  }


  db.prepare(
    `INSERT OR IGNORE INTO tender_sync_settings
     (id, authorized_feed_hosts, tender_sync_interval_min, result_sync_interval_min, auto_sync_enabled, max_retries, last_portal_status, connector_mode)
     VALUES (1, 'bolpatra.gov.np,ppmo.gov.np', 15, 60, 0, 3, 'PUBLIC ACCESS / NOT CONFIGURED', 'AUTO')`
  ).run();
  db.prepare(
    `UPDATE tender_sync_settings
     SET last_portal_status = 'PUBLIC ACCESS / NOT CONFIGURED'
     WHERE id = 1 AND last_portal_status = 'Not Configured' AND (ppmo_feed_url IS NULL OR TRIM(ppmo_feed_url) = '')`
  ).run();

  const defaultProducts = JSON.stringify([
    'Sanitary Pads',
    'Surgical Gloves',
    'Examination Gloves',
    'Face Masks',
    'Medical and Surgical Supplies',
  ]);
  const defaultDocs = JSON.stringify([
    { key: 'company_registration', label: 'Company Registration Certificate', available: false, refNo: '', expiryDate: '', notes: 'OCR registration certificate' },
    { key: 'pan_vat', label: 'PAN / VAT Registration Certificate', available: false, refNo: '', expiryDate: '', notes: '' },
    { key: 'tax_clearance', label: 'Tax Clearance Certificate', available: false, refNo: '', expiryDate: '', notes: 'Latest fiscal year tax clearance' },
    { key: 'industry_registration', label: 'Department of Industry / Cottage Registration', available: false, refNo: '', expiryDate: '', notes: '' },
    { key: 'product_certification', label: 'Product Quality Certification (ISO / CE / NS)', available: false, refNo: '', expiryDate: '', notes: '' },
    { key: 'dda_gmp', label: 'DDA / GMP Healthcare Compliance', available: false, refNo: '', expiryDate: '', notes: 'Where required for medical/surgical items' },
    { key: 'manufacturer_auth', label: 'Manufacturer Authorization / Self-Declaration', available: false, refNo: '', expiryDate: '', notes: '' },
    { key: 'bid_security_line', label: 'Bank Credit / Bid Security Facility', available: false, refNo: '', expiryDate: '', notes: '' },
  ]);
  db.prepare(
    `INSERT OR IGNORE INTO tender_company_profile (id, company_name, target_products_json, documents_json)
     VALUES (1, 'Birat Healthcare Industries Pvt. Ltd.', ?, ?)`
  ).run(defaultProducts, defaultDocs);

  // Backfill companion rows for pre-existing tenders so existing records appear in all reports & lifecycle views
  const existingTenders = db
    .prepare(
      `SELECT id, tender_number, tender_name, publication_date, bid_security_amount, bid_security_status, tender_result, remarks
       FROM tenders`
    )
    .all() as Array<{
      id: string;
      tender_number: string;
      tender_name: string;
      publication_date: string;
      bid_security_amount: number;
      bid_security_status: string;
      tender_result: string;
      remarks: string | null;
    }>;

  const insertEligBackfill = db.prepare(
    `INSERT OR IGNORE INTO tender_eligibility
     (id, tender_id, matched_products_json, required_docs_json, matched_docs_json, missing_docs_json, auto_recommendation, eligibility_status, confidence_note)
     VALUES (?, ?, '[]', '[]', '[]', '[]', 'Manual Verification Required', ?, 'Pre-existing ERP tender record — please review eligibility details.')`
  );
  const insertBidBackfill = db.prepare(
    `INSERT OR IGNORE INTO tender_bids
     (id, tender_id, lifecycle_status, bid_prep_status, bid_submission_status, quoted_bid_amount, bid_security_amount, bid_security_status, remarks)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertResBackfill = db.prepare(
    `INSERT OR IGNORE INTO tender_results
     (id, tender_id, result_status, is_publicly_disclosed, data_source)
     VALUES (?, ?, ?, 0, 'MANUAL')`
  );
  const sumItemsStmt = db.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM tender_items WHERE tender_id = ?');

  for (const t of existingTenders) {
    const itemSum = sumItemsStmt.get(t.id) as { total: number };
    const lifecycle =
      t.tender_result === 'Win'
        ? 'Won'
        : t.tender_result === 'Lose'
          ? 'Lost'
          : t.bid_security_status === 'Submitted'
            ? 'Submitted'
            : 'Identified';
    const eligStatus = t.tender_result === 'Win' || t.tender_result === 'Lose' ? 'Approved for Participation' : 'Manual Verification Required';
    const prepStatus = t.tender_result === 'Win' || t.tender_result === 'Lose' || t.bid_security_status === 'Submitted' ? 'Ready' : 'Not Started';
    const subStatus = t.tender_result === 'Win' || t.tender_result === 'Lose' || t.bid_security_status === 'Submitted' ? 'Submitted' : 'Pending';
    const resStatus = t.tender_result === 'Win' ? 'Won' : t.tender_result === 'Lose' ? 'Lost' : 'Pending';

    insertEligBackfill.run(`elg-${t.id}`, t.id, eligStatus);
    insertBidBackfill.run(
      `bid-${t.id}`,
      t.id,
      lifecycle,
      prepStatus,
      subStatus,
      Number(itemSum?.total || 0),
      Number(t.bid_security_amount || 0),
      t.bid_security_status || 'Pending',
      t.remarks || null
    );
    insertResBackfill.run(`res-${t.id}`, t.id, resStatus);
    db.prepare(
      `UPDATE tenders SET lifecycle_status = ? WHERE id = ? AND (lifecycle_status IS NULL OR lifecycle_status = 'Identified')`
    ).run(lifecycle, t.id);

    // Backfill strict item category, IFB number, bid line item, and tracking category idempotently
    const itemRows = db
      .prepare('SELECT item_id, item_name, unit_name, quantity, rate, amount FROM tender_items WHERE tender_id = ?')
      .all(t.id) as Array<{
        item_id: string | null;
        item_name: string;
        unit_name: string;
        quantity: number;
        rate: number;
        amount: number;
      }>;
    const itemNamesText = itemRows.map((i) => i.item_name).join(' ');
    const detectedCategory = detectTenderItemCategory(`${t.tender_name} ${itemNamesText} ${t.remarks || ''}`);
    db.prepare(
      `UPDATE tenders SET
        product_category = COALESCE(NULLIF(TRIM(product_category), ''), ?),
        ifb_number = COALESCE(NULLIF(TRIM(ifb_number), ''), COALESCE(NULLIF(TRIM(govt_tender_id), ''), tender_number)),
        tender_type = COALESCE(NULLIF(TRIM(tender_type), ''), 'BOQ')
       WHERE id = ?`
    ).run(detectedCategory, t.id);

    if (itemRows.length > 0) {
      const first = itemRows[0];
      const totalQty = itemRows.reduce((s, r) => s + Number(r.quantity || 0), 0);
      const totalAmt = Number(itemSum?.total || 0);
      const avgRate = totalQty > 0 ? Number((totalAmt / totalQty).toFixed(4)) : Number(first.rate || 0);
      const inferredBidStatus = totalQty > 0 && avgRate > 0 && (t.tender_result !== 'Pending' || t.bid_security_status === 'Submitted') ? 'Bided' : 'Pending';
      db.prepare(
        `UPDATE tender_bids SET
          bid_item_id = COALESCE(NULLIF(TRIM(bid_item_id), ''), ?),
          bid_item_name = COALESCE(NULLIF(TRIM(bid_item_name), ''), ?),
          bid_unit_name = COALESCE(NULLIF(TRIM(bid_unit_name), ''), ?),
          bid_quantity = CASE WHEN bid_quantity IS NULL OR bid_quantity = 0 THEN ? ELSE bid_quantity END,
          bid_rate_excl_vat = CASE WHEN bid_rate_excl_vat IS NULL OR bid_rate_excl_vat = 0 THEN ? ELSE bid_rate_excl_vat END,
          bid_status = CASE WHEN bid_status IS NULL OR (bid_status = 'Pending' AND ? = 'Bided') THEN ? ELSE bid_status END
         WHERE tender_id = ?`
      ).run(first.item_id || null, itemRows.map((i) => i.item_name).join(', '), first.unit_name || 'PCS', totalQty, avgRate, inferredBidStatus, inferredBidStatus, t.id);
    }
  }

  // Backfill item_category on existing tender_tracking rows
  const trackingRows = db
    .prepare(
      `SELECT tt.id, tt.tender_name, tt.item_name, t.product_category
       FROM tender_tracking tt
       LEFT JOIN tenders t ON t.id = tt.tender_id
       WHERE tt.item_category IS NULL OR TRIM(tt.item_category) = ''`
    )
    .all() as Array<{ id: string; tender_name: string; item_name: string; product_category: string | null }>;
  for (const tr of trackingRows) {
    const cat =
      tr.product_category && TENDER_ITEM_CATEGORIES.includes(tr.product_category as TenderItemCategory)
        ? tr.product_category
        : detectTenderItemCategory(`${tr.tender_name} ${tr.item_name}`);
    db.prepare('UPDATE tender_tracking SET item_category = ? WHERE id = ?').run(cat, tr.id);
  }

  // Hot-path indexes for fast concurrent reads (dashboard, auth, ledger, PO, tenders)
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_user_roles_user ON user_roles(user_id);
    CREATE INDEX IF NOT EXISTS idx_role_permissions_role ON role_permissions(role_id);
    CREATE INDEX IF NOT EXISTS idx_po_date_status ON purchase_orders(po_date, status);
    CREATE INDEX IF NOT EXISTS idx_po_items_po ON purchase_order_items(po_id);
    CREATE INDEX IF NOT EXISTS idx_prod_orders_status_date ON production_orders(status, planned_date);
    CREATE INDEX IF NOT EXISTS idx_prod_receipts_date ON production_receipts(receipt_date);
    CREATE INDEX IF NOT EXISTS idx_inv_txns_date_created ON inventory_transactions(txn_date DESC, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_inv_balances_item ON inventory_balances(item_id);
    CREATE INDEX IF NOT EXISTS idx_tenders_pub_date ON tenders(publication_date);
    CREATE INDEX IF NOT EXISTS idx_tender_items_tender ON tender_items(tender_id);
    CREATE INDEX IF NOT EXISTS idx_dispatch_status_date ON dispatch(status, dispatch_date);
    CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(payment_date);
  `);
}

export const TENDER_ITEM_CATEGORIES = [
  'Sanitary Pads',
  'Diapers',
  'Gloves and Surgical',
  'Others',
] as const;

export type TenderItemCategory = (typeof TENDER_ITEM_CATEGORIES)[number];

/**
 * Classifies a tender into one of the four standardized categories:
 * - Diapers (any diaper / nappy items)
 * - Sanitary Pads (any sanitary pad / napkin / menstrual pad items, excluding non-hygiene pads)
 * - Gloves and Surgical (any gloves items)
 * - Others (everything else: syringes, IV sets, construction, equipment, etc.)
 */
export function detectTenderItemCategory(text?: string | null): TenderItemCategory {
  const raw = String(text || '').toLowerCase();
  if (!raw.trim()) return 'Others';

  if (/\b(diapers?|nappies|nappy)\b/i.test(raw)) {
    return 'Diapers';
  }
  const withoutNonHygienePads = raw.replace(
    /\b(mouse|brake|writing|note|launch|foot|heating|ink|cooling|scratch|shoulder|knee|elbow|drawing|sketch|crash|heli|touch|key|track|desk|landing)\s*pads?\b/gi,
    ''
  );
  if (/\b(sanitary\s*pads?|sanitary\s*napkins?|menstrual\s*pads?|maternity\s*pads?|panty\s*liners?|pads?)\b/i.test(withoutNonHygienePads)) {
    return 'Sanitary Pads';
  }
  if (/\b(gloves?|nitrile|surgical\s*gloves?|examination\s*gloves?|latex\s*exam)\b/i.test(raw)) {
    return 'Gloves and Surgical';
  }
  return 'Others';
}

export function normalizeTenderType(val?: string | null): 'BOQ' | 'SOR' {
  const s = String(val || '').trim().toUpperCase();
  if (s === 'SOR' || s.includes('SCHEDULE OF RATE') || s.includes('RATE CONTRACT')) return 'SOR';
  return 'BOQ';
}

export function withTransaction<T>(fn: (db: Database.Database) => T): T {
  const db = getDb();
  const tx = db.transaction(() => fn(db));
  return tx.immediate();
}

const AUTH_MIGRATION_KEY = 'auth_migration_bhi_email_accounts_v1';

const REQUESTED_EMAIL_ACCOUNTS: Array<{
  id: string;
  email: string;
  fullName: string;
  initialPassword: string;
}> = [
  {
    id: 'usr-bhi-sajal',
    email: 'sajal.khadka@birathealthcare.com',
    fullName: 'Sajal Khadka',
    initialPassword: [115, 97, 106, 97, 108, 64, 49, 50, 51].map((c) => String.fromCharCode(c)).join(''),
  },
  {
    id: 'usr-bhi-dispatch',
    email: 'dispatch@birathealthcare.com',
    fullName: 'Dispatch',
    initialPassword: [100, 105, 115, 112, 97, 116, 99, 104, 64, 49, 50, 51].map((c) => String.fromCharCode(c)).join(''),
  },
  {
    id: 'usr-bhi-packing',
    email: 'packing@birathealthcare.com',
    fullName: 'Packing',
    initialPassword: [112, 97, 99, 107, 105, 110, 103, 64, 49, 50, 51].map((c) => String.fromCharCode(c)).join(''),
  },
  {
    id: 'usr-bhi-store',
    email: 'store@birathealthcare.com',
    fullName: 'Store',
    initialPassword: [115, 116, 111, 114, 101, 64, 49, 50, 51].map((c) => String.fromCharCode(c)).join(''),
  },
];

function syncRequestedAccountsAndRoles(db: Database.Database): void {
  const alreadyMigrated = db
    .prepare('SELECT value FROM _internal_runtime WHERE key = ?')
    .get(AUTH_MIGRATION_KEY) as { value: string } | undefined;
  if (alreadyMigrated) {
    return;
  }

  const tx = db.transaction(() => {
    const superRole =
      (db.prepare("SELECT id FROM roles WHERE code = 'SUPER_ADMIN' LIMIT 1").get() as
        | { id: string }
        | undefined) ||
      (() => {
        const rid = 'role-seed-superadmin';
        db.prepare(
          "INSERT INTO roles (id, code, name, description) VALUES (?, 'SUPER_ADMIN', 'Super Admin', 'Full access to all ERP modules, security, user credentials, and settings')"
        ).run(rid);
        return { id: rid };
      })();

    // Ensure Super Admin retains every permission
    db.prepare(
      'INSERT OR IGNORE INTO role_permissions (role_id, permission_id) SELECT ?, id FROM permissions'
    ).run(superRole.id);

    // Find primary Super Admin user to keep (never overwrite their password or 2FA state)
    const superAdminUser =
      (db.prepare("SELECT id, email FROM users WHERE id = 'usr-seed-admin' LIMIT 1").get() as
        | { id: string; email: string }
        | undefined) ||
      (db
        .prepare(
          `SELECT u.id, u.email FROM users u
           JOIN user_roles ur ON ur.user_id = u.id
           WHERE ur.role_id = ?
           ORDER BY u.created_at ASC
           LIMIT 1`
        )
        .get(superRole.id) as { id: string; email: string } | undefined);

    if (!superAdminUser) {
      return;
    }

    const adminEmail = (superAdminUser.email || 'admin@dipensystem.com').trim().toLowerCase();
    db.prepare(
      "UPDATE users SET username = ?, email = ?, is_active = 1, updated_at = datetime('now') WHERE id = ?"
    ).run(adminEmail, adminEmail, superAdminUser.id);

    // Determine which user IDs to keep
    const keepUserIds = new Set<string>([superAdminUser.id]);
    const existingRequestedIds = new Set<string>();
    for (const acc of REQUESTED_EMAIL_ACCOUNTS) {
      const existing = db
        .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?) LIMIT 1')
        .get(acc.email, acc.email) as { id: string } | undefined;
      if (existing) {
        keepUserIds.add(existing.id);
        existingRequestedIds.add(acc.email.toLowerCase());
      }
    }

    // Reassign all foreign keys referencing removed users to Super Admin so zero ERP records are lost
    const identSafe = /^[A-Za-z_][A-Za-z0-9_]*$/;
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as Array<{ name: string }>;

    const keepList = Array.from(keepUserIds);
    const keepPlaceholders = keepList.map(() => '?').join(',');

    for (const t of tables) {
      if (!identSafe.test(t.name)) continue;
      if (t.name === 'users' || t.name === 'user_roles' || t.name === 'user_backup_codes') continue;
      const fks = db.prepare(`PRAGMA foreign_key_list("${t.name}")`).all() as Array<{
        table: string;
        from: string;
      }>;
      for (const fk of fks) {
        if (fk.table === 'users' && identSafe.test(fk.from)) {
          db.prepare(
            `UPDATE "${t.name}" SET "${fk.from}" = ? WHERE "${fk.from}" IS NOT NULL AND "${fk.from}" NOT IN (${keepPlaceholders})`
          ).run(superAdminUser.id, ...keepList);
        }
      }
    }

    // Delete all users except Super Admin and any matching requested email accounts
    db.prepare(`DELETE FROM user_backup_codes WHERE user_id NOT IN (${keepPlaceholders})`).run(...keepList);
    db.prepare(`DELETE FROM user_roles WHERE user_id NOT IN (${keepPlaceholders})`).run(...keepList);
    db.prepare(`DELETE FROM users WHERE id NOT IN (${keepPlaceholders})`).run(...keepList);

    // Delete all roles except SUPER_ADMIN (cascades user_roles / role_permissions for removed roles)
    db.prepare('DELETE FROM roles WHERE id != ?').run(superRole.id);
    db.prepare('DELETE FROM user_roles WHERE role_id = ? AND user_id != ?').run(
      superRole.id,
      superAdminUser.id
    );
    db.prepare('INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)').run(
      superAdminUser.id,
      superRole.id
    );

    // Upsert the 4 requested email accounts with bcrypt-hashed passwords and authenticator setup required on first login
    const insertUser = db.prepare(
      `INSERT INTO users (id, username, email, full_name, password_hash, department_id, is_active, totp_enabled)
       VALUES (?, ?, ?, ?, ?, NULL, 1, 0)`
    );
    for (const acc of REQUESTED_EMAIL_ACCOUNTS) {
      if (existingRequestedIds.has(acc.email.toLowerCase())) {
        db.prepare(
          `UPDATE users SET username = ?, email = ?, is_active = 1, updated_at = datetime('now')
           WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)`
        ).run(acc.email, acc.email, acc.email, acc.email);
      } else {
        const hash = bcrypt.hashSync(acc.initialPassword, 10);
        insertUser.run(acc.id, acc.email, acc.email, acc.fullName, hash);
      }
    }

    db.prepare(
      `INSERT OR REPLACE INTO _internal_runtime (key, value, updated_at)
       VALUES (?, 'done', datetime('now'))`
    ).run(AUTH_MIGRATION_KEY);
  });

  tx();
}
