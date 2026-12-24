import {
  bigint,
  bigserial,
  boolean,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  serial,
  text,
  time,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

// --- Dynamic Warehouses ---
export const warehouses = pgTable('warehouses', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 120 }).notNull().unique(),
  code: varchar('code', { length: 32 }).unique(),
  address: text('address'),
  timezone: varchar('timezone', { length: 64 }).notNull().default('America/Los_Angeles'),
  extensivWarehouseId: varchar('extensiv_warehouse_id', { length: 64 }),
  externalMappings: jsonb('external_mappings').$type<Record<string, string>>().notNull().default({}),
  status: varchar('status', { length: 16 }).notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// --- RBAC: Profiles & Permissions ---
export const profiles = pgTable('profiles', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 100 }).notNull().unique(),
  userType: varchar('user_type', { length: 16 }).notNull(), // 'staff' | 'customer'
  isSystem: boolean('is_system').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const permissions = pgTable('permissions', {
  code: varchar('code', { length: 80 }).primaryKey(),
  groupName: varchar('group_name', { length: 64 }).notNull(),
  description: text('description').notNull(),
  userType: varchar('user_type', { length: 16 }).notNull(), // 'staff' | 'customer' | 'both'
});

export const profilePermissions = pgTable(
  'profile_permissions',
  {
    profileId: integer('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    permissionCode: varchar('permission_code', { length: 80 })
      .notNull()
      .references(() => permissions.code, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.profileId, t.permissionCode] })],
);

// --- Customers (Tenants) ---
export const customers = pgTable('customers', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 200 }).notNull().unique(),
  operationsEmail: varchar('operations_email', { length: 255 }).notNull(),
  billingEmail: varchar('billing_email', { length: 255 }),
  managerEmail: varchar('manager_email', { length: 255 }),
  threePlId: varchar('three_pl_id', { length: 4 }),
  billCustomerId: varchar('bill_customer_id', { length: 120 }),
  externalMappings: jsonb('external_mappings').$type<Record<string, string>>().notNull().default({}),
  status: varchar('status', { length: 16 }).notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// --- Users & Warehouse Scopes ---
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  firstName: varchar('first_name', { length: 100 }).notNull(),
  lastName: varchar('last_name', { length: 100 }).notNull(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  userType: varchar('user_type', { length: 16 }).notNull(), // 'staff' | 'customer'
  profileId: integer('profile_id')
    .notNull()
    .references(() => profiles.id, { onDelete: 'restrict' }),
  customerId: integer('customer_id').references(() => customers.id, { onDelete: 'restrict' }),
  warehouseScope: varchar('warehouse_scope', { length: 16 }).notNull().default('all'), // 'all' | 'restricted'
  isActive: boolean('is_active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const userWarehouses = pgTable(
  'user_warehouses',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    warehouseId: integer('warehouse_id')
      .notNull()
      .references(() => warehouses.id, { onDelete: 'restrict' }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.warehouseId] })],
);

export const passwordTokens = pgTable('password_tokens', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: varchar('token_hash', { length: 128 }).notNull().unique(),
  purpose: varchar('purpose', { length: 16 }).notNull(), // 'invite' | 'reset'
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const apiKeys = pgTable('api_keys', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 120 }).notNull(),
  prefix: varchar('prefix', { length: 24 }).notNull().unique(),
  keyHash: varchar('key_hash', { length: 128 }).notNull().unique(),
  permissions: jsonb('permissions').$type<string[]>().notNull().default([]),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// --- Inbound Appointments ---
