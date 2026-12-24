import os from 'node:os';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import pino from 'pino';
import { createDb } from '@whrep/db';
import { RedisEventStreamAdapter } from '@whrep/events';
import { loadWorkerConfig } from './config.js';
import { LiveDropboxUploader, runNightlyBackupJob } from './jobs/nightly-backup.js';
import { runOrphanPodCleanupJob } from './jobs/orphan-pod-cleanup.js';
import {
  markExportFailed,
  runAsyncExportExtensiv,
  runAsyncExportInbounds,
  runAsyncExportOutbounds,
} from './jobs/async-export.js';
import { runWmsEventConsumerLoop } from './jobs/wms-stream-consumer.js';

async function main() {
  const config = loadWorkerConfig();
  const logger = pino({ level: config.NODE_ENV === 'production' ? 'info' : 'debug' });
  const { db, pool } = createDb(config.DATABASE_URL, { poolMax: config.DATABASE_POOL_MAX });

  const bullConnection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  const streamRedis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 3 });

  const backupQueue = new Queue('whrep-scheduled', { connection: bullConnection });

  // Schedule nightly Dropbox CSV backup (default 2:00 AM America/Los_Angeles)
  await backupQueue.upsertJobScheduler(
    'nightly-dropbox-backup',
    {
      pattern: config.BACKUP_CRON,
      tz: config.APP_TIMEZONE,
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
    { pattern: config.ORPHAN_POD_CRON, tz: config.APP_TIMEZONE },
    { name: 'orphan_pod_cleanup' },
  );

  const uploader = new LiveDropboxUploader(
    config.DROPBOX_APP_KEY,
    config.DROPBOX_APP_SECRET,
    config.DROPBOX_REFRESH_TOKEN,
  );

  const worker = new Worker(
    'whrep-scheduled',
    async (job) => {
      if (job.name === 'nightly_dropbox_backup') {
        await runNightlyBackupJob({
          db,
          uploader,
          inboundPath: config.DROPBOX_INBOUND_PATH,
          outboundPath: config.DROPBOX_OUTBOUND_PATH,
        });
      } else if (job.name === 'ensure_wms_partitions') {
        await pool.query(`SELECT ensure_wms_events_partition(CURRENT_DATE)`);
        await pool.query(`SELECT ensure_wms_events_partition((CURRENT_DATE + INTERVAL '1 month')::DATE)`);
        await pool.query(`SELECT ensure_wms_events_partition((CURRENT_DATE + INTERVAL '2 months')::DATE)`);
      } else if (job.name === 'orphan_pod_cleanup') {
        const result = await runOrphanPodCleanupJob(db, config);
        logger.info(result, 'Orphan POD cleanup finished');
      } else if (job.name === 'async_export_inbounds') {
        const { jobRunId, filename } = job.data as {
          jobRunId: number;
          filename: string;
        };
        try {
          await runAsyncExportInbounds(db, jobRunId, filename, config);
        } catch (err) {
          await markExportFailed(db, jobRunId, err);
          throw err;
        }
      } else if (job.name === 'async_export_outbounds') {
        const { jobRunId, filename } = job.data as {
          jobRunId: number;
          filename: string;
        };
        try {
          await runAsyncExportOutbounds(db, jobRunId, filename, config);
        } catch (err) {
          await markExportFailed(db, jobRunId, err);
          throw err;
        }
      } else if (job.name === 'async_export_extensiv') {
        const { jobRunId, filename } = job.data as {
          jobRunId: number;
          filename: string;
        };
        try {
          await runAsyncExportExtensiv(db, jobRunId, filename, config);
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
    const webhook = config.JOB_ALERT_WEBHOOK_URL.trim();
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
    config.EVENT_STREAM_KEY,
    1_000_000,
    config.EVENT_STREAM_GROUP,
  );
  const consumerPromise = runWmsEventConsumerLoop({
    db,
    stream,
    group: config.EVENT_STREAM_GROUP,
    consumerName: `${os.hostname()}-${process.pid}`,
    batchSize: config.EVENT_STREAM_BATCH_SIZE,
    signal: abortController.signal,
    onBatchError: (err) => logger.error({ err }, 'WMS event stream batch error'),
  });

  logger.info('WHREP worker started (BullMQ scheduler + WMS event stream consumer).');

  const metricsInterval = setInterval(() => {
    void (async () => {
      try {
        const counts = await backupQueue.getJobCounts(
          'waiting',
          'active',
          'delayed',
          'failed',
          'completed',
        );
        logger.info({ queue: counts }, 'worker queue snapshot');
      } catch (err) {
        logger.warn({ err }, 'worker metrics snapshot failed');
      }
    })();
  }, 60_000);
  metricsInterval.unref();

  const shutdown = async () => {
    clearInterval(metricsInterval);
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
  console.error('[worker] Fatal startup error:', err);
  process.exit(1);
});