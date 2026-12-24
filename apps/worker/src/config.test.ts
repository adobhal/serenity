import { describe, expect, it } from 'vitest';
import { loadWorkerConfig } from './config.js';

describe('loadWorkerConfig', () => {
  it('provides local development defaults', () => {
    const cfg = loadWorkerConfig({ NODE_ENV: 'development' });
    expect(cfg.DATABASE_URL).toContain('localhost:5432');
    expect(cfg.REDIS_URL).toBe('redis://localhost:6379');
    expect(cfg.BACKUP_CRON).toBe('0 2 * * *');
    expect(cfg.ORPHAN_POD_CRON).toBe('0 3 * * 0');
    expect(cfg.EVENT_STREAM_BATCH_SIZE).toBe(200);
    expect(cfg.S3_FORCE_PATH_STYLE).toBe(true);
  });

  it('rejects missing or default dev credentials in production', () => {
    expect(() => loadWorkerConfig({ NODE_ENV: 'production' })).toThrow(
      /Missing or insecure production worker config/,
    );
    expect(() =>
      loadWorkerConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://prod/db',
        REDIS_URL: 'rediss://:prod-redis-secret@redis.prod.example:6379',
        S3_ACCESS_KEY_ID: 'minioadmin',
        S3_SECRET_ACCESS_KEY: 'real-secret',
      }),
    ).toThrow(/S3_ACCESS_KEY_ID/);
    expect(() =>
      loadWorkerConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://prod/db',
        REDIS_URL: 'redis://redis.prod.internal:6379',
        S3_ACCESS_KEY_ID: 'AKIAEXAMPLE',
        S3_SECRET_ACCESS_KEY: 'prod-secret-key',
      }),
    ).toThrow(/TLS.*authentication/i);
  });

  it('accepts valid production configuration', () => {
    const cfg = loadWorkerConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://prod/db',
      REDIS_URL: 'rediss://:prod-redis-secret@redis.prod.example:6379',
      S3_ACCESS_KEY_ID: 'AKIAEXAMPLE',
      S3_SECRET_ACCESS_KEY: 'prod-secret-key',
      S3_FORCE_PATH_STYLE: 'false',
      EVENT_STREAM_BATCH_SIZE: '500',
    });
    expect(cfg.S3_FORCE_PATH_STYLE).toBe(false);
    expect(cfg.EVENT_STREAM_BATCH_SIZE).toBe(500);
  });
});