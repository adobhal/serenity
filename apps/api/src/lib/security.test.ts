import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SEED_PROFILES } from '@whrep/contracts';
import { hashPassword, verifyPassword } from './password.js';
import { InMemoryRateLimiter } from './rate-limit.js';
import { assertProductionRedisUrl } from './redis-production.js';
import { InMemorySessionStore } from './sessions.js';
import { verifyPodFileBuffer } from './storage.js';
import { dateOnlyToEpochMs, getCurrentMonthRange, getTodayDateString } from './time.js';
import {
  assertWarehouseReadable,
  resolveWarehouseForWrite,
  type AuthContext,
} from '../middleware/auth.js';

function makeAuth(overrides: Partial<AuthContext>): AuthContext {
  return {
    authType: 'session',
    userId: 1,
    email: 'staff@warehouserepublic.com',
    firstName: 'Test',
    lastName: 'User',
    userType: 'staff',
    profileId: 1,
    profileName: 'Warehouse Operator',
    permissions: new Set(['inbounds.view']),
    warehouseScope: 'all',
    assignedWarehouses: [],
    customerId: null,
    customerName: null,
    ...overrides,
  };
}

describe('API security, auth, storage, and dynamic warehouse scoping', () => {
  it('hashes with Argon2id and verifies + flags rehash for legacy Django pbkdf2_sha256', async () => {
    const argonHash = await hashPassword('Warehouse#2026');
    expect(argonHash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(argonHash, 'Warehouse#2026')).toEqual({
      valid: true,
      needsRehash: false,
    });
    expect(await verifyPassword(argonHash, 'WrongPassword#1')).toEqual({
      valid: false,
      needsRehash: false,
    });

    // Simulate legacy Django pbkdf2_sha256 hash
    const salt = 'legacySalt123';
    const iterations = 10000;
    const derived = crypto.pbkdf2Sync('LegacyPass#99', salt, iterations, 32, 'sha256').toString('base64');
    const djangoHash = `pbkdf2_sha256$${iterations}$${salt}$${derived}`;
    expect(await verifyPassword(djangoHash, 'LegacyPass#99')).toEqual({
      valid: true,
      needsRehash: true,
    });
    expect(await verifyPassword(djangoHash, 'IncorrectPass#99')).toEqual({
      valid: false,
      needsRehash: false,
    });
  });

  it('validates POD magic bytes and rejects spoofed or empty files', () => {
    const pdfBuf = Buffer.from('%PDF-1.7\nhello world');
    const detectedPdf = verifyPodFileBuffer(pdfBuf);
    expect(detectedPdf.ext).toBe('pdf');
    expect(detectedPdf.contentType).toBe('application/pdf');
    expect(detectedPdf.sha256).toHaveLength(64);

    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    expect(verifyPodFileBuffer(pngBuf).ext).toBe('png');

    // Spoofed executable disguised as PDF
    expect(() => verifyPodFileBuffer(Buffer.from('<html><script>alert(1)</script></html>'))).toThrow();
    expect(() => verifyPodFileBuffer(Buffer.alloc(0))).toThrow();
  });

  it('creates, touches, and revokes sessions for a user with optional exclusion', async () => {
    const store = new InMemorySessionStore();
    const s1 = await store.create(42, 'staff');
    const s2 = await store.create(42, 'staff');
    const other = await store.create(99, 'customer');

    expect(await store.getAndTouch(s1.sessionId)).not.toBeNull();
    await store.revokeAllForUser(42, s1.sessionId);
    expect(await store.getAndTouch(s1.sessionId)).not.toBeNull();
    expect(await store.getAndTouch(s2.sessionId)).toBeNull();
    expect(await store.getAndTouch(other.sessionId)).not.toBeNull();

    await store.revokeAllForUser(42);
    expect(await store.getAndTouch(s1.sessionId)).toBeNull();
  });

  it('requires auth or TLS for any production REDIS_URL', () => {
    expect(() => assertProductionRedisUrl('redis://redis.internal:6379')).toThrow(/TLS.*authentication/i);
    expect(() => assertProductionRedisUrl('redis://localhost:6379')).toThrow(/TLS.*authentication/i);
    expect(() => assertProductionRedisUrl('rediss://redis.internal:6379')).not.toThrow();
    expect(() => assertProductionRedisUrl('redis://:secret@redis.internal:6379')).not.toThrow();
  });

  it('enforces dynamic warehouse scope without hardcoded names', () => {
    const restrictedSingle = makeAuth({
      warehouseScope: 'restricted',
      assignedWarehouses: [{ id: 101, name: 'Facility Alpha', code: 'ALP' }],
    });
    expect(() => assertWarehouseReadable(restrictedSingle, 101)).not.toThrow();
    expect(() => assertWarehouseReadable(restrictedSingle, 202)).toThrow();
    // Legacy NULL warehouse rows hidden from restricted staff
    expect(() => assertWarehouseReadable(restrictedSingle, null)).toThrow();

    // Auto-locks to single assigned warehouse on write, rejects other warehouse
    expect(resolveWarehouseForWrite(restrictedSingle, null, false)).toBe(101);
    expect(() => resolveWarehouseForWrite(restrictedSingle, 202, false)).toThrow();

    // Multi-warehouse restricted staff can pick among their assigned warehouses
    const restrictedMulti = makeAuth({
      warehouseScope: 'restricted',
      assignedWarehouses: [
        { id: 101, name: 'Facility Alpha', code: 'ALP' },
        { id: 202, name: 'Facility Beta', code: 'BET' },
      ],
    });
    expect(resolveWarehouseForWrite(restrictedMulti, 202, true)).toBe(202);
    expect(() => resolveWarehouseForWrite(restrictedMulti, 303, true)).toThrow();
  });

  it('enforces seed profile access matrix (allowed vs denied)', () => {
    const byName = new Map(SEED_PROFILES.map((p) => [p.name, new Set(p.permissions)]));

    // Warehouse Operator must NOT have billing or delete permissions
    const op = byName.get('Warehouse Operator')!;
    expect(op.has('inbounds.close')).toBe(true);
    expect(op.has('outbounds.ship')).toBe(true);
    expect(op.has('fba.receipts.manage')).toBe(true);
    expect(op.has('inbounds.delete')).toBe(false);
    expect(op.has('projects.view')).toBe(false);
    expect(op.has('invoices.push')).toBe(false);
    expect(op.has('users.view')).toBe(false);

    // Billing Specialist has billing + costs + Extensiv, no lock override, no user admin
    const billing = byName.get('Billing Specialist')!;
    expect(billing.has('projects.manage')).toBe(true);
    expect(billing.has('warehouses.view')).toBe(true);
    expect(billing.has('trucking.costs.view')).toBe(true);
    expect(billing.has('invoices.push')).toBe(true);
    expect(billing.has('extensiv.export')).toBe(true);
    expect(billing.has('billing.lock.override')).toBe(false);
    expect(billing.has('users.manage')).toBe(false);

    // Read-only Staff has no costs, no exports, no mutations
    const ro = byName.get('Read-only Staff')!;
    expect(ro.has('inbounds.view')).toBe(true);
    expect(ro.has('trucking.view')).toBe(true);
    expect(ro.has('trucking.costs.view')).toBe(false);
    expect(ro.has('inbounds.export')).toBe(false);
    expect(ro.has('outbounds.export')).toBe(false);
    expect(ro.has('inbounds.create')).toBe(false);

    // Customer Viewer has only portal read + POD download + account.self
    const cust = byName.get('Customer Viewer')!;
    expect(cust.has('portal.inbounds.view')).toBe(true);
    expect(cust.has('portal.outbounds.download')).toBe(true);
    expect(cust.has('inbounds.view')).toBe(false);
    expect(cust.has('invoices.view')).toBe(false);
  });

  it('enforces rate limits and computes business timezone dates accurately', async () => {
    const rl = new InMemoryRateLimiter();
    expect((await rl.consume('k1', 2, 60)).allowed).toBe(true);
    expect((await rl.consume('k1', 2, 60)).allowed).toBe(true);
    expect((await rl.consume('k1', 2, 60)).allowed).toBe(false);

    expect(getTodayDateString('America/Los_Angeles', new Date('2026-12-24T03:00:00Z'))).toBe(
      '2026-12-23',
    );
    expect(getCurrentMonthRange('America/Los_Angeles', new Date('2026-12-24T03:00:00Z'))).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
    const startMs = dateOnlyToEpochMs('2026-12-23', 'America/Los_Angeles', false);
    const endMs = dateOnlyToEpochMs('2026-12-23', 'America/Los_Angeles', true);
    expect(endMs - startMs).toBe(24 * 60 * 60 * 1000 - 1);
  });
});
