import { describe, expect, it } from 'vitest';
import { appointments, outbounds, type Database } from '@whrep/db';
import { runNightlyBackupJob, type DropboxUploader } from './nightly-backup.js';

function createBackupMockDb() {
  const updatedRuns: Array<Record<string, unknown>> = [];

  const db = {
    insert() {
      return {
        values() {
          return {
            returning() {
              return Promise.resolve([{ id: 77 }]);
            },
          };
        },
      };
    },
    update() {
      return {
        set(vals: Record<string, unknown>) {
          updatedRuns.push(vals);
          return {
            where() {
              return Promise.resolve([]);
            },
          };
        },
      };
    },
    select() {
      return {
        from(table: unknown) {
          const rows =
            table === appointments
              ? [
                  {
                    date: '2026-12-24',
                    startTime: '08:00:00',
                    endTime: '10:00:00',
                    customerName: 'Apex Athletics LLC',
                    po: 'PO-1',
                    carrier: 'Maersk',
                    container: 'MSCU-1',
                    containerSize: '40ft',
                    loadNumber: null,
                    loading: 'live_unload',
                    loadType: 'floor_loaded',
                    door: 'Door 4',
                    notes: null,
                    status: 'Open',
                  },
                ]
              : table === outbounds
                ? [
                    {
                      fbaId: 'FBA18XMP0001',
                      arn: 'ARN-1',
                      pickDoneDate: '2026-12-23',
                      pickUpDate: '2026-12-24',
                      customerName: 'Apex Athletics LLC',
                      carrier: 'Amazon',
                      pallets: 12,
                      status: 'Pending',
                      notes: null,
                      deliveryStorageKey: null,
                    },
                  ]
                : [];
          return {
            innerJoin() {
              return {
                orderBy() {
                  return {
                    limit() {
                      return {
                        offset() {
                          return Promise.resolve(rows);
                        },
                      };
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  };

  return { db: db as unknown as Database, updatedRuns };
}

describe('runNightlyBackupJob', () => {
  it('generates semicolon-delimited CRLF CSVs with N/A placeholders and records success', async () => {
    const { db, updatedRuns } = createBackupMockDb();
    const uploads = new Map<string, string>();
    const uploader: DropboxUploader = {
      async uploadOverwrite(p, content) {
        uploads.set(p, content);
      },
    };

    await runNightlyBackupJob({
      db,
      uploader,
      inboundPath: '/inbounds.csv',
      outboundPath: '/outbounds.csv',
    });

    const inboundsCsv = uploads.get('/inbounds.csv') ?? '';
    const outboundsCsv = uploads.get('/outbounds.csv') ?? '';
    expect(inboundsCsv).toContain('"MSCU-1"');
    expect(inboundsCsv).toContain('"N/A"');
    expect(inboundsCsv.endsWith('\r\n')).toBe(true);
    expect(outboundsCsv).toContain('"FBA18XMP0001"');
    expect(outboundsCsv).toContain('"N/A"');
    expect(updatedRuns.at(-1)?.status).toBe('succeeded');
  });

  it('marks job run failed and rethrows when Dropbox upload fails', async () => {
    const { db, updatedRuns } = createBackupMockDb();
    const uploader: DropboxUploader = {
      async uploadOverwrite() {
        throw new Error('Dropbox 503 unavailable');
      },
    };

    await expect(
      runNightlyBackupJob({
        db,
        uploader,
        inboundPath: '/inbounds.csv',
        outboundPath: '/outbounds.csv',
      }),
    ).rejects.toThrow('Dropbox 503 unavailable');

    expect(updatedRuns.at(-1)?.status).toBe('failed');
    expect(updatedRuns.at(-1)?.errorMessage).toBe('Dropbox 503 unavailable');
  });
});