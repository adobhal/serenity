import type { Redis } from 'ioredis';
import type { Database, DatabasePool } from '@whrep/db';
import type { EventStreamAdapter } from '@whrep/events';
import type { AppConfig } from './config.js';
import type { BillClient } from './lib/bill-client.js';
import type { EmailSender } from './lib/email.js';
import type { ExtensivClient } from './lib/extensiv-client.js';
import type { GoogleTokenVerifier } from './lib/google-auth.js';
import type { RateLimiter } from './lib/rate-limit.js';
import type { SessionStore } from './lib/sessions.js';
import type { PodStorage } from './lib/storage.js';

export interface AppContext {
  config: AppConfig;
  db: Database;
  /** Read-only queries (replica when `DATABASE_READ_URL` is configured). */
  readDb: Database;
  pool: DatabasePool;
  redis: Redis | null;
  sessionStore: SessionStore;
  rateLimiter: RateLimiter;
  emailSender: EmailSender;
  googleVerifier: GoogleTokenVerifier;
  podStorage: PodStorage;
  billClient: BillClient;
  extensivClient: ExtensivClient;
  eventStream: EventStreamAdapter;
}
