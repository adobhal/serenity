import { z } from 'zod';
import {
  BILL_ITEM_TYPES,
  CONTAINER_SIZES,
  FBA_STATUSES,
  INBOUND_STATUSES,
  LOAD_TYPES,
  LOADING_TYPES,
  OUTBOUND_STATUSES,
  PROSPECT_BUSINESS_TYPES,
  RECORD_STATUSES,
  TRUCKING_DELIVERY_STATUSES,
  USER_TYPES,
  WAREHOUSE_SCOPES,
  checkPasswordPolicy,
} from './constants.js';

export const moneySchema = z
  .union([z.number(), z.string()])
  .transform((val) => {
    const num = typeof val === 'string' ? Number(val) : val;
    return Number.isFinite(num) ? Math.round(num * 100) / 100 : NaN;
  })
  .refine((val) => Number.isFinite(val) && val >= 0 && val <= 99999999.99, {
    message: 'Amount must be a non-negative monetary value up to 99,999,999.99',
  });

export const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
export const timeOnlySchema = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Expected HH:MM');

export const passwordPolicySchema = z.string().superRefine((password, ctx) => {
  const result = checkPasswordPolicy(password);
  if (!result.minLength) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Password must be at least 10 characters.' });
  }
  if (!result.notAllNumeric) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Password cannot be entirely numeric.' });
  }
  if (!result.notCommon) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Password is too common.' });
  }
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(50),
  sort_by: z.string().optional(),
  sort_dir: z.enum(['asc', 'desc']).optional(),
  q: z.string().trim().max(200).optional(),
});

export const apiErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
});

export const paginationMetaSchema = z.object({
  page: z.number().int(),
  page_size: z.number().int(),
  total_items: z.number().int(),
  total_pages: z.number().int(),
});

export const authMeResponseSchema = z.object({
  user: z.object({
    id: z.number().int(),
    first_name: z.string(),
    last_name: z.string(),
    full_name: z.string(),
    email: z.string().email(),
    user_type: z.enum(['staff', 'customer']),
  }),
  profile: z.object({
    id: z.number().int(),
    name: z.string(),
  }),
  permissions: z.array(z.string()),
  warehouse_scope: z.enum(['all', 'restricted']),
  assigned_warehouses: z.array(
    z.object({
      id: z.number().int(),
      name: z.string(),
      code: z.string().nullable(),
    }),
  ),
  tenant: z
    .object({
      id: z.number().int(),
      name: z.string(),
    })
    .nullable(),
  landing_path: z.string(),
  csrf_token: z.string().nullable(),
});

export const csrfResponseSchema = z.object({
  csrf_token: z.string().nullable(),
});

export const loginSuccessSchema = z.object({
  ok: z.literal(true),
  csrf_token: z.string(),
  user_type: z.enum(['staff', 'customer']),
});

export const healthLiveSchema = z.object({
  status: z.literal('ok'),
});

export const healthReadySchema = z.object({
  status: z.enum(['ready', 'degraded']),
  checks: z.record(z.string()),
});

// Auth schemas
export const loginRequestSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
  app_surface: z.enum(['staff', 'portal']).optional(),
});

export const googleLoginSchema = z.object({
  id_token: z.string().min(10),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email(),
});

export const resetPasswordSchema = z.object({
  uid: z.coerce.number().int().positive(),
  token: z.string().min(16),
  password: passwordPolicySchema,
});

/** Opaque invite/reset link redemption (token lookup without user id in the URL). */
export const tokenPasswordConsumeSchema = z.object({
  token: z.string().min(16),
  password: passwordPolicySchema,
});

export const changePasswordSchema = z.object({
  current_password: z.string().min(1),
  new_password: passwordPolicySchema,
});

// User & Profile schemas
export const createUserSchema = z.object({
  first_name: z.string().trim().min(1).max(100),
  last_name: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(255),
  user_type: z.enum(USER_TYPES),
  profile_id: z.coerce.number().int().positive(),
  customer_id: z.coerce.number().int().positive().nullable().optional(),
  warehouse_scope: z.enum(WAREHOUSE_SCOPES).default('all'),
  warehouse_ids: z.array(z.coerce.number().int().positive()).default([]),
  is_active: z.boolean().default(true),
});

export const updateUserSchema = createUserSchema.partial().extend({
  email: z.string().trim().email().max(255).optional(),
});

export const createProfileSchema = z.object({
  name: z.string().trim().min(1).max(100),
  user_type: z.enum(USER_TYPES),
  permissions: z.array(z.string().min(1)),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  permissions: z.array(z.string().min(1)).optional(),
});

