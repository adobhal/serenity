import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { SEED_PROFILES } from '@whrep/contracts';
import {
  customers,
  profilePermissions,
  profiles,
  users,
  userWarehouses,
  warehouses,
} from '@whrep/db';
import { InMemoryEventStreamAdapter } from '@whrep/events';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import type { AppContext } from '../context.js';
import { InMemoryBillClient } from '../lib/bill-client.js';
import { InMemoryEmailSender } from '../lib/email.js';
import { DefaultGoogleTokenVerifier } from '../lib/google-auth.js';
import { hashPassword } from '../lib/password.js';
import { InMemoryRateLimiter } from '../lib/rate-limit.js';
import { InMemorySessionStore } from '../lib/sessions.js';
import { InMemoryPodStorage } from '../lib/storage.js';

interface MockUserRecord {
  id: number;
  email: string;
  passwordHash?: string;
  firstName: string;
  lastName: string;
  userType: 'staff' | 'customer';
  profileId: number;
  warehouseScope: 'all' | 'restricted';
  customerId: number | null;
  isActive: boolean;
  updatedAt: Date;
}

const mockUsers: MockUserRecord[] = [
  {
    id: 1,
    email: 'admin@whrep.test',
    firstName: 'Ops',
    lastName: 'Admin',
    userType: 'staff',
    profileId: 1,
    warehouseScope: 'all',
    customerId: null,
    isActive: true,
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  },
  {
    id: 2,
    email: 'operator@whrep.test',
    firstName: 'Floor',
    lastName: 'Operator',
    userType: 'staff',
    profileId: 2,
    warehouseScope: 'restricted',
    customerId: null,
    isActive: true,
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  },
  {
    id: 3,
    email: 'billing@whrep.test',
    firstName: 'Billing',
    lastName: 'Lead',
    userType: 'staff',
    profileId: 3,
    warehouseScope: 'all',
    customerId: null,
    isActive: true,
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  },
  {
    id: 4,
    email: 'sales@whrep.test',
    firstName: 'Sales',
    lastName: 'Rep',
    userType: 'staff',
    profileId: 4,
    warehouseScope: 'all',
    customerId: null,
    isActive: true,
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  },
  {
    id: 5,
    email: 'buyer@acme.test',
    firstName: 'Portal',
    lastName: 'User',
    userType: 'customer',
    profileId: 5,
    warehouseScope: 'all',
    customerId: 100,
    isActive: true,
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  },
];

const mockProfiles = SEED_PROFILES.map((p, idx) => ({
  id: idx + 1,
  name: p.name,
  permissions: p.permissions,
}));

function createMockDb() {
  let activeUserId = 1;

  function makeQuery(table: unknown) {
    const chain = {
      where() {
        return chain;
      },
      limit() {
        return chain;
      },
      then(resolve: (value: unknown[]) => unknown) {
        if (table === users) {
          const u = mockUsers.find((m) => m.id === activeUserId);
          return Promise.resolve(resolve(u ? [u] : []));
        }
        if (table === customers) {
          return Promise.resolve(resolve([{ id: 100, name: 'Acme Co', status: 'active' }]));
        }
        if (table === profiles) {
          const u = mockUsers.find((m) => m.id === activeUserId);
          const p = mockProfiles.find((m) => m.id === u?.profileId);
          return Promise.resolve(resolve(p ? [{ id: p.id, name: p.name }] : []));
        }
        if (table === profilePermissions) {
          const u = mockUsers.find((m) => m.id === activeUserId);
          const p = mockProfiles.find((m) => m.id === u?.profileId);
          return Promise.resolve(resolve((p?.permissions ?? []).map((code) => ({ code }))));
        }
        if (table === userWarehouses) {
          return Promise.resolve(resolve([{ warehouseId: 10 }]));
        }
        if (table === warehouses) {
          return Promise.resolve(resolve([{ id: 10, name: 'Facility Alpha', code: 'FA1' }]));
        }
        return Promise.resolve(resolve([]));
      },
    };
    return chain;
  }

  return {
    setActiveUserId(id: number) {
      activeUserId = id;
    },
    db: {
      select() {
        return {
          from(table: unknown) {
            return makeQuery(table);
          },
        };
      },
      insert() {
        return {
          values() {
            return Promise.resolve([]);
          },
        };
      },
      update() {
        return {
          set() {
            return {
              where() {
                return Promise.resolve([]);
              },
            };
          },
        };
      },
    },
  };
}

