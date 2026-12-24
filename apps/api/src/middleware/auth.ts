import type { FastifyReply, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { validateApiKeyPermissions, type PermissionCode, type UserType, type WarehouseScope } from '@whrep/contracts';
import type { Database } from '@whrep/db';
import {
  apiKeys,
  customers,
  profilePermissions,
  profiles,
  users,
} from '@whrep/db';
import { Errors } from '../lib/errors.js';
import { sha256Hex, timingSafeEqualStr } from '../lib/password.js';
import { loadStaffProfilePermissionCodes } from '../lib/staff-profile-permissions.js';
import { loadStaffWarehouseScope } from '../lib/staff-warehouse-scope.js';
import { getSessionCookieName, type SessionStore } from '../lib/sessions.js';

export interface AssignedWarehouse {
  id: number;
  name: string;
  code: string | null;
}

export interface AuthContext {
  authType: 'session' | 'api_key';
  sessionId?: string;
  csrfToken?: string;
  userId: number | null;
  apiKeyId?: number;
  email: string;
  firstName: string;
  lastName: string;
  userType: UserType;
  profileId: number | null;
  profileName: string;
  permissions: Set<string>;
  warehouseScope: WarehouseScope;
  assignedWarehouses: AssignedWarehouse[];
  customerId: number | null;
  customerName: string | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

export async function resolveAuthContext(
  request: FastifyRequest,
  db: Database,
  sessionStore: SessionStore,
  cookieSecure: boolean,
): Promise<AuthContext | null> {
  // 1. Check Bearer API Key (for machine-to-machine callers)
  const authHeader = request.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    const rawKey = authHeader.slice('Bearer '.length).trim();
    if (!rawKey) throw Errors.unauthorized('Invalid API key.');
    const keyHash = sha256Hex(rawKey);
    const [keyRow] = await db.select().from(apiKeys).where(eq(apiKeys.keyHash, keyHash)).limit(1);
    if (!keyRow || keyRow.revokedAt) {
      throw Errors.unauthorized('API key is invalid or revoked.');
    }
    if (keyRow.expiresAt && keyRow.expiresAt.getTime() < Date.now()) {
      throw Errors.unauthorized('API key has expired.');
    }
    await db
      .update(apiKeys)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiKeys.id, keyRow.id));

    const creatorPermissions = await loadStaffProfilePermissionCodes(db, keyRow.createdBy);
    if (!creatorPermissions) {
      throw Errors.unauthorized('API key creator is no longer an active staff user.');
    }
    const keyPermCheck = validateApiKeyPermissions(
      Array.from(creatorPermissions),
      keyRow.permissions,
    );
    if (!keyPermCheck.valid) {
      throw Errors.unauthorized('API key permissions are no longer valid.');
    }

    const { warehouseScope, assignedWarehouses } = await loadStaffWarehouseScope(db, keyRow.createdBy);

    return {
      authType: 'api_key',
      apiKeyId: keyRow.id,
      userId: null,
      email: `api-key:${keyRow.prefix}`,
      firstName: 'API',
      lastName: keyRow.name,
      userType: 'staff',
      profileId: null,
      profileName: 'Machine API Key',
      permissions: new Set(keyRow.permissions),
      warehouseScope,
      assignedWarehouses,
      customerId: null,
      customerName: null,
    };
  }

  // 2. Check Redis server-side session cookie
  const cookieName = getSessionCookieName(cookieSecure);
  const sessionId = request.cookies?.[cookieName];
  if (!sessionId) return null;

  const session = await sessionStore.getAndTouch(sessionId);
  if (!session) return null;

  const [user] = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
  if (!user || !user.isActive) {
    await sessionStore.destroy(sessionId);
    return null;
  }

  let customerName: string | null = null;
  if (user.userType === 'customer') {
    if (!user.customerId) {
      await sessionStore.destroy(sessionId);
      return null;
    }
    const [cust] = await db
      .select()
      .from(customers)
      .where(eq(customers.id, user.customerId))
      .limit(1);
    if (!cust || cust.status !== 'active') {
      await sessionStore.destroy(sessionId);
      return null;
    }
    customerName = cust.name;
  }

  const [profile] = await db
    .select()
    .from(profiles)
    .where(eq(profiles.id, user.profileId))
    .limit(1);
  if (!profile) return null;

  const permRows = await db
    .select({ code: profilePermissions.permissionCode })
    .from(profilePermissions)
    .where(eq(profilePermissions.profileId, user.profileId));

  const { warehouseScope, assignedWarehouses } =
    user.userType === 'staff'
      ? await loadStaffWarehouseScope(db, user.id)
      : { warehouseScope: 'all' as WarehouseScope, assignedWarehouses: [] as AssignedWarehouse[] };

  return {
    authType: 'session',
    sessionId: session.sessionId,
    csrfToken: session.csrfToken,
    userId: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    userType: user.userType as UserType,
    profileId: profile.id,
    profileName: profile.name,
    permissions: new Set(permRows.map((p) => p.code)),
    warehouseScope:
      user.userType === 'staff' ? warehouseScope : (user.warehouseScope as WarehouseScope),
    assignedWarehouses,
    customerId: user.customerId,
    customerName,
  };
}

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function verifyCsrfIfSession(request: FastifyRequest): void {
  if (!request.auth || request.auth.authType !== 'session') return;
  if (!MUTATION_METHODS.has(request.method.toUpperCase())) return;
  const headerToken = request.headers['x-csrf-token'];
  if (
    typeof headerToken !== 'string' ||
    !request.auth.csrfToken ||
    !timingSafeEqualStr(headerToken, request.auth.csrfToken)
  ) {
    throw Errors.forbidden('Invalid or missing CSRF token.');
  }
}

