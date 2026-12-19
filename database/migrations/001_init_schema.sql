-- DIPEN SYSTEM Enterprise Manufacturing ERP
-- Relational SQLite Schema (42 Normalized Tables)
-- Mirrors PostgreSQL V1__init_postgres_schema.sql with full FK, PK, Indexes & Audit Integrity

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  head_name TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  department_id TEXT REFERENCES departments(id),
  phone TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS permissions (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  module TEXT NOT NULL,
  action TEXT NOT NULL,
  description TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id TEXT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS exchange_rates (
  id TEXT PRIMARY KEY,
  currency_code TEXT NOT NULL UNIQUE,
  currency_name TEXT NOT NULL,
  rate_to_npr REAL NOT NULL CHECK (rate_to_npr > 0),
  effective_date TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  id TEXT PRIMARY KEY,
  setting_key TEXT NOT NULL UNIQUE,
  setting_value TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'GENERAL',
  description TEXT,
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  category_type TEXT NOT NULL CHECK (category_type IN (
    'Raw Materials',
    'Packing Materials',
    'Semi-finished Goods',
    'Finished Goods',
    'Store and Spares',
    'Wastage'
  )),
  description TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS units (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  symbol TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS warehouses (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  location TEXT NOT NULL,
  manager_name TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  item_code TEXT NOT NULL UNIQUE,
  item_name TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES categories(id),
  unit_id TEXT NOT NULL REFERENCES units(id),
  hsn_code TEXT,
  reorder_level REAL NOT NULL DEFAULT 0,
  standard_rate REAL NOT NULL DEFAULT 0,
  description TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id),
  updated_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS uom_conversions (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  from_unit_id TEXT NOT NULL REFERENCES units(id),
  to_unit_id TEXT NOT NULL REFERENCES units(id),
  conversion_factor REAL NOT NULL CHECK (conversion_factor > 0),
  description TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (item_id, from_unit_id, to_unit_id)
);

CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  supplier_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  pan_number TEXT,
  gst_number TEXT,
  contact_person TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  country TEXT NOT NULL,
  address TEXT NOT NULL,
  payment_terms TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'NPR',
  lead_time_days INTEGER NOT NULL DEFAULT 15,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS freight_forwarders (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  contact_person TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS banks (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  branch TEXT NOT NULL,
  swift_code TEXT,
  account_number TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  pan_vat_number TEXT,
  contact_person TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  address TEXT NOT NULL,
  outstanding_receivable_npr REAL NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS indents (
  id TEXT PRIMARY KEY,
  indent_number TEXT NOT NULL UNIQUE,
  indent_date TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES departments(id),
  requester_id TEXT NOT NULL REFERENCES users(id),
  required_delivery_date TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('Low', 'Medium', 'High', 'Urgent')),
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected', 'Converted')),
  remarks TEXT,
  approved_by TEXT REFERENCES users(id),
  approved_at TEXT,
  created_by TEXT REFERENCES users(id),
  updated_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS indent_items (
  id TEXT PRIMARY KEY,
  indent_id TEXT NOT NULL REFERENCES indents(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id),
  required_qty REAL NOT NULL CHECK (required_qty > 0),
  unit_id TEXT NOT NULL REFERENCES units(id),
  specification TEXT
);

CREATE TABLE IF NOT EXISTS quotations (
  id TEXT PRIMARY KEY,
  quotation_number TEXT NOT NULL UNIQUE,
  quotation_date TEXT NOT NULL,
  indent_id TEXT NOT NULL REFERENCES indents(id),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  currency TEXT NOT NULL DEFAULT 'NPR',
  incoterms TEXT NOT NULL DEFAULT 'CIF',
  freight_charges REAL NOT NULL DEFAULT 0,
  other_charges REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  validity_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'MD Approved', 'Rejected', 'PO Created')),
  md_remarks TEXT,
  approved_by TEXT REFERENCES users(id),
  approved_at TEXT,
  created_by TEXT REFERENCES users(id),
  updated_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS quotation_items (
  id TEXT PRIMARY KEY,
  quotation_id TEXT NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id),
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_id TEXT NOT NULL REFERENCES units(id),
  unit_price REAL NOT NULL CHECK (unit_price >= 0),
  line_total REAL NOT NULL CHECK (line_total >= 0),
  remarks TEXT
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  uploaded_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id TEXT PRIMARY KEY,
  po_number TEXT NOT NULL UNIQUE,
  po_date TEXT NOT NULL,
  quotation_id TEXT REFERENCES quotations(id),
  indent_id TEXT REFERENCES indents(id),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  currency TEXT NOT NULL DEFAULT 'NPR',
  exchange_rate_npr REAL NOT NULL DEFAULT 1,
  incoterms TEXT NOT NULL DEFAULT 'CIF',
  delivery_terms TEXT NOT NULL,
  payment_terms TEXT NOT NULL,
  expected_delivery_date TEXT NOT NULL,
  subtotal_amount REAL NOT NULL DEFAULT 0,
  freight_charges REAL NOT NULL DEFAULT 0,
  other_charges REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  total_amount_npr REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Pending Approval' CHECK (status IN ('Pending Approval', 'Approved', 'Partially Received', 'Completed', 'Cancelled')),
  approved_by TEXT REFERENCES users(id),
  approved_at TEXT,
  remarks TEXT,
  created_by TEXT REFERENCES users(id),
  updated_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS purchase_order_items (
  id TEXT PRIMARY KEY,
  po_id TEXT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id),
  ordered_qty REAL NOT NULL CHECK (ordered_qty > 0),
  received_qty REAL NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  unit_id TEXT NOT NULL REFERENCES units(id),
  unit_price REAL NOT NULL CHECK (unit_price >= 0),
  line_total REAL NOT NULL CHECK (line_total >= 0)
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  payment_number TEXT NOT NULL UNIQUE,
  payment_direction TEXT NOT NULL DEFAULT 'SUPPLIER' CHECK (payment_direction IN ('SUPPLIER', 'CUSTOMER')),
  po_id TEXT REFERENCES purchase_orders(id),
  supplier_id TEXT REFERENCES suppliers(id),
  customer_id TEXT REFERENCES customers(id),
  bank_id TEXT REFERENCES banks(id),
  payment_type TEXT NOT NULL CHECK (payment_type IN ('LC', 'TT', 'Advance', 'Balance', 'Customer Receipt', 'Others')),
  currency TEXT NOT NULL DEFAULT 'NPR',
  exchange_rate_npr REAL NOT NULL DEFAULT 1,
  amount REAL NOT NULL CHECK (amount > 0),
  amount_npr REAL NOT NULL CHECK (amount_npr > 0),
  lc_number TEXT,
  lc_opening_date TEXT,
  maturity_date TEXT,
  payment_date TEXT NOT NULL,
  is_advance INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'In Progress', 'Completed')),
  remarks TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS shipments (
  id TEXT PRIMARY KEY,
  shipment_number TEXT NOT NULL UNIQUE,
  po_id TEXT NOT NULL REFERENCES purchase_orders(id),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  freight_forwarder_id TEXT NOT NULL REFERENCES freight_forwarders(id),
  origin_region TEXT NOT NULL CHECK (origin_region IN ('India', 'Third Country')),
  shipping_line TEXT NOT NULL,
  pol TEXT NOT NULL,
  pod TEXT NOT NULL,
  container_number TEXT,
  bl_awb_number TEXT NOT NULL,
  etd TEXT NOT NULL,
  eta TEXT NOT NULL,
  actual_departure_date TEXT,
  actual_arrival_date TEXT,
  customs_clearance_status TEXT NOT NULL DEFAULT 'Pending' CHECK (customs_clearance_status IN ('Pending', 'In Process', 'Cleared')),
  customs_clearance_date TEXT,
  approx_freight_npr REAL NOT NULL DEFAULT 0,
  customs_duty_npr REAL NOT NULL DEFAULT 0,
  other_landing_cost_npr REAL NOT NULL DEFAULT 0,
  shipment_status TEXT NOT NULL DEFAULT 'Booked' CHECK (shipment_status IN ('Booked', 'In Transit', 'Arrived at Port', 'Customs Clearance', 'Delivered')),
  remarks TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tenders (
  id TEXT PRIMARY KEY,
  tender_number TEXT NOT NULL UNIQUE,
  tender_name TEXT NOT NULL,
  organization_name TEXT NOT NULL,
  address TEXT NOT NULL,
  contact_info TEXT NOT NULL,
  publication_date TEXT NOT NULL,
  submission_deadline TEXT NOT NULL,
  bid_security_amount REAL NOT NULL DEFAULT 0,
  bid_security_status TEXT NOT NULL DEFAULT 'Pending' CHECK (bid_security_status IN ('Pending', 'Submitted', 'Released', 'Forfeited')),
  tender_result TEXT NOT NULL DEFAULT 'Pending' CHECK (tender_result IN ('Pending', 'Win', 'Lose')),
  remarks TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tender_items (
  id TEXT PRIMARY KEY,
  tender_id TEXT NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
  item_id TEXT REFERENCES items(id),
  item_name TEXT NOT NULL,
  unit_name TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  rate REAL NOT NULL CHECK (rate >= 0),
  amount REAL NOT NULL CHECK (amount >= 0)
);

CREATE TABLE IF NOT EXISTS tender_tracking (
  id TEXT PRIMARY KEY,
  tender_id TEXT NOT NULL UNIQUE REFERENCES tenders(id) ON DELETE CASCADE,
  tender_number TEXT NOT NULL,
  tender_name TEXT NOT NULL,
  address TEXT NOT NULL,
  contact_info TEXT NOT NULL,
  last_submission_date TEXT NOT NULL,
  item_name TEXT NOT NULL,
  unit TEXT NOT NULL,
  quantity REAL NOT NULL,
  rate_incl_vat REAL NOT NULL,
  amount REAL NOT NULL,
  muchulka_status TEXT NOT NULL DEFAULT 'Pending',
  muchulka_date TEXT,
  loi_status TEXT NOT NULL DEFAULT 'Pending',
  loi_date TEXT,
  loa_status TEXT NOT NULL DEFAULT 'Pending',
  loa_date TEXT,
  pg_status TEXT NOT NULL DEFAULT 'Pending',
  pg_date TEXT,
  sample_submission_status TEXT NOT NULL DEFAULT 'Pending',
  sample_submission_date TEXT,
  production_status TEXT NOT NULL DEFAULT 'Not Started',
  dispatch_status TEXT NOT NULL DEFAULT 'Pending',
  dispatch_date TEXT,
  remarks TEXT,
  updated_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS inventory_balances (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  opening_qty REAL NOT NULL DEFAULT 0,
  received_qty REAL NOT NULL DEFAULT 0,
  issued_qty REAL NOT NULL DEFAULT 0,
  closing_qty REAL NOT NULL DEFAULT 0 CHECK (closing_qty >= 0),
  weighted_avg_rate REAL NOT NULL DEFAULT 0,
  stock_value_npr REAL NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (item_id, warehouse_id)
);

CREATE TABLE IF NOT EXISTS inventory_transactions (
  id TEXT PRIMARY KEY,
  txn_number TEXT NOT NULL UNIQUE,
  txn_date TEXT NOT NULL,
  txn_type TEXT NOT NULL CHECK (txn_type IN ('OPENING', 'GRN_RECEIPT', 'PROD_ISSUE', 'PROD_RECEIPT', 'DISPATCH', 'ADJUSTMENT')),
  item_id TEXT NOT NULL REFERENCES items(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  reference_type TEXT NOT NULL,
  reference_id TEXT NOT NULL,
  reference_number TEXT NOT NULL,
  batch_number TEXT,
  in_qty REAL NOT NULL DEFAULT 0,
  out_qty REAL NOT NULL DEFAULT 0,
  unit_rate REAL NOT NULL DEFAULT 0,
  total_value_npr REAL NOT NULL DEFAULT 0,
  balance_after REAL NOT NULL DEFAULT 0,
  remarks TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bom (
  id TEXT PRIMARY KEY,
  bom_code TEXT NOT NULL UNIQUE,
  bom_name TEXT NOT NULL UNIQUE,
  finished_item_id TEXT NOT NULL REFERENCES items(id),
  output_quantity REAL NOT NULL DEFAULT 1,
  total_input_cost REAL NOT NULL DEFAULT 0,
  total_output_value REAL NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bom_items (
  id TEXT PRIMARY KEY,
  bom_id TEXT NOT NULL REFERENCES bom(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('INPUT', 'OUTPUT')),
  item_id TEXT NOT NULL REFERENCES items(id),
  quantity REAL NOT NULL CHECK (quantity > 0),
  rate REAL NOT NULL CHECK (rate >= 0),
  amount REAL NOT NULL CHECK (amount >= 0)
);

CREATE TABLE IF NOT EXISTS production_orders (
  id TEXT PRIMARY KEY,
  prod_order_number TEXT NOT NULL UNIQUE,
  bom_id TEXT NOT NULL REFERENCES bom(id),
  finished_item_id TEXT NOT NULL REFERENCES items(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  planned_date TEXT NOT NULL,
  planned_qty REAL NOT NULL CHECK (planned_qty > 0),
  produced_qty REAL NOT NULL DEFAULT 0,
  rejected_qty REAL NOT NULL DEFAULT 0,
  wastage_qty REAL NOT NULL DEFAULT 0,
  efficiency_pct REAL NOT NULL DEFAULT 0,
  total_production_cost REAL NOT NULL DEFAULT 0,
  batch_number TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Planned' CHECK (status IN ('Planned', 'Materials Issued', 'Completed', 'Cancelled')),
  remarks TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS production_issues (
  id TEXT PRIMARY KEY,
  issue_number TEXT NOT NULL UNIQUE,
  production_order_id TEXT NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
  issue_date TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_rate REAL NOT NULL DEFAULT 0,
  total_cost REAL NOT NULL DEFAULT 0,
  wastage_qty REAL NOT NULL DEFAULT 0,
  batch_number TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS production_receipts (
  id TEXT PRIMARY KEY,
  receipt_number TEXT NOT NULL UNIQUE,
  production_order_id TEXT NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
  receipt_date TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  produced_qty REAL NOT NULL CHECK (produced_qty >= 0),
  rejected_qty REAL NOT NULL DEFAULT 0,
  wastage_qty REAL NOT NULL DEFAULT 0,
  unit_cost REAL NOT NULL DEFAULT 0,
  total_cost REAL NOT NULL DEFAULT 0,
  batch_number TEXT NOT NULL,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS grn (
  id TEXT PRIMARY KEY,
  grn_number TEXT NOT NULL UNIQUE,
  grn_date TEXT NOT NULL,
  po_id TEXT NOT NULL REFERENCES purchase_orders(id),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  invoice_number TEXT NOT NULL,
  invoice_date TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'NPR',
  exchange_rate_npr REAL NOT NULL DEFAULT 1,
  total_value_npr REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Posted' CHECK (status IN ('Draft', 'Posted')),
  remarks TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (po_id, invoice_number)
);

CREATE TABLE IF NOT EXISTS grn_items (
  id TEXT PRIMARY KEY,
  grn_id TEXT NOT NULL REFERENCES grn(id) ON DELETE CASCADE,
  po_item_id TEXT NOT NULL REFERENCES purchase_order_items(id),
  item_id TEXT NOT NULL REFERENCES items(id),
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_id TEXT NOT NULL REFERENCES units(id),
  unit_price REAL NOT NULL DEFAULT 0,
  value_npr REAL NOT NULL DEFAULT 0,
  batch_number TEXT NOT NULL,
  storage_location TEXT NOT NULL,
  manufacturing_date TEXT,
  expiry_date TEXT
);

CREATE TABLE IF NOT EXISTS dispatch (
  id TEXT PRIMARY KEY,
  dispatch_number TEXT NOT NULL UNIQUE,
  dispatch_date TEXT NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  vehicle_number TEXT NOT NULL,
  driver_name TEXT NOT NULL,
  driver_phone TEXT NOT NULL,
  delivery_challan_number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'Confirmed' CHECK (status IN ('Draft', 'Confirmed', 'Delivered')),
  total_qty REAL NOT NULL DEFAULT 0,
  total_value_npr REAL NOT NULL DEFAULT 0,
  remarks TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dispatch_items (
  id TEXT PRIMARY KEY,
  dispatch_id TEXT NOT NULL REFERENCES dispatch(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id),
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_rate REAL NOT NULL DEFAULT 0,
  total_value_npr REAL NOT NULL DEFAULT 0,
  batch_number TEXT
);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('APPROVED', 'REJECTED')),
  remarks TEXT,
  acted_by TEXT NOT NULL REFERENCES users(id),
  acted_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  username TEXT NOT NULL,
  action TEXT NOT NULL,
  module TEXT NOT NULL,
  entity_id TEXT,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_indents_status ON indents(status);
CREATE INDEX IF NOT EXISTS idx_quotations_indent ON quotations(indent_id);
CREATE INDEX IF NOT EXISTS idx_po_supplier ON purchase_orders(supplier_id);
CREATE INDEX IF NOT EXISTS idx_po_status ON purchase_orders(status);
CREATE INDEX IF NOT EXISTS idx_payments_po ON payments(po_id);
CREATE INDEX IF NOT EXISTS idx_payments_direction_status ON payments(payment_direction, status);
CREATE INDEX IF NOT EXISTS idx_shipments_po ON shipments(po_id);
CREATE INDEX IF NOT EXISTS idx_shipments_status ON shipments(shipment_status);
CREATE INDEX IF NOT EXISTS idx_inv_txns_item_date ON inventory_transactions(item_id, txn_date);
CREATE INDEX IF NOT EXISTS idx_inv_txns_ref ON inventory_transactions(reference_type, reference_id);
CREATE INDEX IF NOT EXISTS idx_grn_po ON grn(po_id);
CREATE INDEX IF NOT EXISTS idx_dispatch_date ON dispatch(dispatch_date);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
