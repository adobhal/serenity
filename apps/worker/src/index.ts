import os from 'node:os';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import pino from 'pino';
import { createDb } from '@whrep/db';
import { RedisEventStreamAdapter } from '@whrep/events';
import { LiveDropboxUploader, runNightlyBackupJob } from './jobs/nightly-backup.js';
import { runOrphanPodCleanupJob } from './jobs/orphan-pod-cleanup.js';
import {
  markExportFailed,
  runAsyncExportExtensiv,
  runAsyncExportInbounds,
  runAsyncExportOutbounds,
} from './jobs/async-export.js';
import { runWmsEventConsumerLoop } from './jobs/wms-stream-consumer.js';

const logger = pino({ level: process.env.NODE_ENV === 'production' ? 'info' : 'debug' });

async function main() {
  const databaseUrl = process.env.DATABASE_URL ?? 'postgres://whrep:whrep@localhost:5432/whrep';
  const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
  const { db, pool } = createDb(databaseUrl);

  const bullConnection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const streamRedis = new Redis(redisUrl, { maxRetriesPerRequest: 3 });

  const backupQueue = new Queue('whrep-scheduled', { connection: bullConnection });

  // Schedule nightly Dropbox CSV backup (default 2:00 AM America/Los_Angeles)
  await backupQueue.upsertJobScheduler(
    'nightly-dropbox-backup',
    {
      pattern: process.env.BACKUP_CRON ?? '0 2 * * *',
      tz: process.env.APP_TIMEZONE ?? 'America/Los_Angeles',
    },
    {
      name: 'nightly_dropbox_backup',
      opts: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 30_000 },
      },
    },
  );

  // Schedule monthly WMS event partition pre-creation
  await backupQueue.upsertJobScheduler(
    'wms-events-partition-ensure',
    { pattern: '0 1 1 * *' },
    { name: 'ensure_wms_partitions' },
  );

  // Weekly orphan POD object cleanup (Section 17.1)
  await backupQueue.upsertJobScheduler(
    'orphan-pod-cleanup',
    { pattern: process.env.ORPHAN_POD_CRON ?? '0 3 * * 0', tz: process.env.APP_TIMEZONE ?? 'America/Los_Angeles' },
    { name: 'orphan_pod_cleanup' },
  );

  const uploader = new LiveDropboxUploader(
    process.env.DROPBOX_APP_KEY ?? '',
    process.env.DROPBOX_APP_SECRET ?? '',
    process.env.DROPBOX_REFRESH_TOKEN ?? '',
  );

  const worker = new Worker(
    'whrep-scheduled',
    async (job) => {
      if (job.name === 'nightly_dropbox_backup') {
        await runNightlyBackupJob({
          db,
          uploader,
          inboundPath: process.env.DROPBOX_INBOUND_PATH ?? '/whrep-inbound/inbounds.csv',
          outboundPath: process.env.DROPBOX_OUTBOUND_PATH ?? '/whrep-inbound/outbounds.csv',
        });
      } else if (job.name === 'ensure_wms_partitions') {
        await pool.query(`SELECT ensure_wms_events_partition(CURRENT_DATE)`);
        await pool.query(`SELECT ensure_wms_events_partition((CURRENT_DATE + INTERVAL '1 month')::DATE)`);
        await pool.query(`SELECT ensure_wms_events_partition((CURRENT_DATE + INTERVAL '2 months')::DATE)`);
      } else if (job.name === 'orphan_pod_cleanup') {
        const result = await runOrphanPodCleanupJob(db);
        logger.info(result, 'Orphan POD cleanup finished');
      } else if (job.name === 'async_export_inbounds') {
        const { jobRunId, filters, filename } = job.data as {
          jobRunId: number;
          filters: Record<string, unknown>;
          filename: string;
        };
        try {
          await runAsyncExportInbounds(db, jobRunId, filters, filename);
        } catch (err) {
          await markExportFailed(db, jobRunId, err);
          throw err;
        }
      } else if (job.name === 'async_export_outbounds') {
        const { jobRunId, filters, filename } = job.data as {
          jobRunId: number;
          filters: Record<string, unknown>;
          filename: string;
        };
        try {
          await runAsyncExportOutbounds(db, jobRunId, filters, filename);
        } catch (err) {
          await markExportFailed(db, jobRunId, err);
          throw err;
        }
      } else if (job.name === 'async_export_extensiv') {
        const { jobRunId, filters, filename } = job.data as {
          jobRunId: number;
          filters: Record<string, unknown>;
          filename: string;
        };
        try {
          await runAsyncExportExtensiv(db, jobRunId, filters, filename);
        } catch (err) {
          await markExportFailed(db, jobRunId, err);
          throw err;
        }
      }
    },
    { connection: bullConnection, concurrency: 2 },
  );

  worker.on('completed', (job) => logger.info({ jobId: job.id, name: job.name }, 'Job completed'));
  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, name: job?.name, err }, 'Job failed');
    const webhook = process.env.JOB_ALERT_WEBHOOK_URL?.trim();
    if (webhook) {
      fetch(webhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: `WHREP worker job failed: ${job?.name ?? 'unknown'} (${job?.id ?? 'n/a'}) — ${err.message}`,
        }),
      }).catch(() => undefined);
    }
  });

  // Start high-throughput WMS event stream consumer loop
  const abortController = new AbortController();
  const stream = new RedisEventStreamAdapter(
    streamRedis,
    process.env.EVENT_STREAM_KEY ?? 'whrep:wms:events',
  );
  const consumerPromise = runWmsEventConsumerLoop({
    db,
    stream,
    group: process.env.EVENT_STREAM_GROUP ?? 'whrep-billing-classifiers',
    consumerName: `${os.hostname()}-${process.pid}`,
    batchSize: Number(process.env.EVENT_STREAM_BATCH_SIZE ?? 200),
    signal: abortController.signal,
    onBatchError: (err) => logger.error({ err }, 'WMS event stream batch error'),
  });

  logger.info('WHREP worker started (BullMQ scheduler + WMS event stream consumer).');

  const shutdown = async () => {
    abortController.abort();
    await Promise.allSettled([worker.close(), backupQueue.close(), consumerPromise]);
    await bullConnection.quit().catch(() => undefined);
    await streamRedis.quit().catch(() => undefined);
    await pool.end().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  logger.error({ err }, 'Worker fatal startup error');
  process.exit(1);
});