export const cloneProfileSchema = z.object({
  name: z.string().trim().min(1).max(100),
});

export const createApiKeySchema = z.object({
  name: z.string().trim().min(1).max(120),
  permissions: z.array(z.string().min(1)).min(1),
  expires_at: z.string().datetime().nullable().optional(),
});

// Dynamic Warehouse schemas
export const createWarehouseSchema = z.object({
  name: z.string().trim().min(1).max(120),
  code: z.string().trim().max(32).nullable().optional(),
  address: z.string().trim().max(500).nullable().optional(),
  timezone: z.string().trim().max(64).default('America/Los_Angeles'),
  extensiv_warehouse_id: z.string().trim().max(64).nullable().optional(),
  external_mappings: z.record(z.string()).optional().default({}),
  status: z.enum(RECORD_STATUSES).default('active'),
});

export const updateWarehouseSchema = createWarehouseSchema.partial();

// Customer schemas
export const createCustomerSchema = z.object({
  name: z.string().trim().min(1).max(200),
  operations_email: z.string().trim().email().max(255),
  billing_email: z.string().trim().email().max(255).nullable().optional().or(z.literal('')),
  manager_email: z.string().trim().email().max(255).nullable().optional().or(z.literal('')),
  three_pl_id: z
    .string()
    .trim()
    .length(4, '3PL ID must be exactly 4 characters')
    .nullable()
    .optional()
    .or(z.literal('')),
  bill_customer_id: z.string().trim().max(120).nullable().optional().or(z.literal('')),
  external_mappings: z.record(z.string()).optional().default({}),
  status: z.enum(RECORD_STATUSES).default('active'),
  enable_portal_access: z.boolean().optional().default(false),
});

export const updateCustomerSchema = createCustomerSchema.omit({ enable_portal_access: true }).partial();

export const createPortalUserSchema = z.object({
  first_name: z.string().trim().min(1).max(100),
  last_name: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(255),
});

export const updatePortalUserSchema = z.object({
  first_name: z.string().trim().min(1).max(100).optional(),
  last_name: z.string().trim().min(1).max(100).optional(),
  is_active: z.boolean().optional(),
});

// Inbound Appointment schemas
export const createInboundSchema = z
  .object({
    customer_id: z.coerce.number().int().positive(),
    warehouse_id: z.coerce.number().int().positive().nullable().optional(),
    date: dateOnlySchema,
    start_time: timeOnlySchema,
    end_time: timeOnlySchema,
    door: z.string().trim().max(50).nullable().optional(),
    container: z.string().trim().min(1).max(100),
    carrier: z.string().trim().min(1).max(150),
    load_number: z.string().trim().max(100).nullable().optional(),
    loading: z.enum(LOADING_TYPES).default('live_unload'),
    load_type: z.enum(LOAD_TYPES).default('floor_loaded'),
    po: z.string().trim().max(150).nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    container_size: z.enum(CONTAINER_SIZES).nullable().optional(),
  })
  .refine((d) => d.end_time > d.start_time, {
    path: ['end_time'],
    message: 'End time must be after start time.',
  });

export const updateInboundSchema = z
  .object({
    version: z.coerce.number().int().min(1),
    customer_id: z.coerce.number().int().positive().optional(),
    warehouse_id: z.coerce.number().int().positive().nullable().optional(),
    date: dateOnlySchema.optional(),
    start_time: timeOnlySchema.optional(),
    end_time: timeOnlySchema.optional(),
    door: z.string().trim().max(50).nullable().optional(),
    container: z.string().trim().min(1).max(100).optional(),
    carrier: z.string().trim().min(1).max(150).optional(),
    load_number: z.string().trim().max(100).nullable().optional(),
    loading: z.enum(LOADING_TYPES).optional(),
    load_type: z.enum(LOAD_TYPES).optional(),
    po: z.string().trim().max(150).nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    container_size: z.enum(CONTAINER_SIZES).nullable().optional(),
    // Permitted only for audited post-close/post-cancel corrections
    pallets: z.coerce.number().int().min(0).optional(),
    charges: moneySchema.optional(),
  })
  .refine((d) => !(d.start_time && d.end_time) || d.end_time > d.start_time, {
    path: ['end_time'],
    message: 'End time must be after start time.',
  });

export const closeInboundSchema = z.object({
  version: z.coerce.number().int().min(1).optional(),
  pallets: z.coerce.number().int().min(0),
  notes: z.string().trim().max(1000).nullable().optional(),
});