export function requireSignedIn() {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    if (!request.auth) throw Errors.unauthorized();
    verifyCsrfIfSession(request);
  };
}

export function requireStaffPermissions(...required: PermissionCode[]) {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    if (!request.auth) throw Errors.unauthorized();
    verifyCsrfIfSession(request);
    if (request.auth.userType !== 'staff') {
      throw Errors.forbidden('Staff access required.');
    }
    for (const perm of required) {
      if (!request.auth.permissions.has(perm)) {
        throw Errors.forbidden();
      }
    }
  };
}

export function requireAnyStaffPermission(...allowed: PermissionCode[]) {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    if (!request.auth) throw Errors.unauthorized();
    verifyCsrfIfSession(request);
    if (request.auth.userType !== 'staff') {
      throw Errors.forbidden('Staff access required.');
    }
    if (!allowed.some((perm) => request.auth!.permissions.has(perm))) {
      throw Errors.forbidden();
    }
  };
}

export function requirePortalPermissions(...required: PermissionCode[]) {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    if (!request.auth) throw Errors.unauthorized();
    verifyCsrfIfSession(request);
    if (request.auth.userType !== 'customer' || !request.auth.customerId) {
      throw Errors.forbidden('Customer portal access required.');
    }
    for (const perm of required) {
      if (!request.auth.permissions.has(perm)) {
        throw Errors.forbidden();
      }
    }
  };
}

/**
 * Dynamic warehouse scope helpers (Section 4.8 rule 6 & 8):
 * - Restricted staff see only assigned warehouse_ids (never legacy NULL rows).
 * - Out-of-scope record lookups return 404.
 * - On create/edit, restricted staff must target an assigned warehouse (locked when only 1).
 */
export function getAllowedWarehouseIds(auth: AuthContext): number[] | null {
  if (auth.warehouseScope === 'all') return null;
  return auth.assignedWarehouses.map((w) => w.id);
}

export function assertWarehouseReadable(auth: AuthContext, warehouseId: number | null): void {
  if (auth.warehouseScope === 'all') return;
  if (warehouseId === null) {
    throw Errors.notFound();
  }
  const allowed = auth.assignedWarehouses.some((w) => w.id === warehouseId);
  if (!allowed) {
    throw Errors.notFound();
  }
}

export function resolveWarehouseForWrite(
  auth: AuthContext,
  requestedWarehouseId: number | null | undefined,
  required = false,
): number | null {
  if (auth.warehouseScope === 'all') {
    if (required && !requestedWarehouseId) {
      throw Errors.badRequest('Warehouse is required.');
    }
    return requestedWarehouseId ?? null;
  }
  const allowedIds = auth.assignedWarehouses.map((w) => w.id);
  if (allowedIds.length === 0) {
    throw Errors.forbidden('Your account has no assigned warehouses.');
  }
  if (allowedIds.length === 1) {
    if (requestedWarehouseId != null && requestedWarehouseId !== allowedIds[0]) {
      throw Errors.forbidden('You can only create or modify records in your assigned warehouse.');
    }
    return allowedIds[0]!;
  }
  if (!requestedWarehouseId || !allowedIds.includes(requestedWarehouseId)) {
    throw Errors.forbidden('Warehouse must be one of your assigned warehouses.');
  }
  return requestedWarehouseId;
}
