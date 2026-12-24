import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { wmsConnections } from '@whrep/db';
import { InMemoryEventStreamAdapter } from '@whrep/events';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { encryptWebhookSecret } from '../lib/webhook-encryption.js';
import type { AppContext } from '../context.js';
import { InMemoryBillClient } from '../lib/bill-client.js';
import { InMemoryEmailSender } from '../lib/email.js';
import { DefaultGoogleTokenVerifier } from '../lib/google-auth.js';
import { InMemoryRateLimiter } from '../lib/rate-limit.js';
import { InMemorySessionStore } from '../lib/sessions.js';
import { InMemoryPodStorage } from '../lib/storage.js';

const WEBHOOK_SECRET = 'test-wms-webhook-signing-secret';

function createWmsMockDb(webhookSecretCiphertext: string) {
  return {
    select() {
      return {
        from(table: unknown) {
          const chain = {
            where() {
              return chain;
            },
            limit() {
              return chain;
            },
            then(resolve: (rows: unknown[]) => unknown) {
              if (table === wmsConnections) {
                return Promise.resolve(
                  resolve([
                    {
                      id: 7,
                      name: 'Extensiv Test',
                      providerType: 'extensiv',
                      webhookSecretCiphertext,
                      status: 'active',
                      config: {},
                    },
                  ]),
                );
              }
              return Promise.resolve(resolve([]));
            },
          };
          return chain;
        },
      };
    },
  };
}

describe('WMS event ingestion HMAC auth & stream backpressure', () => {
  let app: FastifyInstance;
  let eventStream: InMemoryEventStreamAdapter;

  beforeAll(async () => {
    eventStream = new InMemoryEventStreamAdapter();
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      EVENT_STREAM_MAX_LAG: '2',
    });
    const webhookSecretCiphertext = encryptWebhookSecret(WEBHOOK_SECRET, config);
    const ctx: AppContext = {
      config,
      db: createWmsMockDb(webhookSecretCiphertext) as unknown as AppContext['db'],
      readDb: createWmsMockDb(webhookSecretCiphertext) as unknown as AppContext['readDb'],
      pool: { query: async () => ({ rows: [{ ok: 1 }] }) } as unknown as AppContext['pool'],
      redis: null,
      sessionStore: new InMemorySessionStore(),
      rateLimiter: new InMemoryRateLimiter(),
      emailSender: new InMemoryEmailSender(),
      googleVerifier: new DefaultGoogleTokenVerifier(config),
      podStorage: new InMemoryPodStorage(),
      billClient: new InMemoryBillClient(),
      extensivClient: {
        exportChargesCsv: async () => 'ChargeId\n',
        pingHealth: async () => ({ ok: true, message: 'ok' }),
      },
      eventStream,
    };
    app = await buildApp(ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const samplePayload = {
    events: [
      {
        external_event_id: 'evt-hmac-1',
        event_type: 'inbound.received',
        occurred_at: '2026-12-24T12:00:00.000Z',
        payload: { pallets: 4 },
      },
    ],
  };

  function sign(body: unknown, ts: number) {
    return crypto
      .createHmac('sha256', WEBHOOK_SECRET)
      .update(`${ts}.${JSON.stringify(body)}`)
      .digest('hex');
  }

  it('rejects missing credentials, expired timestamps, and bad HMAC signatures', async () => {
    const noAuth = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/wms/7/events',
      payload: samplePayload,
    });
    expect(noAuth.statusCode).toBe(401);

    const staleTs = Date.now() - 10 * 60 * 1000;
    const stale = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/wms/7/events',
      headers: {
        'x-webhook-timestamp': String(staleTs),
        'x-webhook-signature': sign(samplePayload, staleTs),
      },
      payload: samplePayload,
    });
    expect(stale.statusCode).toBe(401);

    const now = Date.now();
    const badSig = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/wms/7/events',
      headers: {
        'x-webhook-timestamp': String(now),
        'x-webhook-signature': '0'.repeat(64),
      },
      payload: samplePayload,
    });
    expect(badSig.statusCode).toBe(401);
  });

  it('accepts valid HMAC-signed batches with 202 and enforces stream backpressure with 503', async () => {
    const now = Date.now();
    const ok1 = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/wms/7/events',
      headers: {
        'x-webhook-timestamp': String(now),
        'x-webhook-signature': sign(samplePayload, now),
      },
      payload: samplePayload,
    });
    expect(ok1.statusCode).toBe(202);
    expect(ok1.json()).toMatchObject({ accepted: true, wms_connection_id: 7, accepted_count: 1 });

    // Second event pushes backlog to EVENT_STREAM_MAX_LAG (2)
    const ok2 = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/wms/7/events',
      headers: {
        'x-webhook-timestamp': String(now),
        'x-webhook-signature': sign(samplePayload, now),
      },
      payload: samplePayload,
    });
    expect(ok2.statusCode).toBe(202);

    // Third request triggers backpressure 503 + Retry-After header
    const backpressured = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/wms/7/events',
      headers: {
        'x-webhook-timestamp': String(now),
        'x-webhook-signature': sign(samplePayload, now),
      },
      payload: samplePayload,
    });
    expect(backpressured.statusCode).toBe(503);
    expect(backpressured.headers['retry-after']).toBe('10');
  });
});