-- DIPEN SYSTEM Enterprise Manufacturing ERP
-- PostgreSQL Flyway Migration (V1__init_postgres_schema.sql)
-- 42 Normalized Relational Tables with UUID PKs, NUMERIC(18,4) Financial Precision, FKs & Indexes

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL UNIQUE,
  head_name VARCHAR(120),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username VARCHAR(80) NOT NULL UNIQUE,
  email VARCHAR(160) NOT NULL UNIQUE,
  full_name VARCHAR(160) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  department_id UUID REFERENCES departments(id),
  phone VARCHAR(40),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(64) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL UNIQUE,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(100) NOT NULL UNIQUE,
  module VARCHAR(64) NOT NULL,
  action VARCHAR(64) NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE user_roles (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE role_permissions (
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE exchange_rates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  currency_code VARCHAR(10) NOT NULL UNIQUE,
  currency_name VARCHAR(64) NOT NULL,
  rate_to_npr NUMERIC(18, 4) NOT NULL CHECK (rate_to_npr > 0),
  effective_date DATE NOT NULL,
  updated_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  setting_key VARCHAR(120) NOT NULL UNIQUE,
  setting_value TEXT NOT NULL,
  category VARCHAR(64) NOT NULL DEFAULT 'GENERAL',
  description TEXT,
  updated_by UUID REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL UNIQUE,
  category_type VARCHAR(48) NOT NULL CHECK (category_type IN (
    'Raw Materials', 'Packing Materials', 'Semi-finished Goods',
    'Finished Goods', 'Store and Spares', 'Wastage'
  )),
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(24) NOT NULL UNIQUE,
  name VARCHAR(64) NOT NULL UNIQUE,
  symbol VARCHAR(16) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE warehouses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL UNIQUE,
  location VARCHAR(200) NOT NULL,
  manager_name VARCHAR(120),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_code VARCHAR(48) NOT NULL UNIQUE,
  item_name VARCHAR(200) NOT NULL,
  category_id UUID NOT NULL REFERENCES categories(id),
  unit_id UUID NOT NULL REFERENCES units(id),
  hsn_code VARCHAR(32),
  reorder_level NUMERIC(18, 4) NOT NULL DEFAULT 0,
  standard_rate NUMERIC(18, 4) NOT NULL DEFAULT 0,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id),
  updated_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE uom_conversions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  from_unit_id UUID NOT NULL REFERENCES units(id),
  to_unit_id UUID NOT NULL REFERENCES units(id),
  conversion_factor NUMERIC(18, 6) NOT NULL CHECK (conversion_factor > 0),
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (item_id, from_unit_id, to_unit_id)
);

CREATE TABLE suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_code VARCHAR(48) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  pan_number VARCHAR(64),
  gst_number VARCHAR(64),
  contact_person VARCHAR(120) NOT NULL,
  phone VARCHAR(60) NOT NULL,
  email VARCHAR(160),
  country VARCHAR(80) NOT NULL,
  address TEXT NOT NULL,
  payment_terms VARCHAR(120) NOT NULL,
  currency VARCHAR(10) NOT NULL DEFAULT 'NPR',
  lead_time_days INTEGER NOT NULL DEFAULT 15,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE freight_forwarders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(48) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  address TEXT NOT NULL,
  contact_person VARCHAR(120) NOT NULL,
  phone VARCHAR(60) NOT NULL,
  email VARCHAR(160) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE banks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  branch VARCHAR(120) NOT NULL,
  swift_code VARCHAR(32),
  account_number VARCHAR(64),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(48) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  pan_vat_number VARCHAR(64),
  contact_person VARCHAR(120) NOT NULL,
  phone VARCHAR(60) NOT NULL,
  email VARCHAR(160),
  address TEXT NOT NULL,
  outstanding_receivable_npr NUMERIC(18, 4) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE indents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  indent_number VARCHAR(48) NOT NULL UNIQUE,
  indent_date DATE NOT NULL,
  department_id UUID NOT NULL REFERENCES departments(id),
  requester_id UUID NOT NULL REFERENCES users(id),
  required_delivery_date DATE NOT NULL,
  priority VARCHAR(24) NOT NULL CHECK (priority IN ('Low', 'Medium', 'High', 'Urgent')),
  status VARCHAR(32) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected', 'Converted')),
  remarks TEXT,
  approved_by UUID REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id),
  updated_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE indent_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  indent_id UUID NOT NULL REFERENCES indents(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES items(id),
  required_qty NUMERIC(18, 4) NOT NULL CHECK (required_qty > 0),
  unit_id UUID NOT NULL REFERENCES units(id),
  specification TEXT
);

