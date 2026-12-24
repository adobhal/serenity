import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql } from 'drizzle-orm';
import {
  formatCsvRow,
  LOAD_TYPE_LABELS,
  LOADING_LABELS,
  type LoadType,
  type LoadingType,
} from '@whrep/contracts';
import type { Database } from '@whrep/db';
import { appointments, customers, jobRuns, outbounds } from '@whrep/db';

function s3FromEnv(): S3Client {
  return new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: process.env.S3_REGION ?? 'us-east-1',
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID ?? 'minioadmin',
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? 'minioadmin',
    },
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
  });
}

async function putExportCsv(jobRunId: number, csv: string, filename: string): Promise<string> {
  const bucket = process.env.S3_BUCKET ?? 'whrep-pod';
  const key = `exports/job-${jobRunId}/${filename}`;
  const client = s3FromEnv();
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: Buffer.from(csv, 'utf8'),
      ContentType: 'text/csv; charset=utf-8',
    }),
  );
  return key;
}

function warehouseScopeCondition(
  filters: Record<string, unknown>,
  column:
    | typeof appointments.warehouseId
    | typeof outbounds.warehouseId,
) {
  const allowed = filters.allowed_warehouse_ids;
  if (Array.isArray(allowed) && allowed.length > 0) {
    const ids = allowed.map((v) => Number(v)).filter((n) => Number.isFinite(n));
    if (ids.length === 0) return sql`FALSE`;
    return inArray(column, ids);
  }
  if (filters.warehouse_id) {
    return eq(column, Number(filters.warehouse_id));
  }
  return undefined;
}

function inboundWhere(filters: Record<string, unknown>) {
  const conditions = [];
  const view = typeof filters.view === 'string' ? filters.view : 'all';
  if (view === 'Open' || view === 'Closed' || view === 'Canceled') {
    conditions.push(eq(appointments.status, view));
  }
  if (typeof filters.status === 'string') conditions.push(eq(appointments.status, filters.status));
  if (typeof filters.date_from === 'string') conditions.push(gte(appointments.date, filters.date_from));
  if (typeof filters.date_to === 'string') conditions.push(lte(appointments.date, filters.date_to));
  const whCond = warehouseScopeCondition(filters, appointments.warehouseId);
  if (whCond) conditions.push(whCond);
  else if (Array.isArray(filters.allowed_warehouse_ids)) conditions.push(sql`FALSE`);
  if (typeof filters.q === 'string' && filters.q.trim()) {
    const pattern = `%${filters.q.trim()}%`;
    conditions.push(
      or(
        ilike(customers.name, pattern),
        ilike(appointments.container, pattern),
        ilike(appointments.po, pattern),
        ilike(appointments.notes, pattern),
      ),
    );
  }
  return conditions.length > 0 ? and(...conditions) : undefined;
}

function outboundWhere(filters: Record<string, unknown>) {
  const conditions = [];
  if (typeof filters.status === 'string') conditions.push(eq(outbounds.status, filters.status));
  if (typeof filters.date_from === 'string') conditions.push(gte(outbounds.pickUpDate, filters.date_from));
  if (typeof filters.date_to === 'string') conditions.push(lte(outbounds.pickUpDate, filters.date_to));
  const whCond = warehouseScopeCondition(filters, outbounds.warehouseId);
  if (whCond) conditions.push(whCond);
  else if (Array.isArray(filters.allowed_warehouse_ids)) conditions.push(sql`FALSE`);
  if (typeof filters.q === 'string' && filters.q.trim()) {
    const pattern = `%${filters.q.trim()}%`;
    conditions.push(
      or(ilike(outbounds.fbaId, pattern), ilike(customers.name, pattern), ilike(outbounds.arn, pattern)),
    );
  }
  return conditions.length > 0 ? and(...conditions) : undefined;
}

