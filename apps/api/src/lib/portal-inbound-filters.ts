import { and, eq, gte, ilike, lte, or, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import { paginationQuerySchema } from '@whrep/contracts';
import { appointments } from '@whrep/db';
import { parseOptionalDateQuery } from './params.js';

type PaginationQuery = z.infer<typeof paginationQuerySchema>;

const INBOUND_STATUSES = ['Open', 'Closed', 'Canceled'] as const;

/** Tenant-scoped inbound list filters shared by portal read paths (charges excluded at select). */
export function buildPortalInboundWhere(
  tenantId: number,
  raw: Record<string, string | undefined>,
  query: PaginationQuery,
): SQL | undefined {
  const conditions: SQL[] = [eq(appointments.customerId, tenantId)];

  if (raw.status && (INBOUND_STATUSES as readonly string[]).includes(raw.status)) {
    conditions.push(eq(appointments.status, raw.status));
  }
  const dateFrom = parseOptionalDateQuery(raw.date_from, 'date_from');
  const dateTo = parseOptionalDateQuery(raw.date_to, 'date_to');
  if (dateFrom) conditions.push(gte(appointments.date, dateFrom));
  if (dateTo) conditions.push(lte(appointments.date, dateTo));
  if (query.q) {
    const pattern = `%${query.q}%`;
    conditions.push(
      or(
        ilike(appointments.container, pattern),
        ilike(appointments.po, pattern),
        ilike(appointments.carrier, pattern),
      )!,
    );
  }

  return and(...conditions);
}