export const appointments = pgTable('appointments', {
  id: serial('id').primaryKey(),
  customerId: integer('customer_id')
    .notNull()
    .references(() => customers.id, { onDelete: 'restrict' }),
  warehouseId: integer('warehouse_id').references(() => warehouses.id, { onDelete: 'restrict' }),
  date: date('date', { mode: 'string' }).notNull(),
  startTime: time('start_time').notNull(),
  endTime: time('end_time').notNull(),
  door: varchar('door', { length: 50 }),
  container: varchar('container', { length: 100 }).notNull(),
  carrier: varchar('carrier', { length: 150 }).notNull(),
  loadNumber: varchar('load_number', { length: 100 }),
  loading: varchar('loading', { length: 32 }).notNull().default('live_unload'),
  loadType: varchar('load_type', { length: 32 }).notNull().default('floor_loaded'),
  po: varchar('po', { length: 150 }),
  notes: text('notes'),
  status: varchar('status', { length: 16 }).notNull().default('Open'),
  containerSize: varchar('container_size', { length: 16 }),
  pallets: integer('pallets').notNull().default(0),
  charges: numeric('charges', { precision: 12, scale: 2 }).notNull().default('0.00'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// --- Outbound Shipments ---
export const outbounds = pgTable('outbounds', {
  id: serial('id').primaryKey(),
  customerId: integer('customer_id')
    .notNull()
    .references(() => customers.id, { onDelete: 'restrict' }),
  warehouseId: integer('warehouse_id').references(() => warehouses.id, { onDelete: 'restrict' }),
  fbaId: varchar('fba_id', { length: 120 }).notNull().unique(),
  arn: varchar('arn', { length: 120 }),
  pickDoneDate: date('pick_done_date', { mode: 'string' }).notNull(),
  pickUpDate: date('pick_up_date', { mode: 'string' }).notNull(),
  carrier: varchar('carrier', { length: 150 }),
  pallets: integer('pallets').notNull().default(0),
  status: varchar('status', { length: 16 }).notNull().default('Pending'),
  notes: text('notes'),
  deliveryStorageKey: text('delivery_storage_key'),
  deliveryOriginalName: varchar('delivery_original_name', { length: 255 }),
  deliverySizeBytes: integer('delivery_size_bytes'),
  deliveryContentType: varchar('delivery_content_type', { length: 100 }),
  deliverySha256: varchar('delivery_sha256', { length: 64 }),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// --- FBA Removals ---
export const fbaRemovals = pgTable('fba_removals', {
  id: serial('id').primaryKey(),
  customerId: integer('customer_id')
    .notNull()
    .references(() => customers.id, { onDelete: 'restrict' }),
  warehouseId: integer('warehouse_id')
    .notNull()
    .references(() => warehouses.id, { onDelete: 'restrict' }),
  reference: varchar('reference', { length: 150 }).notNull(),
  status: varchar('status', { length: 16 }).notNull().default('Open'),
  hasTrustworthyCreatedAt: boolean('has_trustworthy_created_at').notNull().default(true),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const fbaRemovalSkus = pgTable(
  'fba_removal_skus',
  {
    id: serial('id').primaryKey(),
    removalId: integer('removal_id')
      .notNull()
      .references(() => fbaRemovals.id, { onDelete: 'cascade' }),
    sku: varchar('sku', { length: 150 }).notNull(),
    quantity: integer('quantity').notNull(),
    boxSize: varchar('box_size', { length: 50 }).notNull(),
    boxWeightLb: numeric('box_weight_lb', { precision: 10, scale: 2 }).notNull().default('0.00'),
    qtyPerBox: integer('qty_per_box').notNull(),
    boxes: integer('boxes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('fba_removal_skus_removal_sku_uidx').on(t.removalId, t.sku)],
);

export const fbaRemovalReceipts = pgTable('fba_removal_receipts', {
  id: serial('id').primaryKey(),
  removalId: integer('removal_id')
    .notNull()
    .references(() => fbaRemovals.id, { onDelete: 'cascade' }),
  skuId: integer('sku_id')
    .notNull()
    .references(() => fbaRemovalSkus.id, { onDelete: 'cascade' }),
  receivedDate: date('received_date', { mode: 'string' }).notNull(),
  tracking: varchar('tracking', { length: 150 }).notNull(),
  amazonBarcode: varchar('amazon_barcode', { length: 150 }).notNull(),
  statedQty: integer('stated_qty').notNull(),
  receivedQty: integer('received_qty').notNull(),
  damagedQty: integer('damaged_qty').notNull(),
  missingQty: integer('missing_qty').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// --- Billing: Invoices, Projects, Trucking ---
export const invoices = pgTable('invoices', {
  id: serial('id').primaryKey(),
  billCustomerId: varchar('bill_customer_id', { length: 120 }).notNull(),
  billCustomerName: varchar('bill_customer_name', { length: 200 }).notNull(),
  warehouseId: integer('warehouse_id')
    .notNull()
    .references(() => warehouses.id, { onDelete: 'restrict' }),
  dateFrom: date('date_from', { mode: 'string' }).notNull(),
  dateTo: date('date_to', { mode: 'string' }).notNull(),
  description: text('description'),
  total: numeric('total', { precision: 12, scale: 2 }).notNull().default('0.00'),
  pushStatus: varchar('push_status', { length: 16 }).notNull().default('none'), // none|pending|pushed|failed
  pushTargetBillInvoiceId: varchar('push_target_bill_invoice_id', { length: 120 }),
  pushError: text('push_error'),
  invoiceInBill: varchar('invoice_in_bill', { length: 120 }).unique(),
  invoiceNumberInBill: varchar('invoice_number_in_bill', { length: 120 }),
  pushedAt: timestamp('pushed_at', { withTimezone: true }),
  pushedBy: integer('pushed_by').references(() => users.id, { onDelete: 'set null' }),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const projects = pgTable('projects', {
  id: serial('id').primaryKey(),
  billCustomerId: varchar('bill_customer_id', { length: 120 }).notNull(),
  billCustomerName: varchar('bill_customer_name', { length: 200 }).notNull(),
  warehouseId: integer('warehouse_id')
    .notNull()
    .references(() => warehouses.id, { onDelete: 'restrict' }),
  dueDate: date('due_date', { mode: 'string' }),
  notes: varchar('notes', { length: 70 }),
  total: numeric('total', { precision: 12, scale: 2 }).notNull().default('0.00'),
  leadUserId: integer('lead_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  invoiceId: integer('invoice_id').references(() => invoices.id, { onDelete: 'set null' }),
  invoiceDetail: varchar('invoice_detail', { length: 120 }),
  billedManually: boolean('billed_manually').notNull().default(false),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const projectItems = pgTable('project_items', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  billItemId: varchar('bill_item_id', { length: 120 }).notNull(),
  name: varchar('name', { length: 200 }).notNull(),
  description: text('description').notNull().default('---'),
  quantity: integer('quantity').notNull(),
  unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull(),
  lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const trucking = pgTable('trucking', {
  id: serial('id').primaryKey(),
  billCustomerId: varchar('bill_customer_id', { length: 120 }).notNull(),
  billCustomerName: varchar('bill_customer_name', { length: 200 }).notNull(),
  warehouseId: integer('warehouse_id')
    .notNull()
    .references(() => warehouses.id, { onDelete: 'restrict' }),
  proNumber: varchar('pro_number', { length: 120 }),
  description: text('description'),
  extensivTransactionId: varchar('extensiv_transaction_id', { length: 120 }).notNull(),
  carrierOrderNumber: varchar('carrier_order_number', { length: 120 }).notNull(),
  ticketReference: varchar('ticket_reference', { length: 120 }).notNull(),
  cost: numeric('cost', { precision: 12, scale: 2 }).notNull(),
  priceQuoted: numeric('price_quoted', { precision: 12, scale: 2 }).notNull(),
  priceBilled: numeric('price_billed', { precision: 12, scale: 2 }).notNull(),
  deliveryStatus: varchar('delivery_status', { length: 32 }).notNull().default(''),
  invoiceId: integer('invoice_id').references(() => invoices.id, { onDelete: 'set null' }),
  invoiceDetail: varchar('invoice_detail', { length: 120 }),
  billedManually: boolean('billed_manually').notNull().default(false),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// --- High-Throughput WMS Event Streaming & Automated Billing Classification ---
export const wmsConnections = pgTable('wms_connections', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 120 }).notNull().unique(),
  providerType: varchar('provider_type', { length: 64 }).notNull(),
  webhookSecretHash: varchar('webhook_secret_hash', { length: 128 }),
  status: varchar('status', { length: 16 }).notNull().default('active'),
  config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const billingCategories = pgTable('billing_categories', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 100 }).notNull().unique(),
  code: varchar('code', { length: 40 }).notNull().unique(),
  description: text('description'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const billingCodes = pgTable('billing_codes', {
  id: serial('id').primaryKey(),
  categoryId: integer('category_id')
    .notNull()
    .references(() => billingCategories.id, { onDelete: 'restrict' }),
  code: varchar('code', { length: 60 }).notNull().unique(),
  name: varchar('name', { length: 150 }).notNull(),
  billItemId: varchar('bill_item_id', { length: 120 }),
  unitOfMeasure: varchar('unit_of_measure', { length: 40 }).notNull().default('each'),
  defaultRate: numeric('default_rate', { precision: 12, scale: 2 }).notNull().default('0.00'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const billingClassificationRules = pgTable('billing_classification_rules', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 150 }).notNull(),
  priority: integer('priority').notNull().default(100),
  wmsConnectionId: integer('wms_connection_id').references(() => wmsConnections.id, {
    onDelete: 'cascade',
  }),
  eventType: varchar('event_type', { length: 120 }).notNull(),
  warehouseId: integer('warehouse_id').references(() => warehouses.id, { onDelete: 'restrict' }),
  customerId: integer('customer_id').references(() => customers.id, { onDelete: 'restrict' }),
  matchConditions: jsonb('match_conditions').$type<Record<string, unknown>>().notNull().default({}),
  billingCategoryId: integer('billing_category_id')
    .notNull()
    .references(() => billingCategories.id, { onDelete: 'restrict' }),
  billingCodeId: integer('billing_code_id')
    .notNull()
    .references(() => billingCodes.id, { onDelete: 'restrict' }),
  quantityField: varchar('quantity_field', { length: 120 }).notNull().default('quantity'),
  rateOverride: numeric('rate_override', { precision: 12, scale: 2 }),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Range-partitioned by occurred_at in PostgreSQL migration
export const wmsEvents = pgTable('wms_events', {
  id: bigserial('id', { mode: 'number' }).notNull(),
  wmsConnectionId: integer('wms_connection_id')
    .notNull()
    .references(() => wmsConnections.id, { onDelete: 'restrict' }),
  externalEventId: varchar('external_event_id', { length: 180 }).notNull(),
  eventType: varchar('event_type', { length: 120 }).notNull(),
  warehouseId: integer('warehouse_id').references(() => warehouses.id, { onDelete: 'restrict' }),
  customerId: integer('customer_id').references(() => customers.id, { onDelete: 'restrict' }),
  warehouseExternalId: varchar('warehouse_external_id', { length: 120 }),
  customerExternalId: varchar('customer_external_id', { length: 120 }),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  schemaVersion: varchar('schema_version', { length: 32 }).notNull().default('1.0'),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  processingStatus: varchar('processing_status', { length: 24 }).notNull().default('received'),
  billingCategoryId: integer('billing_category_id').references(() => billingCategories.id, {
    onDelete: 'set null',
  }),
  billingCodeId: integer('billing_code_id').references(() => billingCodes.id, {
    onDelete: 'set null',
  }),
  matchedRuleId: integer('matched_rule_id').references(() => billingClassificationRules.id, {
    onDelete: 'set null',
  }),
  errorMessage: text('error_message'),
  processedAt: timestamp('processed_at', { withTimezone: true }),
});

export const billableCharges = pgTable('billable_charges', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  sourceEventId: bigint('source_event_id', { mode: 'number' }),
  sourceEventOccurredAt: timestamp('source_event_occurred_at', { withTimezone: true }),
  wmsConnectionId: integer('wms_connection_id').references(() => wmsConnections.id, {
    onDelete: 'set null',
  }),
  billingCategoryId: integer('billing_category_id')
    .notNull()
    .references(() => billingCategories.id, { onDelete: 'restrict' }),
  billingCodeId: integer('billing_code_id')
    .notNull()
    .references(() => billingCodes.id, { onDelete: 'restrict' }),
  warehouseId: integer('warehouse_id')
    .notNull()
    .references(() => warehouses.id, { onDelete: 'restrict' }),
  customerId: integer('customer_id').references(() => customers.id, { onDelete: 'restrict' }),
  billCustomerId: varchar('bill_customer_id', { length: 120 }).notNull(),
  billCustomerName: varchar('bill_customer_name', { length: 200 }).notNull(),
  description: text('description').notNull().default('---'),
  quantity: numeric('quantity', { precision: 12, scale: 3 }).notNull().default('1.000'),
  unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull().default('0.00'),
  total: numeric('total', { precision: 12, scale: 2 }).notNull().default('0.00'),
  invoiceId: integer('invoice_id').references(() => invoices.id, { onDelete: 'set null' }),
  invoiceDetail: varchar('invoice_detail', { length: 120 }),
  billedManually: boolean('billed_manually').notNull().default(false),
  version: integer('version').notNull().default(1),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// --- Prospects, Audit, Idempotency, Jobs ---
export const prospectSubmissions = pgTable('prospect_submissions', {
  id: serial('id').primaryKey(),
  businessType: varchar('business_type', { length: 16 }).notNull(),
  submittedBy: integer('submitted_by').references(() => users.id, { onDelete: 'set null' }),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  actorEmail: varchar('actor_email', { length: 255 }),
  action: varchar('action', { length: 80 }).notNull(),
  targetType: varchar('target_type', { length: 64 }).notNull(),
  targetId: varchar('target_id', { length: 120 }),
  requestId: varchar('request_id', { length: 120 }),
  ipAddress: varchar('ip_address', { length: 64 }),
  beforeState: jsonb('before_state').$type<Record<string, unknown> | null>(),
  afterState: jsonb('after_state').$type<Record<string, unknown> | null>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const idempotencyKeys = pgTable('idempotency_keys', {
  key: varchar('key', { length: 128 }).primaryKey(),
  scope: varchar('scope', { length: 64 }).notNull(),
  status: varchar('status', { length: 24 }).notNull().default('pending'), // pending|completed|failed
  responseStatus: integer('response_status'),
  responseBody: jsonb('response_body').$type<Record<string, unknown> | null>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const jobRuns = pgTable('job_runs', {
  id: serial('id').primaryKey(),
  jobName: varchar('job_name', { length: 80 }).notNull(),
  status: varchar('status', { length: 24 }).notNull(), // running|succeeded|failed
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
  errorMessage: text('error_message'),
});