CREATE TABLE quotations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_number VARCHAR(48) NOT NULL UNIQUE,
  quotation_date DATE NOT NULL,
  indent_id UUID NOT NULL REFERENCES indents(id),
  supplier_id UUID NOT NULL REFERENCES suppliers(id),
  currency VARCHAR(10) NOT NULL DEFAULT 'NPR',
  incoterms VARCHAR(32) NOT NULL DEFAULT 'CIF',
  freight_charges NUMERIC(18, 4) NOT NULL DEFAULT 0,
  other_charges NUMERIC(18, 4) NOT NULL DEFAULT 0,
  total_amount NUMERIC(18, 4) NOT NULL DEFAULT 0,
  validity_date DATE NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'MD Approved', 'Rejected', 'PO Created')),
  md_remarks TEXT,
  approved_by UUID REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id),
  updated_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE quotation_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_id UUID NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES items(id),
  quantity NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
  unit_id UUID NOT NULL REFERENCES units(id),
  unit_price NUMERIC(18, 4) NOT NULL CHECK (unit_price >= 0),
  line_total NUMERIC(18, 4) NOT NULL CHECK (line_total >= 0),
  remarks TEXT
);

CREATE TABLE attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type VARCHAR(48) NOT NULL,
  entity_id UUID NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  stored_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  file_size BIGINT NOT NULL,
  uploaded_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE purchase_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  po_number VARCHAR(48) NOT NULL UNIQUE,
  po_date DATE NOT NULL,
  quotation_id UUID REFERENCES quotations(id),
  indent_id UUID REFERENCES indents(id),
  supplier_id UUID NOT NULL REFERENCES suppliers(id),
  currency VARCHAR(10) NOT NULL DEFAULT 'NPR',
  exchange_rate_npr NUMERIC(18, 4) NOT NULL DEFAULT 1,
  incoterms VARCHAR(32) NOT NULL DEFAULT 'CIF',
  delivery_terms TEXT NOT NULL,
  payment_terms TEXT NOT NULL,
  expected_delivery_date DATE NOT NULL,
  subtotal_amount NUMERIC(18, 4) NOT NULL DEFAULT 0,
  freight_charges NUMERIC(18, 4) NOT NULL DEFAULT 0,
  other_charges NUMERIC(18, 4) NOT NULL DEFAULT 0,
  total_amount NUMERIC(18, 4) NOT NULL DEFAULT 0,
  total_amount_npr NUMERIC(18, 4) NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'Pending Approval' CHECK (status IN ('Pending Approval', 'Approved', 'Partially Received', 'Completed', 'Cancelled')),
  approved_by UUID REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  remarks TEXT,
  created_by UUID REFERENCES users(id),
  updated_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE purchase_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  po_id UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES items(id),
  ordered_qty NUMERIC(18, 4) NOT NULL CHECK (ordered_qty > 0),
  received_qty NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  unit_id UUID NOT NULL REFERENCES units(id),
  unit_price NUMERIC(18, 4) NOT NULL CHECK (unit_price >= 0),
  line_total NUMERIC(18, 4) NOT NULL CHECK (line_total >= 0)
);

