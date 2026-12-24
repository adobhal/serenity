import { asc, desc, eq } from 'drizzle-orm';
import { formatNightlyCsvRow } from '@whrep/contracts';
import type { Database } from '@whrep/db';
import { appointments, customers, jobRuns, outbounds } from '@whrep/db';

export interface DropboxUploader {
  uploadOverwrite(path: string, content: string): Promise<void>;
}

export class LiveDropboxUploader implements DropboxUploader {
  constructor(
    private readonly appKey: string,
    private readonly appSecret: string,
    private readonly refreshToken: string,
  ) {}

  private async getAccessToken(): Promise<string> {
    if (!this.appKey || !this.appSecret || !this.refreshToken) {
      throw new Error('Dropbox OAuth refresh credentials are not configured.');
    }
    const form = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: this.refreshToken,
      client_id: this.appKey,
      client_secret: this.appSecret,
    });
    const res = await fetch('https://api.dropbox.com/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`Dropbox token refresh failed (${res.status}): ${await res.text()}`);
    }
    const json = (await res.json()) as { access_token: string };
    return json.access_token;
  }

  async uploadOverwrite(dropboxPath: string, content: string): Promise<void> {
    const token = await this.getAccessToken();
    const res = await fetch('https://content.dropboxapi.com/2/files/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': JSON.stringify({
          path: dropboxPath,
          mode: 'overwrite',
          autorename: false,
          mute: true,
        }),
      },
      body: Buffer.from(content, 'utf8'),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      throw new Error(`Dropbox upload to ${dropboxPath} failed (${res.status}): ${await res.text()}`);
    }
  }
}

const BACKUP_PAGE_SIZE = 2_000;

async function pagedInboundCsv(db: Database): Promise<{ csv: string; count: number }> {
  const inboundHeader = formatNightlyCsvRow([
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
    'Notes',
    'Status',
  ]);
  const parts: string[] = [inboundHeader];
  let offset = 0;
  let count = 0;
  for (;;) {
    const chunk = await db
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
        notes: appointments.notes,
        status: appointments.status,
      })
      .from(appointments)
      .innerJoin(customers, eq(appointments.customerId, customers.id))
      .orderBy(asc(appointments.date), asc(appointments.startTime))
      .limit(BACKUP_PAGE_SIZE)
      .offset(offset);
    if (chunk.length === 0) break;
    for (const r of chunk) {
      parts.push(
        formatNightlyCsvRow([
          r.date,
          r.startTime,
          r.endTime,
          r.customerName,
          r.po,
          r.carrier,
          r.container,
          r.containerSize,
          r.loadNumber,
          r.loading,
          r.loadType,
          r.door,
          r.notes,
          r.status,
        ]),
      );
      count += 1;
    }
    offset += chunk.length;
    if (chunk.length < BACKUP_PAGE_SIZE) break;
  }
  return { csv: parts.join(''), count };
}

async function pagedOutboundCsv(db: Database): Promise<{ csv: string; count: number }> {
  const outboundHeader = formatNightlyCsvRow([
    'FBA ID',
    'ARN Number',
    'Pick Done',
    'Pick Up',
    'Customer',
    'Carrier',
    'Pallets',
    'Status',
    'Notes',
    'Has POD',
  ]);
  const parts: string[] = [outboundHeader];
  let offset = 0;
  let count = 0;
  for (;;) {
    const chunk = await db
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
        deliveryStorageKey: outbounds.deliveryStorageKey,
      })
      .from(outbounds)
      .innerJoin(customers, eq(outbounds.customerId, customers.id))
      .orderBy(desc(outbounds.pickUpDate), desc(outbounds.id))
      .limit(BACKUP_PAGE_SIZE)
      .offset(offset);
    if (chunk.length === 0) break;
    for (const r of chunk) {
      parts.push(
        formatNightlyCsvRow([
          r.fbaId,
          r.arn,
          r.pickDoneDate,
          r.pickUpDate,
          r.customerName,
          r.carrier,
          r.pallets,
          r.status,
          r.notes,
          r.deliveryStorageKey ? 'Yes' : 'No',
        ]),
      );
      count += 1;
    }
    offset += chunk.length;
    if (chunk.length < BACKUP_PAGE_SIZE) break;
  }
  return { csv: parts.join(''), count };
}

/**
 * Generates exact nightly CSVs per Section 7.12:
 * Semicolon-separated, double-quoted, CRLF, "N/A" for empty values.
 * Inbound includes Status (no Pallets), stored codes for loading/load_type.
 * Outbound includes Delivery (storage_key or "N/A").
 */
export async function generateNightlyBackupCsvs(db: Database): Promise<{
  inboundsCsv: string;
  outboundsCsv: string;
  inboundCount: number;
  outboundCount: number;
}> {
  const [inbound, outbound] = await Promise.all([pagedInboundCsv(db), pagedOutboundCsv(db)]);
  return {
    inboundsCsv: inbound.csv,
    outboundsCsv: outbound.csv,
    inboundCount: inbound.count,
    outboundCount: outbound.count,
  };
}

export async function runNightlyBackupJob(options: {
  db: Database;
  uploader: DropboxUploader;
  inboundPath: string;
  outboundPath: string;
}): Promise<void> {
  const [run] = await options.db
    .insert(jobRuns)
    .values({ jobName: 'nightly_dropbox_backup', status: 'running' })
    .returning({ id: jobRuns.id });

  try {
    const { inboundsCsv, outboundsCsv, inboundCount, outboundCount } =
      await generateNightlyBackupCsvs(options.db);
    await options.uploader.uploadOverwrite(options.inboundPath, inboundsCsv);
    await options.uploader.uploadOverwrite(options.outboundPath, outboundsCsv);

    await options.db
      .update(jobRuns)
      .set({
        status: 'succeeded',
        finishedAt: new Date(),
        details: {
          inbound_rows: inboundCount,
          outbound_rows: outboundCount,
          inbound_path: options.inboundPath,
          outbound_path: options.outboundPath,
        },
      })
      .where(eq(jobRuns.id, run!.id));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await options.db
      .update(jobRuns)
      .set({
        status: 'failed',
        finishedAt: new Date(),
        errorMessage: message,
      })
      .where(eq(jobRuns.id, run!.id));
    throw err;
  }
}