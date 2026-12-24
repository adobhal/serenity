import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from '@whrep/db';
import { InMemoryEventStreamAdapter } from '@whrep/events';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { InMemoryBillClient } from './lib/bill-client.js';
import { InMemoryEmailSender } from './lib/email.js';
import { InMemoryExtensivClient } from './lib/extensiv-client.js';
import { DefaultGoogleTokenVerifier } from './lib/google-auth.js';
import { InMemoryRateLimiter } from './lib/rate-limit.js';
import { InMemorySessionStore } from './lib/sessions.js';
import { InMemoryPodStorage } from './lib/storage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function exportSpec() {
  const config = loadConfig({ ...process.env, NODE_ENV: 'test' });
  const { db, pool, readDb, readPool } = createDb(config.DATABASE_URL, {
    poolMax: config.DATABASE_POOL_MAX,
    readUrl: config.DATABASE_READ_URL,
    readPoolMax: config.DATABASE_READ_POOL_MAX,
  });
  const app = await buildApp({
    config,
    db,
    readDb,
    pool,
    redis: null,
    sessionStore: new InMemorySessionStore(),
    rateLimiter: new InMemoryRateLimiter(),
    emailSender: new InMemoryEmailSender(),
    googleVerifier: new DefaultGoogleTokenVerifier(config),
    podStorage: new InMemoryPodStorage(),
    billClient: new InMemoryBillClient(),
    extensivClient: new InMemoryExtensivClient(),
    eventStream: new InMemoryEventStreamAdapter(),
  });
  await app.ready();
  const spec = app.swagger();
  const outPath = path.resolve(__dirname, '../../../packages/api-client/openapi.json');
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(spec, null, 2), 'utf8');
  await app.close();
  await pool.end();
  await readPool?.end();
  console.log(`[openapi:export] Wrote ${outPath}`);
}

exportSpec().catch((err) => {
  console.error(err);
  process.exit(1);
});
