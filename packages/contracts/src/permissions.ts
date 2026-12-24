import type { UserType } from './constants.js';

export interface PermissionDefinition {
  code: string;
  group: string;
  description: string;
  userType: UserType | 'both';
}

export const PERMISSION_CATALOG = [
  // Administration
  { code: 'users.view', group: 'Administration', description: 'View users', userType: 'staff' },
  {
    code: 'users.lookup',
    group: 'Administration',
    description: 'Read active staff user id and name for pickers',
    userType: 'staff',
  },
  {
    code: 'users.manage',
    group: 'Administration',
    description: 'Create, edit, deactivate, invite, send reset, revoke sessions',
    userType: 'staff',
  },
  {
    code: 'access.profiles.view',
    group: 'Administration',
    description: 'View profiles and permission catalog',
    userType: 'staff',
  },
  {
    code: 'access.profiles.manage',
    group: 'Administration',
    description: 'Create, clone, and edit profiles',
    userType: 'staff',
  },
  {
    code: 'api_keys.manage',
    group: 'Administration',
    description: 'Create, view metadata for, and revoke scoped machine API keys',
    userType: 'staff',
  },
  {
    code: 'audit.view',
    group: 'Administration',
    description: 'View audit log and background job run history',
    userType: 'staff',
  },
  {
    code: 'jobs.backup.trigger',
    group: 'Administration',
    description: 'Manually queue nightly Dropbox backup jobs',
    userType: 'staff',
  },
  {
    code: 'account.self',
    group: 'Administration',
    description: 'View own account and change own password',
    userType: 'both',
  },

  // Customers
  {
    code: 'customers.view',
    group: 'Customers',
    description: 'View customer master records',
    userType: 'staff',
  },
  {
    code: 'customers.manage',
    group: 'Customers',
    description: 'Create, edit, activate, deactivate, delete when allowed',
    userType: 'staff',
  },
  {
    code: 'customers.portal.manage',
    group: 'Customers',
    description: 'Enable portal access and manage customer portal users',
    userType: 'staff',
  },
  {
    code: 'customers.lookup',
    group: 'Customers',
    description: 'Read customer id, name, and status for pickers',
    userType: 'staff',
  },

  // Warehouses (dynamic master data)
  {
    code: 'warehouses.view',
    group: 'Warehouses',
    description: 'View warehouse master records',
    userType: 'staff',
  },
  {
    code: 'warehouses.manage',
    group: 'Warehouses',
    description: 'Create, rename, edit, activate, deactivate, delete when allowed',
    userType: 'staff',
  },
  {
    code: 'warehouses.lookup',
    group: 'Warehouses',
    description: 'Read warehouse id, name, and status for pickers and filters',
    userType: 'staff',
  },

  // Inbounds
  { code: 'inbounds.view', group: 'Inbounds', description: 'List and view', userType: 'staff' },
  { code: 'inbounds.create', group: 'Inbounds', description: 'Create', userType: 'staff' },
  { code: 'inbounds.edit', group: 'Inbounds', description: 'Edit', userType: 'staff' },
  {
    code: 'inbounds.close',
    group: 'Inbounds',
    description: 'Close an open inbound',
    userType: 'staff',
  },
  {
    code: 'inbounds.cancel',
    group: 'Inbounds',
    description: 'Cancel an open inbound',
    userType: 'staff',
  },
  { code: 'inbounds.delete', group: 'Inbounds', description: 'Delete', userType: 'staff' },
  { code: 'inbounds.export', group: 'Inbounds', description: 'Export CSV', userType: 'staff' },

  // Outbounds
  { code: 'outbounds.view', group: 'Outbounds', description: 'List and view', userType: 'staff' },
  { code: 'outbounds.create', group: 'Outbounds', description: 'Create', userType: 'staff' },
  { code: 'outbounds.edit', group: 'Outbounds', description: 'Edit', userType: 'staff' },
  {
    code: 'outbounds.ship',
    group: 'Outbounds',
    description: 'Mark a pending outbound shipped',
    userType: 'staff',
  },
  { code: 'outbounds.delete', group: 'Outbounds', description: 'Delete', userType: 'staff' },
  {
    code: 'outbounds.files.manage',
    group: 'Outbounds',
    description: 'Upload, replace, or remove proof of delivery',
    userType: 'staff',
  },
  {
    code: 'outbounds.files.download',
    group: 'Outbounds',
    description: 'Download proof of delivery',
    userType: 'staff',
  },
  { code: 'outbounds.export', group: 'Outbounds', description: 'Export CSV', userType: 'staff' },

  // FBA Removals
  {
    code: 'fba.view',
    group: 'FBA Removals',
    description: 'List and view removals, SKUs, and receipts',
    userType: 'staff',
  },
  {
    code: 'fba.create',
    group: 'FBA Removals',
    description: 'Create a removal',
    userType: 'staff',
  },
  {
    code: 'fba.edit',
    group: 'FBA Removals',
    description: 'Edit an open removal',
    userType: 'staff',
  },
  {
    code: 'fba.complete',
    group: 'FBA Removals',
    description: 'Mark an open removal complete',
    userType: 'staff',
  },
  {
    code: 'fba.cancel',
    group: 'FBA Removals',
    description: 'Cancel an open removal',
    userType: 'staff',
  },
  {
    code: 'fba.delete',
    group: 'FBA Removals',
    description: 'Delete an open removal',
    userType: 'staff',
  },
  {
    code: 'fba.receipts.manage',
    group: 'FBA Removals',
    description: 'Add, edit, or delete receipts on an open removal',
    userType: 'staff',
  },
  {
    code: 'fba.report',
    group: 'FBA Removals',
    description: 'Run the SKU report',
    userType: 'staff',
  },

  // Billing
  { code: 'projects.view', group: 'Billing', description: 'List and view projects', userType: 'staff' },
  {
    code: 'projects.manage',
    group: 'Billing',
    description: 'Create, edit, delete unlocked projects; mark as billed',
    userType: 'staff',
  },
  {
    code: 'projects.lead.assign',
    group: 'Billing',
    description: 'Reassign a project lead to another active staff user',
    userType: 'staff',
  },
  { code: 'trucking.view', group: 'Billing', description: 'List and view trucking', userType: 'staff' },
  {
    code: 'trucking.manage',
    group: 'Billing',
    description: 'Create, edit, delete unlocked trucking; mark as billed',
    userType: 'staff',
  },
  {
    code: 'trucking.costs.view',
    group: 'Billing',
    description: 'See internal cost and quoted price',
    userType: 'staff',
  },
  { code: 'invoices.view', group: 'Billing', description: 'List and view invoices', userType: 'staff' },
  {
    code: 'invoices.manage',
    group: 'Billing',
    description: 'Create, edit, delete unlocked invoices',
    userType: 'staff',
  },
  {
    code: 'invoices.push',
    group: 'Billing',
    description: 'Push an invoice to Bill.com',
    userType: 'staff',
  },
  {
    code: 'billing.lock.override',
    group: 'Billing',
    description: 'Change or delete a billed record locally; unmark manually billed rows',
    userType: 'staff',
  },
  {
    code: 'bill.catalog.read',
    group: 'Billing',
    description: 'Read Bill.com customers, items, and drafts',
    userType: 'staff',
  },
  {
    code: 'bill.catalog.manage',
    group: 'Billing',
    description: 'Create a Bill.com catalog item',
    userType: 'staff',
  },
  {
    code: 'extensiv.export',
    group: 'Billing',
    description: 'Run the Extensiv charges export',
    userType: 'staff',
  },

  // WMS Event Stream & Billing Classification
  {
    code: 'integrations.wms.manage',
    group: 'WMS & Billing Rules',
    description: 'Configure WMS connections, webhook signing secrets, and ingestion keys',
    userType: 'staff',
  },
  {
    code: 'integrations.wms.ingest',
    group: 'WMS & Billing Rules',
    description: 'Ingest WMS event batches via scoped machine API key',
    userType: 'staff',
  },
  {
    code: 'billing.codes.view',
    group: 'WMS & Billing Rules',
    description: 'View billing categories, billing codes, and classification rules',
    userType: 'staff',
  },
  {
    code: 'billing.codes.manage',
    group: 'WMS & Billing Rules',
    description: 'Create, edit, and prioritize billing categories, codes, and rules',
    userType: 'staff',
  },
  {
    code: 'billing.events.view',
    group: 'WMS & Billing Rules',
    description: 'Inspect ingested WMS event streams, classified charges, and DLQ items',
    userType: 'staff',
  },
  {
    code: 'billing.events.reprocess',
    group: 'WMS & Billing Rules',
    description: 'Re-run billing classification or replay dead-letter WMS events',
    userType: 'staff',
  },

  // Other staff functions
  { code: 'reports.view', group: 'Other', description: 'Open Reports', userType: 'staff' },
  {
    code: 'prospects.view',
    group: 'Other',
    description: 'List and view prospect submissions',
    userType: 'staff',
  },
  {
    code: 'prospects.submit',
    group: 'Other',
    description: 'Submit a prospect evaluation',
    userType: 'staff',
  },

  // Customer portal
  {
    code: 'portal.inbounds.view',
    group: 'Customer Portal',
    description: 'View own inbounds',
    userType: 'customer',
  },
  {
    code: 'portal.outbounds.view',
    group: 'Customer Portal',
    description: 'View own outbounds',
    userType: 'customer',
  },
  {
    code: 'portal.outbounds.download',
    group: 'Customer Portal',
    description: 'Download own proof of delivery',
    userType: 'customer',
  },
  {
    code: 'portal.fba.view',
    group: 'Customer Portal',
    description: 'View own FBA removals',
    userType: 'customer',
  },
] as const satisfies readonly PermissionDefinition[];