export const cancelInboundSchema = z.object({
  version: z.coerce.number().int().min(1).optional(),
  charges: moneySchema,
  notes: z.string().trim().max(1000).nullable().optional(),
});

// Outbound Shipment schemas
export const createOutboundSchema = z.object({
  customer_id: z.coerce.number().int().positive(),
  warehouse_id: z.coerce.number().int().positive().nullable().optional(),
  fba_id: z.string().trim().min(1).max(120),
  arn: z.string().trim().max(120).nullable().optional(),
  pick_done_date: dateOnlySchema,
  pick_up_date: dateOnlySchema,
  carrier: z.string().trim().max(150).nullable().optional(),
  pallets: z.coerce.number().int().min(0),
  status: z.enum(OUTBOUND_STATUSES).default('Pending'),
  notes: z.string().trim().max(1000).nullable().optional(),
});

export const updateOutboundSchema = createOutboundSchema.partial().extend({
  version: z.coerce.number().int().min(1),
});

// FBA Removal schemas
export const fbaSkuInputSchema = z.object({
  id: z.coerce.number().int().positive().optional(),
  sku: z.string().trim().min(1).max(150),
  quantity: z.coerce.number().int().min(1),
  box_size: z.string().trim().min(1).max(50),
  box_weight_lb: z.coerce.number().min(0),
  qty_per_box: z.coerce.number().int().min(1),
  boxes: z.coerce.number().int().min(1),
});

export const createFbaRemovalSchema = z.object({
  customer_id: z.coerce.number().int().positive(),
  warehouse_id: z.coerce.number().int().positive(),
  reference: z.string().trim().min(1).max(150),
  skus: z
    .array(fbaSkuInputSchema)
    .min(1)
    .refine(
      (skus) => new Set(skus.map((s) => s.sku.toLowerCase())).size === skus.length,
      'Duplicate SKU codes are not allowed within the same removal.',
    ),
});

export const updateFbaRemovalSchema = z.object({
  version: z.coerce.number().int().min(1),
  customer_id: z.coerce.number().int().positive().optional(),
  warehouse_id: z.coerce.number().int().positive().optional(),
  reference: z.string().trim().min(1).max(150).optional(),
  status: z.enum(FBA_STATUSES).optional(),
  skus: z
    .array(fbaSkuInputSchema)
    .min(1)
    .refine(
      (skus) => new Set(skus.map((s) => s.sku.toLowerCase())).size === skus.length,
      'Duplicate SKU codes are not allowed within the same removal.',
    )
    .optional(),
});

export const createFbaReceiptSchema = z.object({
  sku_id: z.coerce.number().int().positive(),
  received_date: dateOnlySchema,
  tracking: z.string().trim().min(1).max(150),
  amazon_barcode: z.string().trim().min(1).max(150),
  stated_qty: z.coerce.number().int().min(0),
  received_qty: z.coerce.number().int().min(0),
  damaged_qty: z.coerce.number().int().min(0),
  missing_qty: z.coerce.number().int().min(0),
});

export const updateFbaReceiptSchema = createFbaReceiptSchema.partial();

// Billing: Projects, Trucking, Invoices
export const projectItemInputSchema = z.object({
  id: z.coerce.number().int().positive().optional(),
  bill_item_id: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(500).default('---'),
  quantity: z.coerce.number().int().min(1),
  unit_price: moneySchema,
});

export const createProjectSchema = z.object({
  bill_customer_id: z.string().trim().min(1).max(120),
  bill_customer_name: z.string().trim().min(1).max(200),
  warehouse_id: z.coerce.number().int().positive(),
  due_date: dateOnlySchema.nullable().optional(),
  notes: z.string().trim().max(70).nullable().optional(),
  lead_user_id: z.coerce.number().int().positive().optional(),
  items: z.array(projectItemInputSchema).min(1),
});

export const updateProjectSchema = createProjectSchema.partial().extend({
  version: z.coerce.number().int().min(1),
  unmark_billed: z.boolean().optional(),
});

export const markBilledSchema = z.object({
  version: z.coerce.number().int().min(1).optional(),
  invoice_detail: z.string().trim().min(1).max(120),
});