describe('Fastify HTTP API — Auth, CSRF, RBAC across 5 seed profiles, Portal Isolation & OpenAPI', () => {
  let app: FastifyInstance;
  const sessionStore = new InMemorySessionStore();
  const mockDb = createMockDb();

  beforeAll(async () => {
    const testHash = await hashPassword('ValidPass#2026');
    for (const u of mockUsers) {
      u.passwordHash = testHash;
    }
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const ctx: AppContext = {
      config,
      db: mockDb.db as unknown as AppContext['db'],
      readDb: mockDb.db as unknown as AppContext['readDb'],
      pool: { query: async () => ({ rows: [{ ok: 1 }] }) } as unknown as AppContext['pool'],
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
  });

  async function sessionFor(userId: number) {
    mockDb.setActiveUserId(userId);
    const user = mockUsers.find((u) => u.id === userId)!;
    const sess = await sessionStore.create(userId, user.userType);
    return {
      cookie: `whrep_sid=${sess.sessionId}`,
      csrf: sess.csrfToken,
    };
  }

  it('serves health liveness and valid OpenAPI 3.1 document', async () => {
    const live = await app.inject({ method: 'GET', url: '/api/v1/health/live' });
    expect(live.statusCode).toBe(200);
    expect(live.json().status).toBe('ok');

    const openapi = await app.inject({ method: 'GET', url: '/api/v1/openapi.json' });
    expect(openapi.statusCode).toBe(200);
    const doc = openapi.json();
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toBe('Warehouse Republic Operations Platform API');
    expect(Object.keys(doc.paths).length).toBeGreaterThan(20);
    expect(Object.keys(doc.components?.schemas ?? {}).length).toBeGreaterThan(5);
  });

  it('returns 401 when unauthenticated on protected routes', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/auth/me' });
    expect(res.statusCode).toBe(401);
  });

  it('enforces CSRF header on mutating session requests', async () => {
    const { cookie } = await sessionFor(1);
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/warehouses',
      headers: { cookie },
      payload: { name: 'Facility Beta' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().message).toContain('CSRF');
  });

  it('enforces RBAC permissions across all 5 seed profiles & portal tenant isolation', async () => {
    // 1. Operations Admin sees full permissions & landingPath
    const admin = await sessionFor(1);
    const adminMe = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: admin.cookie },
    });
    expect(adminMe.statusCode).toBe(200);
    expect(adminMe.json().profile.name).toBe('Operations Admin');
    expect(adminMe.json().permissions).toContain('users.manage');
    // Staff user cannot access customer portal endpoint
    const staffOnPortal = await app.inject({
      method: 'GET',
      url: '/api/v1/portal/inbounds',
      headers: { cookie: admin.cookie },
    });
    expect(staffOnPortal.statusCode).toBe(403);

    // 2. Warehouse Operator: restricted warehouse scope, denied billing/admin routes
    const operator = await sessionFor(2);
    const opMe = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: operator.cookie },
    });
    expect(opMe.statusCode).toBe(200);
    expect(opMe.json().warehouse_scope).toBe('restricted');
    expect(opMe.json().assigned_warehouses).toEqual([
      { id: 10, name: 'Facility Alpha', code: 'FA1' },
    ]);

    const opInvoices = await app.inject({
      method: 'GET',
      url: '/api/v1/invoices',
      headers: { cookie: operator.cookie },
    });
    expect(opInvoices.statusCode).toBe(403);

    const opUsers = await app.inject({
      method: 'GET',
      url: '/api/v1/users',
      headers: { cookie: operator.cookie },
    });
    expect(opUsers.statusCode).toBe(403);

    // 3. Billing Specialist: denied users.manage and warehouses.manage (even with valid CSRF)
    const billing = await sessionFor(3);
    const billingUsers = await app.inject({
      method: 'GET',
      url: '/api/v1/users',
      headers: { cookie: billing.cookie },
    });
    expect(billingUsers.statusCode).toBe(403);

    const billingCreateWarehouse = await app.inject({
      method: 'POST',
      url: '/api/v1/warehouses',
      headers: { cookie: billing.cookie, 'x-csrf-token': billing.csrf },
      payload: { name: 'Facility Gamma' },
    });
    expect(billingCreateWarehouse.statusCode).toBe(403);

    // 4. Read-only Staff: denied mutating endpoints even with valid CSRF token
    const readonly = await sessionFor(4);
    const readonlyCreateInbound = await app.inject({
      method: 'POST',
      url: '/api/v1/inbounds',
      headers: { cookie: readonly.cookie, 'x-csrf-token': readonly.csrf },
      payload: {},
    });
    expect(readonlyCreateInbound.statusCode).toBe(403);

    const readonlyUsers = await app.inject({
      method: 'GET',
      url: '/api/v1/users',
      headers: { cookie: readonly.cookie },
    });
    expect(readonlyUsers.statusCode).toBe(403);

    // 5. Customer Portal user: isolated from all staff endpoints
    const portal = await sessionFor(5);
    const portalMe = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: portal.cookie },
    });
    expect(portalMe.statusCode).toBe(200);
    expect(portalMe.json().user.user_type).toBe('customer');
    expect(portalMe.json().tenant).toEqual({ id: 100, name: 'Acme Co' });
    expect(portalMe.json().landing_path).toBe('/inbounds');

    const portalOnStaffInbounds = await app.inject({
      method: 'GET',
      url: '/api/v1/inbounds',
      headers: { cookie: portal.cookie },
    });
    expect(portalOnStaffInbounds.statusCode).toBe(403);

    const portalOnStaffInvoices = await app.inject({
      method: 'GET',
      url: '/api/v1/invoices',
      headers: { cookie: portal.cookie },
    });
    expect(portalOnStaffInvoices.statusCode).toBe(403);
  });

  it('returns empty operations summary for customer sessions', async () => {
    const portal = await sessionFor(5);
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/operations/summary',
      headers: { cookie: portal.cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().items).toEqual([]);
  });

  it('returns operations summary items for staff with permissions', async () => {
    const admin = await sessionFor(1);
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/operations/summary',
      headers: { cookie: admin.cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body.items)).toBe(true);
    expect(body.items.length).toBeGreaterThan(0);
    for (const item of body.items) {
      expect(item).toMatchObject({
        key: expect.any(String),
        label: expect.any(String),
        value: expect.any(Number),
        href: expect.stringMatching(/^\//),
      });
    }
  });

  it('verifies password before surface check and prevents body.app_surface from overriding X-App-Surface', async () => {
    mockDb.setActiveUserId(1); // staff admin

    // Wrong password on portal surface must return 401 (no staff vs customer enumeration)
    const wrongPass = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'x-app-surface': 'portal' },
      payload: { email: 'admin@whrep.test', password: 'WrongPassword#99' },
    });
    expect(wrongPass.statusCode).toBe(401);

    // Valid password on portal host cannot spoof body.app_surface='staff'
    const spoofed = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'x-app-surface': 'portal' },
      payload: { email: 'admin@whrep.test', password: 'ValidPass#2026', app_surface: 'staff' },
    });
    expect(spoofed.statusCode).toBe(403);

    // Valid password for staff on portal host is rejected
    const wrongSurface = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'x-app-surface': 'portal' },
      payload: { email: 'admin@whrep.test', password: 'ValidPass#2026' },
    });
    expect(wrongSurface.statusCode).toBe(403);

    // Valid password for staff on staff host succeeds
    const validStaff = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'x-app-surface': 'staff' },
      payload: { email: 'admin@whrep.test', password: 'ValidPass#2026' },
    });
    expect(validStaff.statusCode).toBe(200);
    expect(validStaff.json().user_type).toBe('staff');
  });
});
