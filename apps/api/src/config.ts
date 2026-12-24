import { z } from 'zod';
import { DEFAULT_BUSINESS_TIMEZONE } from '@whrep/contracts';
import { assertProductionRedisUrl } from './lib/redis-production.js';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  APP_TIMEZONE: z.string().default(DEFAULT_BUSINESS_TIMEZONE),
  API_HOST: z.string().default('0.0.0.0'),
  API_PORT: z.coerce.number().int().default(3001),
  STAFF_APP_URL: z.string().default('http://localhost:5173'),
  PORTAL_APP_URL: z.string().default('http://localhost:5174'),

  SESSION_SECRET: z.string().min(16).default('dev-only-session-secret-min-32-chars'),
  WMS_WEBHOOK_ENCRYPTION_KEY: z.string().optional().default(''),
  /** Fastify trustProxy hop count; use 1 behind a single reverse proxy in production. */
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),

  DATABASE_URL: z.string().default('postgres://whrep:whrep@localhost:5432/whrep'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
  /** Optional read-replica URL for read-mostly routes (falls back to primary when unset). */
  DATABASE_READ_URL: z.string().optional().default(''),
  DATABASE_READ_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
  REDIS_URL: z.string().default('redis://localhost:6379'),

  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default('whrep-pod'),
  S3_ACCESS_KEY_ID: z.string().default('minioadmin'),
  S3_SECRET_ACCESS_KEY: z.string().default('minioadmin'),
  S3_FORCE_PATH_STYLE: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),

  GOOGLE_CLIENT_ID: z.string().optional().default(''),
  GOOGLE_ALLOWED_DOMAIN: z.string().default('warehouserepublic.com'),

  EMAIL_PROVIDER: z.enum(['smtp', 'mailgun', 'noop']).default('smtp'),
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().int().default(1025),
  EMAIL_FROM: z.string().default('no-reply@warehouserepublic.com'),
  MAILGUN_API_KEY: z.string().optional().default(''),
  MAILGUN_DOMAIN: z.string().optional().default(''),
  PROSPECT_NOTIFY_EMAILS: z.string().default('ops@warehouserepublic.com'),

  BILL_API_V2_URL: z.string().default('https://api-sandbox.bill.com/api/v2'),
  BILL_API_V3_URL: z.string().default('https://gateway.stage.bill.com/connect/v3'),
  BILL_DEV_KEY: z.string().optional().default(''),
  BILL_USERNAME: z.string().optional().default(''),
  BILL_PASSWORD: z.string().optional().default(''),
  BILL_ORG_ID: z.string().optional().default(''),
  BILL_TRUCKING_ITEM_ID: z.string().optional().default(''),

  EXTENSIV_AUTH_URL: z.string().default('https://secure-wms.com'),
  EXTENSIV_API_URL: z.string().default('https://secure-wms.com'),
  EXTENSIV_ORG_KEY: z.string().optional().default(''),
  EXTENSIV_CLIENT_ID: z.string().optional().default(''),
  EXTENSIV_CLIENT_SECRET: z.string().optional().default(''),

  EVENT_STREAM_KEY: z.string().default('whrep:wms:events'),
  EVENT_STREAM_GROUP: z.string().default('whrep-billing-classifiers'),
  EVENT_STREAM_MAX_LAG: z.coerce.number().int().default(50000),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(env);
  if (parsed.NODE_ENV === 'production') {
    const missing: string[] = [];
    if (!env.SESSION_SECRET || env.SESSION_SECRET.startsWith('dev-only')) missing.push('SESSION_SECRET');
    if (!env.DATABASE_URL) missing.push('DATABASE_URL');
    if (!env.REDIS_URL) missing.push('REDIS_URL');
    if (!env.S3_ACCESS_KEY_ID || env.S3_ACCESS_KEY_ID === 'minioadmin') {
      missing.push('S3_ACCESS_KEY_ID');
    }
    if (!env.S3_SECRET_ACCESS_KEY || env.S3_SECRET_ACCESS_KEY === 'minioadmin') {
      missing.push('S3_SECRET_ACCESS_KEY');
    }
    if (!env.WMS_WEBHOOK_ENCRYPTION_KEY?.trim() || env.WMS_WEBHOOK_ENCRYPTION_KEY.trim().length < 16) {
      missing.push('WMS_WEBHOOK_ENCRYPTION_KEY (min 16 chars)');
    }
    if (missing.length > 0) {
      throw new Error(`Missing required production secrets: ${missing.join(', ')}`);
    }
    assertProductionRedisUrl(parsed.REDIS_URL);
  }
  return parsed;
}