export async function runAsyncExportInbounds(
  db: Database,
  jobRunId: number,
  filters: Record<string, unknown>,
  filename: string,
): Promise<void> {
  await db.update(jobRuns).set({ status: 'running' }).where(eq(jobRuns.id, jobRunId));

  const rows = await db
    .select({
      date: appointments.date,
      startTime: appointments.startTime,
      endTime: appointments.endTime,
      customerName: customers.name,
      po: appointments.po,
      carrier: appointments.carrier,
      container: appointments.container,
      containerSize: appointments.containerSize,
      loadNumber: appointments.loadNumber,
      loading: appointments.loading,
      loadType: appointments.loadType,
      door: appointments.door,
      pallets: appointments.pallets,
      notes: appointments.notes,
    })
    .from(appointments)
    .innerJoin(customers, eq(appointments.customerId, customers.id))
    .where(inboundWhere(filters))
    .orderBy(asc(appointments.date), asc(appointments.startTime));

  const header = formatCsvRow(
    [
      'Date',
      'Start Time',
      'End Time',
      'Customer',
      'PO #',
      'Carrier',
      'Container Number',
      'Container Size',
      'Load #',
      'Loading',
      'Load Type',
      'Door Number',
      'Number of Pallets',
      'Notes',
    ],
    { neutralize: false },
  );
  const lines = rows.map((r) =>
    formatCsvRow(
      [
        r.date,
        r.startTime,
        r.endTime,
        r.customerName,
        r.po ?? '',
        r.carrier,
        r.container,
        r.containerSize ?? '',
        r.loadNumber ?? '',
        LOADING_LABELS[r.loading as LoadingType] ?? r.loading,
        LOAD_TYPE_LABELS[r.loadType as LoadType] ?? r.loadType,
        r.door ?? '',
        r.pallets,
        r.notes ?? '',
      ],
      { neutralize: true },
    ),
  );
  const csv = header + lines.join('');
  const storageKey = await putExportCsv(jobRunId, csv, filename);
  const [run] = await db.select().from(jobRuns).where(eq(jobRuns.id, jobRunId)).limit(1);
  await db
    .update(jobRuns)
    .set({
      status: 'succeeded',
      finishedAt: new Date(),
      details: { ...(run?.details ?? {}), storage_key: storageKey, row_count: rows.length },
      errorMessage: null,
    })
    .where(eq(jobRuns.id, jobRunId));
}

export async function runAsyncExportOutbounds(
  db: Database,
  jobRunId: number,
  filters: Record<string, unknown>,
  filename: string,
): Promise<void> {
  await db.update(jobRuns).set({ status: 'running' }).where(eq(jobRuns.id, jobRunId));

  const rows = await db
    .select({
      fbaId: outbounds.fbaId,
      arn: outbounds.arn,
      pickDoneDate: outbounds.pickDoneDate,
      pickUpDate: outbounds.pickUpDate,
      customerName: customers.name,
      carrier: outbounds.carrier,
      pallets: outbounds.pallets,
      status: outbounds.status,
      notes: outbounds.notes,
    })
    .from(outbounds)
    .innerJoin(customers, eq(outbounds.customerId, customers.id))
    .where(outboundWhere(filters))
    .orderBy(desc(outbounds.pickUpDate), desc(outbounds.id));

  const header = formatCsvRow(
    ['FBA ID', 'ARN Number', 'Pick Done', 'Pick Up', 'Customer', 'Carrier', 'Number of Pallets', 'Status', 'Notes'],
    { neutralize: false },
  );
  const lines = rows.map((r) =>
    formatCsvRow(
      [
        r.fbaId,
        r.arn ?? '',
        r.pickDoneDate,
        r.pickUpDate,
        r.customerName,
        r.carrier ?? '',
        r.pallets,
        r.status,
        r.notes ?? '',
      ],
      { neutralize: true },
    ),
  );
  const csv = header + lines.join('');
  const storageKey = await putExportCsv(jobRunId, csv, filename);
  const [run] = await db.select().from(jobRuns).where(eq(jobRuns.id, jobRunId)).limit(1);
  await db
    .update(jobRuns)
    .set({
      status: 'succeeded',
      finishedAt: new Date(),
      details: { ...(run?.details ?? {}), storage_key: storageKey, row_count: rows.length },
      errorMessage: null,
    })
    .where(eq(jobRuns.id, jobRunId));
}

