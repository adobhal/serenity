import crypto from 'node:crypto';
import type { FastifyReply } from 'fastify';
import type { Redis } from 'ioredis';
import type { SessionAuthSnapshot } from './auth-snapshot.js';
import type { AppSessionSurface } from './app-session-surface.js';

export const IDLE_TIMEOUT_SECONDS = 60 * 60; // 60 minutes sliding
export const ABSOLUTE_TIMEOUT_SECONDS = 12 * 60 * 60; // 12 hours absolute
const SESSION_TOUCH_MIN_INTERVAL_MS = 60_000;

export interface SessionData {
  sessionId: string;
  userId: number;
  userType: 'staff' | 'customer';
  csrfToken: string;
  createdAtMs: number;
  lastSeenAtMs: number;
  authSnapshot?: SessionAuthSnapshot;
}

export interface SessionStore {
  create(userId: number, userType: 'staff' | 'customer'): Promise<SessionData>;
  getAndTouch(sessionId: string): Promise<SessionData | null>;
  attachAuthSnapshot(sessionId: string, snapshot: SessionAuthSnapshot): Promise<void>;
  destroy(sessionId: string): Promise<void>;
  revokeAllForUser(userId: number, excludeSessionId?: string): Promise<void>;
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

  async attachAuthSnapshot(sessionId: string, snapshot: SessionAuthSnapshot): Promise<void> {
    const raw = await this.redis.get(this.sessionKey(sessionId));
    if (!raw) return;
    const session = JSON.parse(raw) as SessionData;
    session.authSnapshot = snapshot;
    const remainingAbsoluteSec = Math.floor(
      (session.createdAtMs + ABSOLUTE_TIMEOUT_SECONDS * 1000 - Date.now()) / 1000,
    );
    if (remainingAbsoluteSec <= 0) {
      await this.destroy(sessionId);
      return;
    }
    const ttl = Math.min(IDLE_TIMEOUT_SECONDS, remainingAbsoluteSec);
    await this.redis.set(this.sessionKey(sessionId), JSON.stringify(session), 'EX', ttl);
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
    const previousLastSeen = session.lastSeenAtMs;
    session.lastSeenAtMs = now;
    const nextTtl = Math.min(IDLE_TIMEOUT_SECONDS, remainingAbsoluteSec);
    if (now - previousLastSeen >= SESSION_TOUCH_MIN_INTERVAL_MS) {
      await this.redis.set(this.sessionKey(sessionId), JSON.stringify(session), 'EX', nextTtl);
    }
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

  async revokeAllForUser(userId: number, excludeSessionId?: string): Promise<void> {
    const ids = await this.redis.smembers(this.userSetKey(userId));
    const pipe = this.redis.pipeline();
    for (const id of ids) {
      if (excludeSessionId && id === excludeSessionId) continue;
      pipe.del(this.sessionKey(id));
      pipe.srem(this.userSetKey(userId), id);
    }
    if (!excludeSessionId) {
      pipe.del(this.userSetKey(userId));
    }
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

  async attachAuthSnapshot(sessionId: string, snapshot: SessionAuthSnapshot): Promise<void> {
    const entry = this.sessions.get(sessionId);
    if (entry) entry.authSnapshot = snapshot;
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
    return { ...entry };
  }

  async destroy(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }

  async revokeAllForUser(userId: number, excludeSessionId?: string): Promise<void> {
    for (const [id, entry] of this.sessions.entries()) {
      if (entry.userId === userId && id !== excludeSessionId) {
        this.sessions.delete(id);
      }
    }
  }
}

export function getSessionCookieName(
  secure: boolean,
  surface?: AppSessionSurface,
): string {
  if (secure) {
    return '__Host-whrep_sid';
  }
  if (surface === 'staff') return 'whrep_staff_sid';
  if (surface === 'portal') return 'whrep_portal_sid';
  return 'whrep_sid';
}

export function resolveSessionIdFromCookies(
  cookies: Record<string, string | undefined> | undefined,
  secure: boolean,
  surface?: AppSessionSurface,
): string | undefined {
  if (!cookies) return undefined;
  const primary = getSessionCookieName(secure, surface);
  if (cookies[primary]) return cookies[primary];
  if (!secure && !surface) {
    return cookies.whrep_staff_sid ?? cookies.whrep_portal_sid ?? cookies.whrep_sid;
  }
  if (!secure && surface) {
    return cookies.whrep_sid;
  }
  return undefined;
}

export function clearAllSessionCookies(reply: FastifyReply, secure: boolean): void {
  const names = secure
    ? ['__Host-whrep_sid']
    : ['whrep_sid', 'whrep_staff_sid', 'whrep_portal_sid'];
  for (const name of names) {
    reply.clearCookie(name, {
      path: '/',
      httpOnly: true,
      secure,
      sameSite: 'lax',
    });
  }
}

export function setSessionCookie(
  reply: FastifyReply,
  sessionId: string,
  secure: boolean,
  surface: AppSessionSurface,
): void {
  const name = getSessionCookieName(secure, secure ? undefined : surface);
  reply.setCookie(name, sessionId, {
    path: '/',
    httpOnly: true,
    secure,
    sameSite: 'lax',
    maxAge: 12 * 60 * 60,
  });
}