CREATE TABLE payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_number VARCHAR(48) NOT NULL UNIQUE,
  payment_direction VARCHAR(24) NOT NULL DEFAULT 'SUPPLIER' CHECK (payment_direction IN ('SUPPLIER', 'CUSTOMER')),
  po_id UUID REFERENCES purchase_orders(id),
  supplier_id UUID REFERENCES suppliers(id),
  customer_id UUID REFERENCES customers(id),
  bank_id UUID REFERENCES banks(id),
  payment_type VARCHAR(32) NOT NULL CHECK (payment_type IN ('LC', 'TT', 'Advance', 'Balance', 'Customer Receipt', 'Others')),
  currency VARCHAR(10) NOT NULL DEFAULT 'NPR',
  exchange_rate_npr NUMERIC(18, 4) NOT NULL DEFAULT 1,
  amount NUMERIC(18, 4) NOT NULL CHECK (amount > 0),
  amount_npr NUMERIC(18, 4) NOT NULL CHECK (amount_npr > 0),
  lc_number VARCHAR(80),
  lc_opening_date DATE,
  maturity_date DATE,
  payment_date DATE NOT NULL,
  is_advance BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(24) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'In Progress', 'Completed')),
  remarks TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE shipments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_number VARCHAR(48) NOT NULL UNIQUE,
  po_id UUID NOT NULL REFERENCES purchase_orders(id),
  supplier_id UUID NOT NULL REFERENCES suppliers(id),
  freight_forwarder_id UUID NOT NULL REFERENCES freight_forwarders(id),
  origin_region VARCHAR(32) NOT NULL CHECK (origin_region IN ('India', 'Third Country')),
  shipping_line VARCHAR(120) NOT NULL,
  pol VARCHAR(120) NOT NULL,
  pod VARCHAR(120) NOT NULL,
  container_number VARCHAR(64),
  bl_awb_number VARCHAR(80) NOT NULL,
  etd DATE NOT NULL,
  eta DATE NOT NULL,
  actual_departure_date DATE,
  actual_arrival_date DATE,
  customs_clearance_status VARCHAR(32) NOT NULL DEFAULT 'Pending' CHECK (customs_clearance_status IN ('Pending', 'In Process', 'Cleared')),
  customs_clearance_date DATE,
  approx_freight_npr NUMERIC(18, 4) NOT NULL DEFAULT 0,
  customs_duty_npr NUMERIC(18, 4) NOT NULL DEFAULT 0,
  other_landing_cost_npr NUMERIC(18, 4) NOT NULL DEFAULT 0,
  shipment_status VARCHAR(32) NOT NULL DEFAULT 'Booked' CHECK (shipment_status IN ('Booked', 'In Transit', 'Arrived at Port', 'Customs Clearance', 'Delivered')),
  remarks TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE tenders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_number VARCHAR(64) NOT NULL UNIQUE,
  tender_name VARCHAR(200) NOT NULL,
  organization_name VARCHAR(200) NOT NULL,
  address TEXT NOT NULL,
  contact_info VARCHAR(160) NOT NULL,
  publication_date DATE NOT NULL,
  submission_deadline DATE NOT NULL,
  bid_security_amount NUMERIC(18, 4) NOT NULL DEFAULT 0,
  bid_security_status VARCHAR(32) NOT NULL DEFAULT 'Pending' CHECK (bid_security_status IN ('Pending', 'Submitted', 'Released', 'Forfeited')),
  tender_result VARCHAR(24) NOT NULL DEFAULT 'Pending' CHECK (tender_result IN ('Pending', 'Win', 'Lose')),
  remarks TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE tender_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id UUID NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
  item_id UUID REFERENCES items(id),
  item_name VARCHAR(200) NOT NULL,
  unit_name VARCHAR(32) NOT NULL,
  quantity NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
  rate NUMERIC(18, 4) NOT NULL CHECK (rate >= 0),
  amount NUMERIC(18, 4) NOT NULL CHECK (amount >= 0)
);

CREATE TABLE tender_tracking (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id UUID NOT NULL UNIQUE REFERENCES tenders(id) ON DELETE CASCADE,
  tender_number VARCHAR(64) NOT NULL,
  tender_name VARCHAR(200) NOT NULL,
  address TEXT NOT NULL,
  contact_info VARCHAR(160) NOT NULL,
  last_submission_date DATE NOT NULL,
  item_name VARCHAR(200) NOT NULL,
  unit VARCHAR(32) NOT NULL,
  quantity NUMERIC(18, 4) NOT NULL,
  rate_incl_vat NUMERIC(18, 4) NOT NULL,
  amount NUMERIC(18, 4) NOT NULL,
  muchulka_status VARCHAR(48) NOT NULL DEFAULT 'Pending',
  muchulka_date DATE,
  loi_status VARCHAR(48) NOT NULL DEFAULT 'Pending',
  loi_date DATE,
  loa_status VARCHAR(48) NOT NULL DEFAULT 'Pending',
  loa_date DATE,
  pg_status VARCHAR(48) NOT NULL DEFAULT 'Pending',
  pg_date DATE,
  sample_submission_status VARCHAR(48) NOT NULL DEFAULT 'Pending',
  sample_submission_date DATE,
  production_status VARCHAR(48) NOT NULL DEFAULT 'Not Started',
  dispatch_status VARCHAR(48) NOT NULL DEFAULT 'Pending',
  dispatch_date DATE,
  remarks TEXT,
  updated_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE inventory_balances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES items(id),
  warehouse_id UUID NOT NULL REFERENCES warehouses(id),
  opening_qty NUMERIC(18, 4) NOT NULL DEFAULT 0,
  received_qty NUMERIC(18, 4) NOT NULL DEFAULT 0,
  issued_qty NUMERIC(18, 4) NOT NULL DEFAULT 0,
  closing_qty NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (closing_qty >= 0),
  weighted_avg_rate NUMERIC(18, 4) NOT NULL DEFAULT 0,
  stock_value_npr NUMERIC(18, 4) NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (item_id, warehouse_id)
);