export type PermissionCode = (typeof PERMISSION_CATALOG)[number]['code'];

export const ALL_PERMISSION_CODES = PERMISSION_CATALOG.map((p) => p.code) as PermissionCode[];
export const STAFF_PERMISSION_CODES = PERMISSION_CATALOG.filter(
  (p) => p.userType === 'staff' || p.userType === 'both',
).map((p) => p.code) as PermissionCode[];
export const CUSTOMER_PERMISSION_CODES = PERMISSION_CATALOG.filter(
  (p) => p.userType === 'customer' || p.userType === 'both',
).map((p) => p.code) as PermissionCode[];

export const PERMISSION_DEPENDENCIES: Partial<Record<PermissionCode, PermissionCode[]>> = {
  'trucking.manage': ['trucking.costs.view', 'bill.catalog.read', 'warehouses.lookup'],
  'projects.manage': ['bill.catalog.read', 'warehouses.lookup'],
  'projects.lead.assign': ['users.lookup'],
  'invoices.manage': ['bill.catalog.read', 'warehouses.lookup'],
  'invoices.push': ['bill.catalog.read'],
};

export interface ProfilePermissionValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateProfilePermissions(
  userType: UserType,
  permissions: readonly string[],
): ProfilePermissionValidationResult {
  const errors: string[] = [];
  const allowedSet = new Set<string>(
    userType === 'staff' ? STAFF_PERMISSION_CODES : CUSTOMER_PERMISSION_CODES,
  );
  const permSet = new Set<string>(permissions);

  for (const perm of permSet) {
    if (!allowedSet.has(perm)) {
      errors.push(`Permission "${perm}" is not allowed on a ${userType} profile.`);
    }
  }

  for (const [perm, deps] of Object.entries(PERMISSION_DEPENDENCIES)) {
    if (permSet.has(perm) && deps) {
      for (const dep of deps) {
        if (!permSet.has(dep)) {
          errors.push(`Permission "${perm}" requires "${dep}".`);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

/** Machine API keys may only receive staff-catalog permissions the creator already holds. */
export function validateApiKeyPermissions(
  creatorPermissions: readonly string[],
  requested: readonly string[],
): ProfilePermissionValidationResult {
  const errors: string[] = [];
  const catalog = new Set<string>(STAFF_PERMISSION_CODES);
  const creator = new Set<string>(creatorPermissions);

  for (const perm of requested) {
    if (perm === 'account.self') {
      errors.push('API keys cannot include account.self.');
      continue;
    }
    if (!catalog.has(perm)) {
      errors.push(`Permission "${perm}" is not allowed on an API key.`);
    } else if (!creator.has(perm)) {
      errors.push(`Cannot grant "${perm}" — not held by the creating user.`);
    }
  }

  const permSet = new Set(requested);
  for (const [perm, deps] of Object.entries(PERMISSION_DEPENDENCIES)) {
    if (permSet.has(perm) && deps) {
      for (const dep of deps) {
        if (!permSet.has(dep)) {
          errors.push(`Permission "${perm}" requires "${dep}".`);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

export interface SeedProfileSpec {
  name: string;
  userType: UserType;
  isSystem: boolean;
  permissions: PermissionCode[];
}

export const SEED_PROFILES: SeedProfileSpec[] = [
  {
    name: 'Operations Admin',
    userType: 'staff',
    isSystem: true,
    permissions: [...STAFF_PERMISSION_CODES],
  },
  {
    name: 'Warehouse Operator',
    userType: 'staff',
    isSystem: true,
    permissions: [
      'account.self',
      'customers.lookup',
      'warehouses.lookup',
      'inbounds.view',
      'inbounds.create',
      'inbounds.edit',
      'inbounds.close',
      'inbounds.cancel',
      'inbounds.export',
      'outbounds.view',
      'outbounds.create',
      'outbounds.edit',
      'outbounds.ship',
      'outbounds.files.manage',
      'outbounds.files.download',
      'outbounds.export',
      'fba.view',
      'fba.create',
      'fba.edit',
      'fba.complete',
      'fba.cancel',
      'fba.receipts.manage',
      'prospects.submit',
    ],
  },
  {
    name: 'Billing Specialist',
    userType: 'staff',
    isSystem: true,
    permissions: [
      'account.self',
      'customers.lookup',
      'warehouses.view',
      'warehouses.lookup',
      'users.lookup',
      'inbounds.view',
      'outbounds.view',
      'outbounds.files.download',
      'fba.view',
      'projects.view',
      'projects.manage',
      'trucking.view',
      'trucking.manage',
      'trucking.costs.view',
      'invoices.view',
      'invoices.manage',
      'invoices.push',
      'bill.catalog.read',
      'bill.catalog.manage',
      'extensiv.export',
      'billing.codes.view',
      'billing.events.view',
    ],
  },
  {
    name: 'Read-only Staff',
    userType: 'staff',
    isSystem: true,
    permissions: [
      'account.self',
      'customers.view',
      'customers.lookup',
      'warehouses.view',
      'warehouses.lookup',
      'inbounds.view',
      'outbounds.view',
      'outbounds.files.download',
      'fba.view',
      'projects.view',
      'trucking.view',
      'invoices.view',
    ],
  },
  {
    name: 'Customer Viewer',
    userType: 'customer',
    isSystem: true,
    permissions: [
      'account.self',
      'portal.inbounds.view',
      'portal.outbounds.view',
      'portal.outbounds.download',
      'portal.fba.view',
    ],
  },
];
