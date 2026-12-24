import { and, eq, gte, ilike, lte, or, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import { paginationQuerySchema } from '@whrep/contracts';
import { appointments } from '@whrep/db';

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
  if (raw.date_from) conditions.push(gte(appointments.date, raw.date_from));
  if (raw.date_to) conditions.push(lte(appointments.date, raw.date_to));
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