import type { FastifyInstance } from 'fastify';
import { OPS_SUMMARY_TILE_HREFS } from '@whrep/contracts';
import { and, count, eq, inArray, isNull, or, sql, sum } from 'drizzle-orm';
import { appointments, fbaRemovals, outbounds, projects, trucking } from '@whrep/db';
import type { AppContext } from '../context.js';
import {
  parseOptionalDateQuery,
  parseOptionalPositiveIntQuery,
  parseOptionalTimeQuery,
} from '../lib/params.js';
import { getTodayDateString } from '../lib/time.js';
import { getAllowedWarehouseIds, requireSignedIn } from '../middleware/auth.js';

function warehouseFilter(
  allowed: number[] | null,
  column:
    | typeof appointments.warehouseId
    | typeof outbounds.warehouseId
    | typeof fbaRemovals.warehouseId
    | typeof projects.warehouseId
    | typeof trucking.warehouseId,
) {
  if (allowed === null) return undefined;
  if (allowed.length === 0) return sql`FALSE`;
  return inArray(column, allowed);
}

export async function registerOperationsRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/operations/summary', { preHandler: requireSignedIn() }, async (request) => {
    if (request.auth?.userType !== 'staff') {
      return { items: [] };
    }
    const perms = request.auth.permissions;
    const allowedWh = getAllowedWarehouseIds(request.auth);
    const today = getTodayDateString(ctx.config.APP_TIMEZONE);
    const whAppt = warehouseFilter(allowedWh, appointments.warehouseId);
    const whOut = warehouseFilter(allowedWh, outbounds.warehouseId);
    const whFba = warehouseFilter(allowedWh, fbaRemovals.warehouseId);
    const whProj = warehouseFilter(allowedWh, projects.warehouseId);
    const whTruck = warehouseFilter(allowedWh, trucking.warehouseId);

    type SummaryItem = { key: string; label: string; value: number; href: string };
    const tilePromises: Promise<SummaryItem>[] = [];

    if (perms.has('inbounds.view')) {
      tilePromises.push(
        ctx.readDb
          .select({ total: count() })
          .from(appointments)
          .where(and(eq(appointments.date, today), eq(appointments.status, 'Open'), whAppt))
          .then(([{ total } = { total: 0 }]) => ({
            key: 'open_inbounds_today',
            label: "Today's open inbounds",
            value: total,
            href: OPS_SUMMARY_TILE_HREFS.open_inbounds_today,
          })),
      );
    }

    if (perms.has('outbounds.view')) {
      tilePromises.push(
        ctx.readDb
          .select({ pallets: sum(outbounds.pallets) })
          .from(outbounds)
          .where(and(eq(outbounds.status, 'Pending'), whOut))
          .then(([{ pallets } = { pallets: 0 }]) => ({
            key: 'pending_outbound_pallets',
            label: 'Pending outbound pallets',
            value: Number(pallets ?? 0),
            href: OPS_SUMMARY_TILE_HREFS.pending_outbound_pallets,
          })),
      );
    }

    if (perms.has('fba.view')) {
      tilePromises.push(
        ctx.readDb
          .select({ total: count() })
          .from(fbaRemovals)
          .where(and(eq(fbaRemovals.status, 'Open'), whFba))
          .then(([{ total } = { total: 0 }]) => ({
            key: 'open_fba_removals',
            label: 'Open FBA removals',
            value: total,
            href: OPS_SUMMARY_TILE_HREFS.open_fba_removals,
          })),
      );
    }

    if (perms.has('projects.view')) {
      const unbilledProj = and(
        eq(projects.billedManually, false),
        or(isNull(projects.invoiceDetail), eq(projects.invoiceDetail, '')),
        whProj,
      );
      tilePromises.push(
        ctx.readDb
          .select({ total: count() })
          .from(projects)
          .where(unbilledProj)
          .then(([{ total } = { total: 0 }]) => ({
            key: 'unbilled_projects',
            label: 'Unbilled projects',
            value: total,
            href: OPS_SUMMARY_TILE_HREFS.unbilled_projects,
          })),
      );
    }

    if (perms.has('trucking.view')) {
      const unbilledTruck = and(
        eq(trucking.billedManually, false),
        or(isNull(trucking.invoiceDetail), eq(trucking.invoiceDetail, '')),
        whTruck,
      );
      tilePromises.push(
        ctx.readDb
          .select({ total: count() })
          .from(trucking)
          .where(unbilledTruck)
          .then(([{ total } = { total: 0 }]) => ({
            key: 'unbilled_trucking',
            label: 'Unbilled trucking',
            value: total,
            href: OPS_SUMMARY_TILE_HREFS.unbilled_trucking,
          })),
      );
    }

    const items = await Promise.all(tilePromises);

    return { items, as_of: today, timezone: ctx.config.APP_TIMEZONE };
  });

  app.get('/inbounds/dock-conflicts', { preHandler: requireSignedIn() }, async (request) => {
    if (request.auth?.userType !== 'staff' || !request.auth.permissions.has('inbounds.view')) {
      return { conflicts: [] };
    }
    const raw = request.query as Record<string, string | undefined>;
    const warehouseId = parseOptionalPositiveIntQuery(raw.warehouse_id, 'warehouse_id');
    const door = raw.door?.trim();
    const date = parseOptionalDateQuery(raw.date, 'date');
    const startTime = parseOptionalTimeQuery(raw.start_time, 'start_time');
    const endTime = parseOptionalTimeQuery(raw.end_time, 'end_time');
    const excludeId = parseOptionalPositiveIntQuery(raw.exclude_id, 'exclude_id') ?? null;

    if (!warehouseId || !door || !date || !startTime || !endTime) {
      return { conflicts: [] };
    }

    const allowedWh = getAllowedWarehouseIds(request.auth);
    if (allowedWh !== null && !allowedWh.includes(warehouseId)) {
      return { conflicts: [] };
    }

    const rows = await ctx.db
      .select({
        id: appointments.id,
        date: appointments.date,
        start_time: appointments.startTime,
        end_time: appointments.endTime,
        door: appointments.door,
        container: appointments.container,
        status: appointments.status,
      })
      .from(appointments)
      .where(
        and(
          eq(appointments.status, 'Open'),
          eq(appointments.warehouseId, warehouseId),
          eq(appointments.date, date),
          eq(appointments.door, door),
          sql`${appointments.startTime} < ${endTime}::time`,
          sql`${startTime}::time < ${appointments.endTime}`,
          excludeId ? sql`${appointments.id} <> ${excludeId}` : undefined,
        ),
      )
      .limit(10);

    return { conflicts: rows };
  });
}