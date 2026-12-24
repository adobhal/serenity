import crypto from 'node:crypto';
import type { Redis } from 'ioredis';

export const IDLE_TIMEOUT_SECONDS = 60 * 60; // 60 minutes sliding
export const ABSOLUTE_TIMEOUT_SECONDS = 12 * 60 * 60; // 12 hours absolute

export interface SessionData {
  sessionId: string;
  userId: number;
  userType: 'staff' | 'customer';
  csrfToken: string;
  createdAtMs: number;
  lastSeenAtMs: number;
}

export interface SessionStore {
  create(userId: number, userType: 'staff' | 'customer'): Promise<SessionData>;
  getAndTouch(sessionId: string): Promise<SessionData | null>;
  destroy(sessionId: string): Promise<void>;
  revokeAllForUser(userId: number): Promise<void>;
}

export class RedisSessionStore implements SessionStore {
  constructor(private readonly redis: Redis) {}

  private sessionKey(sessionId: string): string {
    return `whrep:sess:${sessionId}`;
  }

  private userSetKey(userId: number): string {
    return `whrep:user_sess:${userId}`;
  }

  async create(userId: number, userType: 'staff' | 'customer'): Promise<SessionData> {
    const now = Date.now();
    const session: SessionData = {
      sessionId: crypto.randomBytes(32).toString('base64url'),
      userId,
      userType,
      csrfToken: crypto.randomBytes(24).toString('base64url'),
      createdAtMs: now,
      lastSeenAtMs: now,
    };
    const pipe = this.redis.pipeline();
    pipe.set(this.sessionKey(session.sessionId), JSON.stringify(session), 'EX', IDLE_TIMEOUT_SECONDS);
    pipe.sadd(this.userSetKey(userId), session.sessionId);
    pipe.expire(this.userSetKey(userId), ABSOLUTE_TIMEOUT_SECONDS + 300);
    await pipe.exec();
    return session;
  }

  async getAndTouch(sessionId: string): Promise<SessionData | null> {
    const raw = await this.redis.get(this.sessionKey(sessionId));
    if (!raw) return null;
    const session = JSON.parse(raw) as SessionData;
    const now = Date.now();
    const remainingAbsoluteSec = Math.floor(
      (session.createdAtMs + ABSOLUTE_TIMEOUT_SECONDS * 1000 - now) / 1000,
    );
    if (remainingAbsoluteSec <= 0) {
      await this.destroy(sessionId);
      return null;
    }
    session.lastSeenAtMs = now;
    const nextTtl = Math.min(IDLE_TIMEOUT_SECONDS, remainingAbsoluteSec);
    await this.redis.set(this.sessionKey(sessionId), JSON.stringify(session), 'EX', nextTtl);
    return session;
  }

  async destroy(sessionId: string): Promise<void> {
    const raw = await this.redis.get(this.sessionKey(sessionId));
    const pipe = this.redis.pipeline();
    pipe.del(this.sessionKey(sessionId));
    if (raw) {
      try {
        const session = JSON.parse(raw) as SessionData;
        pipe.srem(this.userSetKey(session.userId), sessionId);
      } catch {
        // Ignore malformed payload
      }
    }
    await pipe.exec();
  }

  async revokeAllForUser(userId: number): Promise<void> {
    const ids = await this.redis.smembers(this.userSetKey(userId));
    const pipe = this.redis.pipeline();
    for (const id of ids) {
      pipe.del(this.sessionKey(id));
    }
    pipe.del(this.userSetKey(userId));
    await pipe.exec();
  }
}

export class InMemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, SessionData & { expiresAtMs: number }>();

  async create(userId: number, userType: 'staff' | 'customer'): Promise<SessionData> {
    const now = Date.now();
    const session: SessionData = {
      sessionId: crypto.randomBytes(32).toString('base64url'),
      userId,
      userType,
      csrfToken: crypto.randomBytes(24).toString('base64url'),
      createdAtMs: now,
      lastSeenAtMs: now,
    };
    this.sessions.set(session.sessionId, {
      ...session,
      expiresAtMs: now + IDLE_TIMEOUT_SECONDS * 1000,
    });
    return session;
  }

  async getAndTouch(sessionId: string): Promise<SessionData | null> {
    const entry = this.sessions.get(sessionId);
    if (!entry) return null;
    const now = Date.now();
    const absEnd = entry.createdAtMs + ABSOLUTE_TIMEOUT_SECONDS * 1000;
    if (now > entry.expiresAtMs || now > absEnd) {
      this.sessions.delete(sessionId);
      return null;
    }
    entry.lastSeenAtMs = now;
    entry.expiresAtMs = Math.min(now + IDLE_TIMEOUT_SECONDS * 1000, absEnd);
    return {
      sessionId: entry.sessionId,
      userId: entry.userId,
      userType: entry.userType,
      csrfToken: entry.csrfToken,
      createdAtMs: entry.createdAtMs,
      lastSeenAtMs: entry.lastSeenAtMs,
    };
  }

  async destroy(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }

  async revokeAllForUser(userId: number): Promise<void> {
    for (const [id, entry] of this.sessions.entries()) {
      if (entry.userId === userId) {
        this.sessions.delete(id);
      }
    }
  }
}

export function getSessionCookieName(secure: boolean): string {
  return secure ? '__Host-whrep_sid' : 'whrep_sid';
}