function dateOnlyToEpochMs(date: string, timeZone: string, endOfDay: boolean): number {
  const suffix = endOfDay ? 'T23:59:59.999' : 'T00:00:00.000';
  const d = new Date(`${date}${suffix}`);
  return d.getTime();
}

async function extensivBearerToken(): Promise<string> {
  const orgKey = process.env.EXTENSIV_ORG_KEY ?? '';
  const clientId = process.env.EXTENSIV_CLIENT_ID ?? '';
  const clientSecret = process.env.EXTENSIV_CLIENT_SECRET ?? '';
  if (!orgKey || !clientId || !clientSecret) {
    throw new Error('Extensiv credentials are not configured.');
  }
  const authUrl = process.env.EXTENSIV_AUTH_URL ?? 'https://secure-wms.com';
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const tokenRes = await fetch(`${authUrl}/auth/token?orgkey=${encodeURIComponent(orgKey)}`, {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!tokenRes.ok) throw new Error(`Extensiv token failed (${tokenRes.status})`);
  const tokenJson = (await tokenRes.json()) as { access_token?: string; token?: string };
  const token = tokenJson.access_token ?? tokenJson.token;
  if (!token) throw new Error('Extensiv token response missing access token.');
  return token;
}

export async function runAsyncExportExtensiv(
  db: Database,
  jobRunId: number,
  filters: Record<string, unknown>,
  filename: string,
): Promise<void> {
  await db.update(jobRuns).set({ status: 'running' }).where(eq(jobRuns.id, jobRunId));

  const token = await extensivBearerToken();
  const tz = process.env.APP_TIMEZONE ?? 'America/Los_Angeles';
  const apiUrl = process.env.EXTENSIV_API_URL ?? 'https://secure-wms.com';
  const payload: Record<string, unknown> = {
    warehouses: filters.warehouses,
    transactionType: filters.transaction_type,
    statuses: filters.statuses,
    category: filters.category,
    chargeIds: filters.charge_ids,
    invoiceNumber: filters.invoice_number,
    eventId: filters.event_id,
    transactionId: filters.transaction_id,
    customerName: filters.customer_name,
    customerId: filters.customer_id,
  };
  if (typeof filters.created_from === 'string') {
    payload.createdFrom = dateOnlyToEpochMs(filters.created_from, tz, false);
  }
  if (typeof filters.created_to === 'string') {
    payload.createdTo = dateOnlyToEpochMs(filters.created_to, tz, true);
  }
  if (typeof filters.confirmed_from === 'string') {
    payload.confirmedFrom = dateOnlyToEpochMs(filters.confirmed_from, tz, false);
  }
  if (typeof filters.confirmed_to === 'string') {
    payload.confirmedTo = dateOnlyToEpochMs(filters.confirmed_to, tz, true);
  }

  const res = await fetch(`${apiUrl}/charges/chargeExporter`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'text/csv, application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    throw new Error(`Extensiv export failed (${res.status})`);
  }
  const csv = await res.text();
  const storageKey = await putExportCsv(jobRunId, csv, filename);
  const [run] = await db.select().from(jobRuns).where(eq(jobRuns.id, jobRunId)).limit(1);
  await db
    .update(jobRuns)
    .set({
      status: 'succeeded',
      finishedAt: new Date(),
      details: { ...(run?.details ?? {}), storage_key: storageKey },
      errorMessage: null,
    })
    .where(eq(jobRuns.id, jobRunId));
}

export async function markExportFailed(db: Database, jobRunId: number, err: unknown): Promise<void> {
  await db
    .update(jobRuns)
    .set({
      status: 'failed',
      finishedAt: new Date(),
      errorMessage: err instanceof Error ? err.message : 'Export job failed.',
    })
    .where(eq(jobRuns.id, jobRunId));
}