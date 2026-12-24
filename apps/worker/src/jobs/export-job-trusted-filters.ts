import { eq, inArray } from 'drizzle-orm';
import type { Database } from '@whrep/db';
import { apiKeys, jobRuns, userWarehouses, users, warehouses } from '@whrep/db';

export type ExportJobRunDetails = {
  requested_by?: number | null;
  requested_by_api_key?: number | null;
  filters?: Record<string, unknown>;
};

function jobDetails(details: unknown): ExportJobRunDetails {
  return details && typeof details === 'object' ? (details as ExportJobRunDetails) : {};
}

async function resolveStaffUserIdForExport(
  db: Database,
  details: ExportJobRunDetails,
): Promise<number | null> {
  if (details.requested_by != null) {
    return details.requested_by;
  }
  if (details.requested_by_api_key != null) {
    const [keyRow] = await db
      .select({ createdBy: apiKeys.createdBy })
      .from(apiKeys)
      .where(eq(apiKeys.id, details.requested_by_api_key))
      .limit(1);
    return keyRow?.createdBy ?? null;
  }
  return null;
}

async function loadAllowedWarehouseIds(db: Database, userId: number): Promise<number[] | null> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user || user.userType !== 'staff' || !user.isActive) {
    return [];
  }
  if (user.warehouseScope !== 'restricted') {
    return null;
  }
  const links = await db
    .select({ warehouseId: userWarehouses.warehouseId })
    .from(userWarehouses)
    .where(eq(userWarehouses.userId, user.id));
  return links.map((l) => l.warehouseId);
}

function applyInboundOutboundScope(
  filters: Record<string, unknown>,
  allowed: number[] | null,
): Record<string, unknown> {
  const scoped: Record<string, unknown> = { ...filters };
  delete scoped.allowed_warehouse_ids;
  delete scoped.export_unrestricted;
  delete scoped.allowed_extensiv_warehouse_codes;

  if (allowed === null) {
    scoped.export_unrestricted = true;
    return scoped;
  }
  if (allowed.length === 0) {
    throw new Error('Export queued by a user with no warehouse assignments.');
  }

  const rawWh = scoped.warehouse_id;
  if (rawWh !== undefined && rawWh !== null && rawWh !== '') {
    const whId = Number(rawWh);
    if (!Number.isFinite(whId) || !allowed.includes(whId)) {
      throw new Error('Export warehouse is outside the requester scope.');
    }
  } else {
    scoped.allowed_warehouse_ids = allowed;
  }
  return scoped;
}

async function applyExtensivScope(
  db: Database,
  filters: Record<string, unknown>,
  allowed: number[] | null,
): Promise<Record<string, unknown>> {
  const scoped: Record<string, unknown> = { ...filters };
  delete scoped.allowed_warehouse_ids;
  delete scoped.export_unrestricted;
  delete scoped.allowed_extensiv_warehouse_codes;

  if (allowed === null) {
    scoped.export_unrestricted = true;
    return scoped;
  }
  if (allowed.length === 0) {
    throw new Error('Export queued by a user with no warehouse assignments.');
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
    throw new Error('Assigned warehouses have no Extensiv identifiers configured.');
  }

  const requested = scoped.warehouses;
  if (Array.isArray(requested) && requested.length > 0) {
    const intersected = requested
      .map((v) => String(v).trim())
      .filter((code) => code && allowedCodes.has(code));
    if (intersected.length === 0) {
      throw new Error('Requested Extensiv warehouses are outside the requester scope.');
    }
    scoped.warehouses = intersected;
  } else {
    scoped.warehouses = [...allowedCodes];
  }
  scoped.allowed_extensiv_warehouse_codes = [...allowedCodes];
  return scoped;
}

/**
 * Rebuilds export filters from the job run record and Postgres identity — never trusts queue payloads.
 */
export async function loadTrustedExportFilters(
  db: Database,
  jobRunId: number,
  kind: 'inbounds' | 'outbounds' | 'extensiv',
): Promise<Record<string, unknown>> {
  const [run] = await db.select().from(jobRuns).where(eq(jobRuns.id, jobRunId)).limit(1);
  if (!run) {
    throw new Error(`Export job run ${jobRunId} not found.`);
  }

  const details = jobDetails(run.details);
  const base =
    details.filters && typeof details.filters === 'object'
      ? { ...(details.filters as Record<string, unknown>) }
      : {};

  const userId = await resolveStaffUserIdForExport(db, details);
  if (userId == null) {
    throw new Error('Export job is missing a trusted staff requester identity.');
  }

  const allowed = await loadAllowedWarehouseIds(db, userId);
  if (kind === 'extensiv') {
    return applyExtensivScope(db, base, allowed);
  }
  return applyInboundOutboundScope(base, allowed);
}