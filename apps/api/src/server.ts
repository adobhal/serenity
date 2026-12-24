import { Redis } from 'ioredis';
import { createDb } from '@whrep/db';
import { RedisEventStreamAdapter } from '@whrep/events';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { LiveBillClient } from './lib/bill-client.js';
import { createEmailSender } from './lib/email.js';
import { LiveExtensivClient } from './lib/extensiv-client.js';
import { DefaultGoogleTokenVerifier } from './lib/google-auth.js';
import { RedisRateLimiter } from './lib/rate-limit.js';
import { closeScheduledQueue } from './lib/scheduled-queue.js';
import { RedisSessionStore } from './lib/sessions.js';
import { S3PodStorage } from './lib/storage.js';

async function main() {
  const config = loadConfig();
  const { db, pool, readDb, readPool } = createDb(config.DATABASE_URL, {
    poolMax: config.DATABASE_POOL_MAX,
    readUrl: config.DATABASE_READ_URL,
    readPoolMax: config.DATABASE_READ_POOL_MAX,
  });
  const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 3 });

  const app = await buildApp({
    config,
    db,
    readDb,
    pool,
    redis,
    sessionStore: new RedisSessionStore(redis),
    rateLimiter: new RedisRateLimiter(redis),
    emailSender: createEmailSender(config),
    googleVerifier: new DefaultGoogleTokenVerifier(config),
    podStorage: new S3PodStorage(config),
    billClient: new LiveBillClient(config, redis),
    extensivClient: new LiveExtensivClient(config, redis),
    eventStream: new RedisEventStreamAdapter(
      redis,
      config.EVENT_STREAM_KEY,
      1_000_000,
      config.EVENT_STREAM_GROUP,
    ),
  });

  const shutdown = async () => {
    await app.close();
    await closeScheduledQueue();
    await redis.quit().catch(() => undefined);
    await pool.end().catch(() => undefined);
    await readPool?.end().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ host: config.API_HOST, port: config.API_PORT });
}

main().catch((err) => {
  console.error('[api] Fatal startup error:', err);
  process.exit(1);
});
