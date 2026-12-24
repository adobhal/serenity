import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { InMemoryEventStreamAdapter } from '@whrep/events';
import { createDb } from '@whrep/db';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import type { AppContext } from '../context.js';
import { InMemoryBillClient } from '../lib/bill-client.js';
import { InMemoryEmailSender } from '../lib/email.js';
import { DefaultGoogleTokenVerifier } from '../lib/google-auth.js';
import { InMemoryRateLimiter } from '../lib/rate-limit.js';
import { getSessionCookieName, InMemorySessionStore } from '../lib/sessions.js';
import { InMemoryPodStorage } from '../lib/storage.js';

const databaseUrl = process.env.DATABASE_URL;
const runSmoke = Boolean(databaseUrl && process.env.RUN_DB_SMOKE === '1');

describe.runIf(runSmoke)('live database smoke (RUN_DB_SMOKE=1)', () => {
  let app: FastifyInstance;
  let pool: { end: () => Promise<void> };

  beforeAll(async () => {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const created = createDb(databaseUrl!);
    pool = created.pool;
    const sessionStore = new InMemorySessionStore();
    const ctx: AppContext = {
      config,
      db: created.db,
      readDb: created.readDb,
      pool: created.pool,
      redis: null,
      sessionStore,
      rateLimiter: new InMemoryRateLimiter(),
      emailSender: new InMemoryEmailSender(),
      googleVerifier: new DefaultGoogleTokenVerifier(config),
      podStorage: new InMemoryPodStorage(),
      billClient: new InMemoryBillClient(),
      extensivClient: {
        exportChargesCsv: async () => 'ChargeId\n',
        pingHealth: async () => ({ ok: true, message: 'ok' }),
      },
      eventStream: new InMemoryEventStreamAdapter(),
    };
    app = await buildApp(ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('staff login, auth/me, operations summary, and inbounds list', async () => {
    const email = process.env.SEED_ADMIN_EMAIL ?? 'admin@warehouserepublic.com';
    const password = process.env.SEED_ADMIN_PASSWORD ?? 'ChangeMeAdmin#2026';

    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'content-type': 'application/json', 'x-app-surface': 'staff' },
      payload: { email, password, app_surface: 'staff' },
    });
    expect(login.statusCode).toBe(200);
    const setCookie = login.headers['set-cookie'];
    const cookieName = getSessionCookieName(false, 'staff');
    const cookie = Array.isArray(setCookie)
      ? setCookie.find((c) => c.startsWith(`${cookieName}=`))?.split(';')[0]
      : setCookie?.toString().match(new RegExp(`${cookieName}=[^;]+`))?.[0];
    expect(cookie).toBeTruthy();

    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: cookie!, 'x-app-surface': 'staff' },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.user_type).toBe('staff');
    expect(me.json().permissions).toContain('inbounds.view');

    const summary = await app.inject({
      method: 'GET',
      url: '/api/v1/operations/summary',
      headers: { cookie: cookie!, 'x-app-surface': 'staff' },
    });
    expect(summary.statusCode).toBe(200);
    expect(Array.isArray(summary.json().items)).toBe(true);

    const inbounds = await app.inject({
      method: 'GET',
      url: '/api/v1/inbounds?view=today',
      headers: { cookie: cookie!, 'x-app-surface': 'staff' },
    });
    expect(inbounds.statusCode).toBe(200);
    expect(inbounds.json().pagination).toBeDefined();
  });

  it('rejects unauthenticated staff inbounds', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/inbounds' });
    expect(res.statusCode).toBe(401);
  });
});