CREATE TABLE inventory_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  txn_number VARCHAR(48) NOT NULL UNIQUE,
  txn_date DATE NOT NULL,
  txn_type VARCHAR(32) NOT NULL CHECK (txn_type IN ('OPENING', 'GRN_RECEIPT', 'PROD_ISSUE', 'PROD_RECEIPT', 'DISPATCH', 'ADJUSTMENT')),
  item_id UUID NOT NULL REFERENCES items(id),
  warehouse_id UUID NOT NULL REFERENCES warehouses(id),
  reference_type VARCHAR(48) NOT NULL,
  reference_id UUID NOT NULL,
  reference_number VARCHAR(64) NOT NULL,
  batch_number VARCHAR(64),
  in_qty NUMERIC(18, 4) NOT NULL DEFAULT 0,
  out_qty NUMERIC(18, 4) NOT NULL DEFAULT 0,
  unit_rate NUMERIC(18, 4) NOT NULL DEFAULT 0,
  total_value_npr NUMERIC(18, 4) NOT NULL DEFAULT 0,
  balance_after NUMERIC(18, 4) NOT NULL DEFAULT 0,
  remarks TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE bom (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bom_code VARCHAR(48) NOT NULL UNIQUE,
  bom_name VARCHAR(200) NOT NULL UNIQUE,
  finished_item_id UUID NOT NULL REFERENCES items(id),
  output_quantity NUMERIC(18, 4) NOT NULL DEFAULT 1,
  total_input_cost NUMERIC(18, 4) NOT NULL DEFAULT 0,
  total_output_value NUMERIC(18, 4) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE bom_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bom_id UUID NOT NULL REFERENCES bom(id) ON DELETE CASCADE,
  side VARCHAR(16) NOT NULL CHECK (side IN ('INPUT', 'OUTPUT')),
  item_id UUID NOT NULL REFERENCES items(id),
  quantity NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
  rate NUMERIC(18, 4) NOT NULL CHECK (rate >= 0),
  amount NUMERIC(18, 4) NOT NULL CHECK (amount >= 0)
);

