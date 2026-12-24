-- WHREP Operations Platform - Initial PostgreSQL 16 Schema
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Dynamic Warehouses (never hardcoded)
CREATE TABLE IF NOT EXISTS warehouses (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL UNIQUE,
  code VARCHAR(32) UNIQUE,
  address TEXT,
  timezone VARCHAR(64) NOT NULL DEFAULT 'America/Los_Angeles',
  extensiv_warehouse_id VARCHAR(64),
  external_mappings JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Profiles & Permissions
CREATE TABLE IF NOT EXISTS profiles (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  user_type VARCHAR(16) NOT NULL CHECK (user_type IN ('staff', 'customer')),
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS permissions (
  code VARCHAR(80) PRIMARY KEY,
  group_name VARCHAR(64) NOT NULL,
  description TEXT NOT NULL,
  user_type VARCHAR(16) NOT NULL CHECK (user_type IN ('staff', 'customer', 'both'))
);

CREATE TABLE IF NOT EXISTS profile_permissions (
  profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  permission_code VARCHAR(80) NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
  PRIMARY KEY (profile_id, permission_code)
);

-- Customers (Tenants)
CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY,
  name VARCHAR(200) NOT NULL UNIQUE,
  operations_email VARCHAR(255) NOT NULL,
  billing_email VARCHAR(255),
  manager_email VARCHAR(255),
  three_pl_id VARCHAR(4) CHECK (three_pl_id IS NULL OR char_length(three_pl_id) = 4),
  bill_customer_id VARCHAR(120),
  external_mappings JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Users & Dynamic Warehouse Scope
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  first_name VARCHAR(100) NOT NULL,
  last_name VARCHAR(100) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  user_type VARCHAR(16) NOT NULL CHECK (user_type IN ('staff', 'customer')),
  profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  customer_id INTEGER REFERENCES customers(id) ON DELETE RESTRICT,
  warehouse_scope VARCHAR(16) NOT NULL DEFAULT 'all' CHECK (warehouse_scope IN ('all', 'restricted')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT users_tenant_cardinality_chk CHECK (
    (user_type = 'customer' AND customer_id IS NOT NULL)
    OR (user_type = 'staff' AND customer_id IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS user_warehouses (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  PRIMARY KEY (user_id, warehouse_id)
);

CREATE TABLE IF NOT EXISTS password_tokens (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(128) NOT NULL UNIQUE,
  purpose VARCHAR(16) NOT NULL CHECK (purpose IN ('invite', 'reset')),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_keys (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  prefix VARCHAR(24) NOT NULL UNIQUE,
  key_hash VARCHAR(128) NOT NULL UNIQUE,
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Inbound Appointments
CREATE TABLE IF NOT EXISTS appointments (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  warehouse_id INTEGER REFERENCES warehouses(id) ON DELETE RESTRICT,
  date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  door VARCHAR(50),
  container VARCHAR(100) NOT NULL,
  carrier VARCHAR(150) NOT NULL,
  load_number VARCHAR(100),
  loading VARCHAR(32) NOT NULL DEFAULT 'live_unload' CHECK (loading IN ('live_unload', 'drop_off')),
  load_type VARCHAR(32) NOT NULL DEFAULT 'floor_loaded' CHECK (load_type IN ('floor_loaded', 'palletized')),
  po VARCHAR(150),
  notes TEXT,
  status VARCHAR(16) NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Closed', 'Canceled')),
  container_size VARCHAR(16),
  pallets INTEGER NOT NULL DEFAULT 0 CHECK (pallets >= 0),
  charges NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (charges >= 0),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT appointments_time_order_chk CHECK (end_time > start_time)
);

-- Outbound Shipments
CREATE TABLE IF NOT EXISTS outbounds (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  warehouse_id INTEGER REFERENCES warehouses(id) ON DELETE RESTRICT,
  fba_id VARCHAR(120) NOT NULL UNIQUE,
  arn VARCHAR(120),
  pick_done_date DATE NOT NULL,
  pick_up_date DATE NOT NULL,
  carrier VARCHAR(150),
  pallets INTEGER NOT NULL DEFAULT 0 CHECK (pallets >= 0),
  status VARCHAR(16) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Shipped', 'Canceled')),
  notes TEXT,
  delivery_storage_key TEXT,
  delivery_original_name VARCHAR(255),
  delivery_size_bytes INTEGER,
  delivery_content_type VARCHAR(100),
  delivery_sha256 VARCHAR(64),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- FBA Removals
CREATE TABLE IF NOT EXISTS fba_removals (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  reference VARCHAR(150) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Complete', 'Canceled')),
  has_trustworthy_created_at BOOLEAN NOT NULL DEFAULT TRUE,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fba_removal_skus (
  id SERIAL PRIMARY KEY,
  removal_id INTEGER NOT NULL REFERENCES fba_removals(id) ON DELETE CASCADE,
  sku VARCHAR(150) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  box_size VARCHAR(50) NOT NULL,
  box_weight_lb NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (box_weight_lb >= 0),
  qty_per_box INTEGER NOT NULL CHECK (qty_per_box >= 1),
  boxes INTEGER NOT NULL CHECK (boxes >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fba_removal_skus_removal_sku_uidx UNIQUE (removal_id, sku)
);

CREATE TABLE IF NOT EXISTS fba_removal_receipts (
  id SERIAL PRIMARY KEY,
  removal_id INTEGER NOT NULL REFERENCES fba_removals(id) ON DELETE CASCADE,
  sku_id INTEGER NOT NULL REFERENCES fba_removal_skus(id) ON DELETE CASCADE,
  received_date DATE NOT NULL,
  tracking VARCHAR(150) NOT NULL,
  amazon_barcode VARCHAR(150) NOT NULL,
  stated_qty INTEGER NOT NULL CHECK (stated_qty >= 0),
  received_qty INTEGER NOT NULL CHECK (received_qty >= 0),
  damaged_qty INTEGER NOT NULL CHECK (damaged_qty >= 0),
  missing_qty INTEGER NOT NULL CHECK (missing_qty >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Billing: Invoices, Projects, Trucking
CREATE TABLE IF NOT EXISTS invoices (
  id SERIAL PRIMARY KEY,
  bill_customer_id VARCHAR(120) NOT NULL,
  bill_customer_name VARCHAR(200) NOT NULL,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  date_from DATE NOT NULL,
  date_to DATE NOT NULL,
  description TEXT,
  total NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  push_status VARCHAR(16) NOT NULL DEFAULT 'none' CHECK (push_status IN ('none', 'pending', 'pushed', 'failed')),
  push_target_bill_invoice_id VARCHAR(120),
  push_error TEXT,
  invoice_in_bill VARCHAR(120) UNIQUE,
  invoice_number_in_bill VARCHAR(120),
  pushed_at TIMESTAMPTZ,
  pushed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS projects (
  id SERIAL PRIMARY KEY,
  bill_customer_id VARCHAR(120) NOT NULL,
  bill_customer_name VARCHAR(200) NOT NULL,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  due_date DATE,
  notes VARCHAR(70),
  total NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  lead_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  invoice_detail VARCHAR(120),
  billed_manually BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS project_items (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  bill_item_id VARCHAR(120) NOT NULL,
  name VARCHAR(200) NOT NULL,
  description TEXT NOT NULL DEFAULT '---',
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  unit_price NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
  line_total NUMERIC(12, 2) NOT NULL CHECK (line_total >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS trucking (
  id SERIAL PRIMARY KEY,
  bill_customer_id VARCHAR(120) NOT NULL,
  bill_customer_name VARCHAR(200) NOT NULL,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  pro_number VARCHAR(120),
  description TEXT,
  extensiv_transaction_id VARCHAR(120) NOT NULL,
  carrier_order_number VARCHAR(120) NOT NULL,
  ticket_reference VARCHAR(120) NOT NULL,
  cost NUMERIC(12, 2) NOT NULL CHECK (cost >= 0),
  price_quoted NUMERIC(12, 2) NOT NULL CHECK (price_quoted >= 0),
  price_billed NUMERIC(12, 2) NOT NULL CHECK (price_billed >= 0),
  delivery_status VARCHAR(32) NOT NULL DEFAULT '',
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  invoice_detail VARCHAR(120),
  billed_manually BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- High-Throughput WMS Event Stream & Billing Classification
CREATE TABLE IF NOT EXISTS wms_connections (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL UNIQUE,
  provider_type VARCHAR(64) NOT NULL,
  webhook_secret_hash VARCHAR(128),
  status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS billing_categories (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  code VARCHAR(40) NOT NULL UNIQUE,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS billing_codes (
  id SERIAL PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES billing_categories(id) ON DELETE RESTRICT,
  code VARCHAR(60) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL,
  bill_item_id VARCHAR(120),
  unit_of_measure VARCHAR(40) NOT NULL DEFAULT 'each',
  default_rate NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (default_rate >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS billing_classification_rules (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  priority INTEGER NOT NULL DEFAULT 100,
  wms_connection_id INTEGER REFERENCES wms_connections(id) ON DELETE CASCADE,
  event_type VARCHAR(120) NOT NULL,
  warehouse_id INTEGER REFERENCES warehouses(id) ON DELETE RESTRICT,
  customer_id INTEGER REFERENCES customers(id) ON DELETE RESTRICT,
  match_conditions JSONB NOT NULL DEFAULT '{}'::jsonb,
  billing_category_id INTEGER NOT NULL REFERENCES billing_categories(id) ON DELETE RESTRICT,
  billing_code_id INTEGER NOT NULL REFERENCES billing_codes(id) ON DELETE RESTRICT,
  quantity_field VARCHAR(120) NOT NULL DEFAULT 'quantity',
  rate_override NUMERIC(12, 2),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE SEQUENCE IF NOT EXISTS wms_events_id_seq;

CREATE TABLE IF NOT EXISTS wms_events (
  id BIGINT NOT NULL DEFAULT nextval('wms_events_id_seq'),
  wms_connection_id INTEGER NOT NULL REFERENCES wms_connections(id) ON DELETE RESTRICT,
  external_event_id VARCHAR(180) NOT NULL,
  event_type VARCHAR(120) NOT NULL,
  warehouse_id INTEGER REFERENCES warehouses(id) ON DELETE RESTRICT,
  customer_id INTEGER REFERENCES customers(id) ON DELETE RESTRICT,
  warehouse_external_id VARCHAR(120),
  customer_external_id VARCHAR(120),
  occurred_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  schema_version VARCHAR(32) NOT NULL DEFAULT '1.0',
  payload JSONB NOT NULL,
  processing_status VARCHAR(24) NOT NULL DEFAULT 'received'
    CHECK (processing_status IN ('received', 'classified', 'unclassified', 'billed', 'ignored', 'dead_letter')),
  billing_category_id INTEGER REFERENCES billing_categories(id) ON DELETE SET NULL,
  billing_code_id INTEGER REFERENCES billing_codes(id) ON DELETE SET NULL,
  matched_rule_id INTEGER REFERENCES billing_classification_rules(id) ON DELETE SET NULL,
  error_message TEXT,
  processed_at TIMESTAMPTZ,
  PRIMARY KEY (id, occurred_at),
  CONSTRAINT wms_events_dedupe_uidx UNIQUE (wms_connection_id, external_event_id, occurred_at)
) PARTITION BY RANGE (occurred_at);

CREATE TABLE IF NOT EXISTS wms_events_default PARTITION OF wms_events DEFAULT;

CREATE OR REPLACE FUNCTION ensure_wms_events_partition(target_month DATE)
RETURNS VOID AS $$
DECLARE
  start_date DATE := date_trunc('month', target_month)::DATE;
  end_date DATE := (date_trunc('month', target_month) + INTERVAL '1 month')::DATE;
  part_name TEXT := format('wms_events_%s', to_char(start_date, 'YYYY_MM'));
BEGIN
  EXECUTE format(
    'CREATE TABLE IF NOT EXISTS %I PARTITION OF wms_events FOR VALUES FROM (%L) TO (%L)',
    part_name,
    start_date::TIMESTAMPTZ,
    end_date::TIMESTAMPTZ
  );
END;
$$ LANGUAGE plpgsql;

SELECT ensure_wms_events_partition(CURRENT_DATE);
SELECT ensure_wms_events_partition((CURRENT_DATE + INTERVAL '1 month')::DATE);

CREATE SEQUENCE IF NOT EXISTS billable_charges_id_seq;

CREATE TABLE IF NOT EXISTS billable_charges (
  id BIGINT PRIMARY KEY DEFAULT nextval('billable_charges_id_seq'),
  source_event_id BIGINT,
  source_event_occurred_at TIMESTAMPTZ,
  wms_connection_id INTEGER REFERENCES wms_connections(id) ON DELETE SET NULL,
  billing_category_id INTEGER NOT NULL REFERENCES billing_categories(id) ON DELETE RESTRICT,
  billing_code_id INTEGER NOT NULL REFERENCES billing_codes(id) ON DELETE RESTRICT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  customer_id INTEGER REFERENCES customers(id) ON DELETE RESTRICT,
  bill_customer_id VARCHAR(120) NOT NULL,
  bill_customer_name VARCHAR(200) NOT NULL,
  description TEXT NOT NULL DEFAULT '---',
  quantity NUMERIC(12, 3) NOT NULL DEFAULT 1.000 CHECK (quantity >= 0),
  unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (unit_price >= 0),
  total NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (total >= 0),
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  invoice_detail VARCHAR(120),
  billed_manually BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL DEFAULT 1,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT billable_charges_source_event_uidx UNIQUE (wms_connection_id, source_event_id)
);

-- Prospects, Audit, Idempotency, Jobs
CREATE TABLE IF NOT EXISTS prospect_submissions (
  id SERIAL PRIMARY KEY,
  business_type VARCHAR(16) NOT NULL CHECK (business_type IN ('B2C', 'B2B', 'FBA')),
  submitted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_email VARCHAR(255),
  action VARCHAR(80) NOT NULL,
  target_type VARCHAR(64) NOT NULL,
  target_id VARCHAR(120),
  request_id VARCHAR(120),
  ip_address VARCHAR(64),
  before_state JSONB,
  after_state JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key VARCHAR(128) PRIMARY KEY,
  scope VARCHAR(64) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed')),
  response_status INTEGER,
  response_body JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS job_runs (
  id SERIAL PRIMARY KEY,
  job_name VARCHAR(80) NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT
);

-- Core B-Tree Indexes
CREATE INDEX IF NOT EXISTS idx_appointments_customer_date ON appointments (customer_id, date, status);
CREATE INDEX IF NOT EXISTS idx_appointments_warehouse_date ON appointments (warehouse_id, date, status);
CREATE INDEX IF NOT EXISTS idx_outbounds_customer_status ON outbounds (customer_id, status, pick_up_date DESC);
CREATE INDEX IF NOT EXISTS idx_outbounds_warehouse_status ON outbounds (warehouse_id, status, pick_up_date DESC);
CREATE INDEX IF NOT EXISTS idx_fba_removals_customer_status ON fba_removals (customer_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fba_removals_warehouse_status ON fba_removals (warehouse_id, status);
CREATE INDEX IF NOT EXISTS idx_fba_receipts_removal_sku ON fba_removal_receipts (removal_id, sku_id);
CREATE INDEX IF NOT EXISTS idx_projects_bill_customer_created ON projects (bill_customer_id, warehouse_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_invoice ON projects (invoice_id);
CREATE INDEX IF NOT EXISTS idx_trucking_bill_customer_created ON trucking (bill_customer_id, warehouse_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_trucking_invoice ON trucking (invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoices_bill_customer_created ON invoices (bill_customer_id, warehouse_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs (actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_job_runs_name_started ON job_runs (job_name, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_wms_events_status_occurred ON wms_events (processing_status, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_wms_events_customer_warehouse ON wms_events (customer_id, warehouse_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_billable_charges_invoice ON billable_charges (bill_customer_id, warehouse_id, invoice_id);

-- PostgreSQL pg_trgm GIN Indexes for <400ms substring search at 10x+ volume
CREATE INDEX IF NOT EXISTS idx_customers_name_trgm ON customers USING GIN (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_appointments_container_trgm ON appointments USING GIN (container gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_appointments_po_trgm ON appointments USING GIN (po gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_outbounds_fba_id_trgm ON outbounds USING GIN (fba_id gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_outbounds_arn_trgm ON outbounds USING GIN (arn gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_fba_removals_ref_trgm ON fba_removals USING GIN (reference gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_trucking_pro_trgm ON trucking USING GIN (pro_number gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_trucking_extensiv_trgm ON trucking USING GIN (extensiv_transaction_id gin_trgm_ops);

-- Post-migration sequence reset helper (Section 9 & 11)
CREATE OR REPLACE FUNCTION reset_all_sequences()
RETURNS VOID AS $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT table_name, column_name, pg_get_serial_sequence(format('%I.%I', table_schema, table_name), column_name) AS seq_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND column_default LIKE 'nextval(%'
  LOOP
    IF rec.seq_name IS NOT NULL THEN
      EXECUTE format(
        'SELECT setval(%L, COALESCE((SELECT MAX(%I) FROM %I), 1), (SELECT COUNT(*) > 0 FROM %I))',
        rec.seq_name,
        rec.column_name,
        rec.table_name,
        rec.table_name
      );
    END IF;
  END LOOP;
END;
$$ LANGUAGE plpgsql;
