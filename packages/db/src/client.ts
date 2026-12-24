import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

export type Database = ReturnType<typeof createDb>['db'];
export type DatabasePool = pg.Pool;

export interface CreateDbOptions {
  /** Primary pool size (default 20). */
  poolMax?: number;
  /** Optional read-replica URL; when set, `readDb` uses a dedicated pool. */
  readUrl?: string;
  readPoolMax?: number;
}

export function createDb(connectionString: string, options: CreateDbOptions = {}) {
  const poolMax = options.poolMax ?? 20;
  const pool = new pg.Pool({
    connectionString,
    max: poolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  const db = drizzle(pool, { schema });

  const readUrl = options.readUrl?.trim();
  let readPool: pg.Pool | null = null;
  if (readUrl && readUrl !== connectionString) {
    readPool = new pg.Pool({
      connectionString: readUrl,
      max: options.readPoolMax ?? poolMax,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
  }
  const readDb = readPool ? drizzle(readPool, { schema }) : db;

  return { db, pool, readDb, readPool };
}