CREATE TABLE production_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  prod_order_number VARCHAR(48) NOT NULL UNIQUE,
  bom_id UUID NOT NULL REFERENCES bom(id),
  finished_item_id UUID NOT NULL REFERENCES items(id),
  warehouse_id UUID NOT NULL REFERENCES warehouses(id),
  planned_date DATE NOT NULL,
  planned_qty NUMERIC(18, 4) NOT NULL CHECK (planned_qty > 0),
  produced_qty NUMERIC(18, 4) NOT NULL DEFAULT 0,
  rejected_qty NUMERIC(18, 4) NOT NULL DEFAULT 0,
  wastage_qty NUMERIC(18, 4) NOT NULL DEFAULT 0,
  efficiency_pct NUMERIC(8, 2) NOT NULL DEFAULT 0,
  total_production_cost NUMERIC(18, 4) NOT NULL DEFAULT 0,
  batch_number VARCHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'Planned' CHECK (status IN ('Planned', 'Materials Issued', 'Completed', 'Cancelled')),
  remarks TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE production_issues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_number VARCHAR(48) NOT NULL UNIQUE,
  production_order_id UUID NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
  issue_date DATE NOT NULL,
  item_id UUID NOT NULL REFERENCES items(id),
  warehouse_id UUID NOT NULL REFERENCES warehouses(id),
  quantity NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
  unit_rate NUMERIC(18, 4) NOT NULL DEFAULT 0,
  total_cost NUMERIC(18, 4) NOT NULL DEFAULT 0,
  wastage_qty NUMERIC(18, 4) NOT NULL DEFAULT 0,
  batch_number VARCHAR(64),
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE production_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number VARCHAR(48) NOT NULL UNIQUE,
  production_order_id UUID NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
  receipt_date DATE NOT NULL,
  item_id UUID NOT NULL REFERENCES items(id),
  warehouse_id UUID NOT NULL REFERENCES warehouses(id),
  produced_qty NUMERIC(18, 4) NOT NULL CHECK (produced_qty >= 0),
  rejected_qty NUMERIC(18, 4) NOT NULL DEFAULT 0,
  wastage_qty NUMERIC(18, 4) NOT NULL DEFAULT 0,
  unit_cost NUMERIC(18, 4) NOT NULL DEFAULT 0,
  total_cost NUMERIC(18, 4) NOT NULL DEFAULT 0,
  batch_number VARCHAR(64) NOT NULL,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE grn (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  grn_number VARCHAR(48) NOT NULL UNIQUE,
  grn_date DATE NOT NULL,
  po_id UUID NOT NULL REFERENCES purchase_orders(id),
  supplier_id UUID NOT NULL REFERENCES suppliers(id),
  warehouse_id UUID NOT NULL REFERENCES warehouses(id),
  invoice_number VARCHAR(80) NOT NULL,
  invoice_date DATE NOT NULL,
  currency VARCHAR(10) NOT NULL DEFAULT 'NPR',
  exchange_rate_npr NUMERIC(18, 4) NOT NULL DEFAULT 1,
  total_value_npr NUMERIC(18, 4) NOT NULL DEFAULT 0,
  status VARCHAR(24) NOT NULL DEFAULT 'Posted' CHECK (status IN ('Draft', 'Posted')),
  remarks TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (po_id, invoice_number)
);

CREATE TABLE grn_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  grn_id UUID NOT NULL REFERENCES grn(id) ON DELETE CASCADE,
  po_item_id UUID NOT NULL REFERENCES purchase_order_items(id),
  item_id UUID NOT NULL REFERENCES items(id),
  quantity NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
  unit_id UUID NOT NULL REFERENCES units(id),
  unit_price NUMERIC(18, 4) NOT NULL DEFAULT 0,
  value_npr NUMERIC(18, 4) NOT NULL DEFAULT 0,
  batch_number VARCHAR(64) NOT NULL,
  storage_location VARCHAR(120) NOT NULL,
  manufacturing_date DATE,
  expiry_date DATE
);

CREATE TABLE dispatch (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dispatch_number VARCHAR(48) NOT NULL UNIQUE,
  dispatch_date DATE NOT NULL,
  customer_id UUID NOT NULL REFERENCES customers(id),
  warehouse_id UUID NOT NULL REFERENCES warehouses(id),
  vehicle_number VARCHAR(48) NOT NULL,
  driver_name VARCHAR(120) NOT NULL,
  driver_phone VARCHAR(48) NOT NULL,
  delivery_challan_number VARCHAR(64) NOT NULL UNIQUE,
  status VARCHAR(24) NOT NULL DEFAULT 'Confirmed' CHECK (status IN ('Draft', 'Confirmed', 'Delivered')),
  total_qty NUMERIC(18, 4) NOT NULL DEFAULT 0,
  total_value_npr NUMERIC(18, 4) NOT NULL DEFAULT 0,
  remarks TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE dispatch_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dispatch_id UUID NOT NULL REFERENCES dispatch(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES items(id),
  quantity NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
  unit_rate NUMERIC(18, 4) NOT NULL DEFAULT 0,
  total_value_npr NUMERIC(18, 4) NOT NULL DEFAULT 0,
  batch_number VARCHAR(64)
);

CREATE TABLE approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type VARCHAR(48) NOT NULL,
  entity_id UUID NOT NULL,
  action VARCHAR(24) NOT NULL CHECK (action IN ('APPROVED', 'REJECTED')),
  remarks TEXT,
  acted_by UUID NOT NULL REFERENCES users(id),
  acted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id),
  username VARCHAR(80) NOT NULL,
  action VARCHAR(64) NOT NULL,
  module VARCHAR(64) NOT NULL,
  entity_id VARCHAR(64),
  details TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