export const createTruckingSchema = z.object({
  bill_customer_id: z.string().trim().min(1).max(120),
  bill_customer_name: z.string().trim().min(1).max(200),
  warehouse_id: z.coerce.number().int().positive(),
  pro_number: z.string().trim().max(120).nullable().optional(),
  description: z.string().trim().max(500).nullable().optional(),
  extensiv_transaction_id: z.string().trim().min(1).max(120),
  carrier_order_number: z.string().trim().min(1).max(120),
  ticket_reference: z.string().trim().min(1).max(120),
  cost: moneySchema,
  price_quoted: moneySchema,
  price_billed: moneySchema,
  delivery_status: z.enum(TRUCKING_DELIVERY_STATUSES).default(''),
});

export const updateTruckingSchema = createTruckingSchema.partial().extend({
  version: z.coerce.number().int().min(1),
  unmark_billed: z.boolean().optional(),
});

export const createInvoiceSchema = z
  .object({
    bill_customer_id: z.string().trim().min(1).max(120),
    bill_customer_name: z.string().trim().min(1).max(200),
    warehouse_id: z.coerce.number().int().positive(),
    date_from: dateOnlySchema,
    date_to: dateOnlySchema,
    description: z.string().trim().max(500).nullable().optional(),
    project_ids: z.array(z.coerce.number().int().positive()).default([]),
    trucking_ids: z.array(z.coerce.number().int().positive()).default([]),
    billable_charge_ids: z.array(z.coerce.number().int().positive()).default([]),
  })
  .refine(
    (d) => d.project_ids.length + d.trucking_ids.length + d.billable_charge_ids.length >= 1,
    { message: 'At least one project, trucking row, or billable charge must be selected.' },
  );

export const updateInvoiceSchema = z
  .object({
    version: z.coerce.number().int().min(1),
    date_from: dateOnlySchema.optional(),
    date_to: dateOnlySchema.optional(),
    description: z.string().trim().max(500).nullable().optional(),
    project_ids: z.array(z.coerce.number().int().positive()).default([]),
    trucking_ids: z.array(z.coerce.number().int().positive()).default([]),
    billable_charge_ids: z.array(z.coerce.number().int().positive()).default([]),
  })
  .refine(
    (d) => d.project_ids.length + d.trucking_ids.length + d.billable_charge_ids.length >= 1,
    { message: 'At least one project, trucking row, or billable charge must be selected.' },
  );

export const pushInvoiceToBillSchema = z.object({
  bill_draft_invoice_id: z.string().trim().min(1).max(120),
  idempotency_key: z.string().trim().min(8).max(128),
});

export const createBillItemSchema = z.object({
  name: z.string().trim().min(1).max(50),
  type: z.enum(BILL_ITEM_TYPES).default('SERVICE'),
  price: moneySchema.optional(),
});

export const createBillDraftInvoiceSchema = z.object({
  customer_id: z.string().trim().min(1).max(120),
  invoice_number: z.string().trim().min(1).max(60),
  invoice_date: dateOnlySchema,
  due_date: dateOnlySchema,
});

// Extensiv Export schema
export const extensivExportFilterSchema = z.object({
  warehouses: z.array(z.string().trim().min(1)).optional(),
  transaction_type: z.string().trim().optional(),
  statuses: z.array(z.string().trim().min(1)).optional(),
  category: z.string().trim().optional(),
  charge_ids: z.array(z.string().trim().min(1)).optional(),
  created_from: dateOnlySchema.optional(),
  created_to: dateOnlySchema.optional(),
  confirmed_from: dateOnlySchema.optional(),
  confirmed_to: dateOnlySchema.optional(),
  invoice_number: z.string().trim().optional(),
  event_id: z.string().trim().optional(),
  transaction_id: z.string().trim().optional(),
  customer_name: z.string().trim().optional(),
  customer_id: z.string().trim().optional(),
}).refine((d) => !d.created_to || !!d.created_from, {
  path: ['created_from'],
  message: 'created_from is required when created_to is provided.',
}).refine((d) => !d.confirmed_to || !!d.confirmed_from, {
  path: ['confirmed_from'],
  message: 'confirmed_from is required when confirmed_to is provided.',
});

