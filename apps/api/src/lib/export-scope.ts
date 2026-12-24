import { inArray } from 'drizzle-orm';
import type { Database } from '@whrep/db';
import { warehouses } from '@whrep/db';
import type { AuthContext } from '../middleware/auth.js';
import { getAllowedWarehouseIds } from '../middleware/auth.js';
import { Errors } from './errors.js';

/**
 * Applies server-side warehouse constraints for export jobs (matches sync CSV routes).
 * Stores `allowed_warehouse_ids` on the filter payload when the user is warehouse-restricted.
 */
export function scopeExportFiltersForAuth(
  auth: AuthContext,
  filters: Record<string, unknown>,
): Record<string, unknown> {
  const scoped: Record<string, unknown> = { ...filters };
  delete scoped.allowed_warehouse_ids;
  delete scoped.export_unrestricted;
  delete scoped.allowed_extensiv_warehouse_codes;

  const allowed = getAllowedWarehouseIds(auth);
  if (allowed === null) {
    scoped.export_unrestricted = true;
    return scoped;
  }
  if (allowed.length === 0) {
    throw Errors.forbidden('No warehouse is assigned to your account.');
  }

  const rawWh = scoped.warehouse_id;
  if (rawWh !== undefined && rawWh !== null && rawWh !== '') {
    const whId = Number(rawWh);
    if (!Number.isFinite(whId) || !allowed.includes(whId)) {
      throw Errors.forbidden('Warehouse is outside your assigned scope.');
    }
  } else {
    scoped.allowed_warehouse_ids = allowed;
  }

  return scoped;
}

/**
 * Restricts Extensiv async export warehouse codes to the caller's assigned warehouses.
 */
export async function scopeExtensivExportFiltersForAuth(
  db: Database,
  auth: AuthContext,
  filters: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const scoped: Record<string, unknown> = { ...filters };
  delete scoped.allowed_warehouse_ids;
  delete scoped.export_unrestricted;
  delete scoped.allowed_extensiv_warehouse_codes;

  const allowed = getAllowedWarehouseIds(auth);
  if (allowed === null) {
    scoped.export_unrestricted = true;
    return scoped;
  }
  if (allowed.length === 0) {
    throw Errors.forbidden('No warehouse is assigned to your account.');
  }

  const whRows = await db
    .select({
      extensivWarehouseId: warehouses.extensivWarehouseId,
      code: warehouses.code,
    })
    .from(warehouses)
    .where(inArray(warehouses.id, allowed));

  const allowedCodes = new Set<string>();
  for (const w of whRows) {
    if (w.extensivWarehouseId) allowedCodes.add(w.extensivWarehouseId);
    if (w.code) allowedCodes.add(w.code);
  }
  if (allowedCodes.size === 0) {
    throw Errors.forbidden('Your assigned warehouses are not mapped for Extensiv export.');
  }

  const requested = scoped.warehouses;
  if (Array.isArray(requested) && requested.length > 0) {
    const intersected = requested
      .map((v) => String(v).trim())
      .filter((code) => code && allowedCodes.has(code));
    if (intersected.length === 0) {
      throw Errors.forbidden('Requested Extensiv warehouses are outside your assigned scope.');
    }
    scoped.warehouses = intersected;
  } else {
    scoped.warehouses = [...allowedCodes];
  }
  scoped.allowed_extensiv_warehouse_codes = [...allowedCodes];
  return scoped;
}

export function safeExportFilename(name: string): string {
  const base = name.replace(/[^\w.-]+/g, '_').slice(0, 120);
  return base || 'export.csv';
}

export function assertSafeExportStorageKey(key: string): void {
  if (!/^exports\/job-\d+\/[\w.-]+$/.test(key)) {
    throw Errors.forbidden('Invalid export object key.');
  }
}

export function exportPermissionForJobName(jobName: string): string | null {
  switch (jobName) {
    case 'async_export_inbounds':
      return 'inbounds.export';
    case 'async_export_outbounds':
      return 'outbounds.export';
    case 'async_export_extensiv':
      return 'extensiv.export';
    default:
      return null;
  }
}

export type ExportJobRunDetails = {
  requested_by?: number | null;
  requested_by_api_key?: number | null;
  storage_key?: string;
  filters?: Record<string, unknown>;
  filename?: string;
  row_count?: number;
};

function exportJobDetails(details: unknown): ExportJobRunDetails {
  return details && typeof details === 'object' ? (details as ExportJobRunDetails) : {};
}

/**
 * Ensures the caller may access export job metadata or downloads (same rules for both).
 */
export function assertExportJobAccess(auth: AuthContext, jobName: string, details: unknown): void {
  const exportPerm = exportPermissionForJobName(jobName);
  if (!exportPerm) return;

  if (!auth.permissions.has(exportPerm)) {
    throw Errors.forbidden();
  }

  const d = exportJobDetails(details);
  if (auth.authType === 'session') {
    if (d.requested_by_api_key != null) {
      throw Errors.forbidden('This export was queued via API key; access from that integration.');
    }
    if (auth.userId !== d.requested_by) {
      throw Errors.forbidden('You can only access export jobs you queued.');
    }
  } else if (auth.authType === 'api_key') {
    if (d.requested_by_api_key == null) {
      throw Errors.forbidden('This export was queued in the staff UI; access from that session.');
    }
    if (auth.apiKeyId !== d.requested_by_api_key) {
      throw Errors.forbidden('You can only access export jobs created with this API key.');
    }
  }
}

/** Hides export payloads from staff with audit.view but without per-job ownership. */
export function sanitizeJobRunDetailsForAuth(
  auth: AuthContext,
  jobName: string,
  details: unknown,
): Record<string, unknown> {
  const base =
    details && typeof details === 'object' ? { ...(details as Record<string, unknown>) } : {};

  if (!exportPermissionForJobName(jobName)) {
    return base;
  }

  try {
    assertExportJobAccess(auth, jobName, details);
    return base;
  } catch {
    delete base.filters;
    delete base.storage_key;
    return base;
  }
}

export function sanitizeJobRunForAuth<T extends { jobName: string; details: unknown }>(
  auth: AuthContext,
  run: T,
): T {
  return {
    ...run,
    details: sanitizeJobRunDetailsForAuth(auth, run.jobName, run.details),
  };
}