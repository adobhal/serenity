import { z } from 'zod';
import { DEFAULT_BUSINESS_TIMEZONE } from '@whrep/contracts';
import { assertProductionRedisUrl } from './lib/redis-production.js';

const workerEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  APP_TIMEZONE: z.string().default(DEFAULT_BUSINESS_TIMEZONE),

  DATABASE_URL: z.string().default('postgres://whrep:whrep@localhost:5432/whrep'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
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

  BACKUP_CRON: z.string().default('0 2 * * *'),
  ORPHAN_POD_CRON: z.string().default('0 3 * * 0'),
  JOB_ALERT_WEBHOOK_URL: z.string().optional().default(''),

  DROPBOX_APP_KEY: z.string().optional().default(''),
  DROPBOX_APP_SECRET: z.string().optional().default(''),
  DROPBOX_REFRESH_TOKEN: z.string().optional().default(''),
  DROPBOX_INBOUND_PATH: z.string().default('/whrep-inbound/inbounds.csv'),
  DROPBOX_OUTBOUND_PATH: z.string().default('/whrep-inbound/outbounds.csv'),

  EXTENSIV_AUTH_URL: z.string().default('https://secure-wms.com'),
  EXTENSIV_API_URL: z.string().default('https://secure-wms.com'),
  EXTENSIV_ORG_KEY: z.string().optional().default(''),
  EXTENSIV_CLIENT_ID: z.string().optional().default(''),
  EXTENSIV_CLIENT_SECRET: z.string().optional().default(''),

  EVENT_STREAM_KEY: z.string().default('whrep:wms:events'),
  EVENT_STREAM_GROUP: z.string().default('whrep-billing-classifiers'),
  EVENT_STREAM_BATCH_SIZE: z.coerce.number().int().min(1).max(2000).default(200),
});

export type WorkerConfig = z.infer<typeof workerEnvSchema>;

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = workerEnvSchema.parse(env);
  if (parsed.NODE_ENV === 'production') {
    const missing: string[] = [];
    if (!env.DATABASE_URL) missing.push('DATABASE_URL');
    if (!env.REDIS_URL) missing.push('REDIS_URL');
    if (!env.S3_ACCESS_KEY_ID || env.S3_ACCESS_KEY_ID === 'minioadmin') {
      missing.push('S3_ACCESS_KEY_ID');
    }
    if (!env.S3_SECRET_ACCESS_KEY || env.S3_SECRET_ACCESS_KEY === 'minioadmin') {
      missing.push('S3_SECRET_ACCESS_KEY');
    }
    if (missing.length > 0) {
      throw new Error(`Missing or insecure production worker config: ${missing.join(', ')}`);
    }
    assertProductionRedisUrl(parsed.REDIS_URL);
  }
  return parsed;
}