// Prospect Evaluation schema
export const createProspectSchema = z
  .object({
    business_type: z.enum(PROSPECT_BUSINESS_TYPES),
    contract_period: z.string().trim().min(1).max(100),
    required_start_date: dateOnlySchema,
    seasonality: z.string().trim().max(500).optional().default(''),
    annual_inventory_counts: z.string().trim().max(200).optional().default(''),
    hazardous_or_compliance: z.string().trim().max(500).optional().default(''),
    other_product_notes: z.string().trim().max(1000).optional().default(''),
    pallets_per_month: z.coerce.number().min(0),
    stackable_or_rack: z.enum(['stackable', 'rack_required', 'both']),
    total_skus: z.coerce.number().int().min(1),
    monthly_inbound_amount: z.coerce.number().min(0),
    monthly_inbound_units: z.string().trim().min(1).max(100),
    special_receiving_requirements: z.string().trim().max(1000).optional().default(''),
    outbound_orders_per_month: z.coerce.number().int().min(0),
    skus_per_order: z.coerce.number().min(0),
    wholesale_carton_size: z.string().trim().max(200).optional().default(''),
    retail_each_size: z.string().trim().max(200).optional().default(''),
    monthly_returns: z.coerce.number().int().min(0).default(0),
  })
  .superRefine((d, ctx) => {
    if (d.business_type === 'B2B' && !d.wholesale_carton_size.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['wholesale_carton_size'],
        message: 'Wholesale carton size is required for B2B prospects.',
      });
    }
    if ((d.business_type === 'B2C' || d.business_type === 'FBA') && !d.retail_each_size.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['retail_each_size'],
        message: 'Retail each size is required for B2C and FBA prospects.',
      });
    }
  });

// High-throughput WMS Event Stream & Billing Classification schemas
export const wmsEventEnvelopeSchema = z.object({
  external_event_id: z.string().trim().min(1).max(180),
  event_type: z.string().trim().min(1).max(120),
  occurred_at: z.string().datetime(),
  warehouse_external_id: z.string().trim().max(120).nullable().optional(),
  customer_external_id: z.string().trim().max(120).nullable().optional(),
  schema_version: z.string().trim().max(32).default('1.0'),
  quantity: z.coerce.number().min(0).optional(),
  payload: z.record(z.unknown()),
});

export const wmsEventBatchIngestSchema = z.union([
  wmsEventEnvelopeSchema.transform((single) => ({ events: [single] })),
  z.object({
    events: z.array(wmsEventEnvelopeSchema).min(1).max(500),
  }),
]);

export const createWmsConnectionSchema = z.object({
  name: z.string().trim().min(1).max(120),
  provider_type: z.string().trim().min(1).max(64),
  webhook_secret: z.string().trim().min(16).max(256).optional(),
  status: z.enum(RECORD_STATUSES).default('active'),
  config: z.record(z.unknown()).default({}),
});

export const updateWmsConnectionSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    status: z.enum(RECORD_STATUSES).optional(),
    config: z.record(z.unknown()).optional(),
    webhook_secret: z.string().trim().min(16).max(256).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required.' });

export const createBillingCategorySchema = z.object({
  name: z.string().trim().min(1).max(100),
  code: z.string().trim().min(1).max(40),
  description: z.string().trim().max(500).nullable().optional(),
  is_active: z.boolean().default(true),
});

export const createBillingCodeSchema = z.object({
  category_id: z.coerce.number().int().positive(),
  code: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(150),
  bill_item_id: z.string().trim().max(120).nullable().optional(),
  unit_of_measure: z.string().trim().min(1).max(40).default('each'),
  default_rate: moneySchema.default(0),
  is_active: z.boolean().default(true),
});

export const createBillingRuleSchema = z.object({
  name: z.string().trim().min(1).max(150),
  priority: z.coerce.number().int().min(1).max(10000).default(100),
  wms_connection_id: z.coerce.number().int().positive().nullable().optional(),
  event_type: z.string().trim().min(1).max(120),
  warehouse_id: z.coerce.number().int().positive().nullable().optional(),
  customer_id: z.coerce.number().int().positive().nullable().optional(),
  match_conditions: z.record(z.unknown()).default({}),
  billing_category_id: z.coerce.number().int().positive(),
  billing_code_id: z.coerce.number().int().positive(),
  quantity_field: z.string().trim().max(120).default('quantity'),
  rate_override: moneySchema.nullable().optional(),
  is_active: z.boolean().default(true),
});

export type WmsEventEnvelope = z.infer<typeof wmsEventEnvelopeSchema>;
export type CreateInboundInput = z.infer<typeof createInboundSchema>;
export type UpdateInboundInput = z.infer<typeof updateInboundSchema>;
export type CreateOutboundInput = z.infer<typeof createOutboundSchema>;
export type CreateFbaRemovalInput = z.infer<typeof createFbaRemovalSchema>;
export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type CreateTruckingInput = z.infer<typeof createTruckingSchema>;
export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;
export type CreateProspectInput = z.infer<typeof createProspectSchema>;
export type InboundStatusEnum = (typeof INBOUND_STATUSES)[number];
