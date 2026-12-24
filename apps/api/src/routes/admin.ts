import type { FastifyInstance } from 'fastify';
import { and, count, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import {
  cloneProfileSchema,
  createApiKeySchema,
  createProfileSchema,
  createUserSchema,
  paginationQuerySchema,
  updateProfileSchema,
  updateUserSchema,
  validateProfilePermissions,
  validateApiKeyPermissions,
} from '@whrep/contracts';
import {
  apiKeys,
  auditLogs,
  customers,
  jobRuns,
  permissions,
  profilePermissions,
  profiles,
  userWarehouses,
  users,
  warehouses,
} from '@whrep/db';
import type { AppContext } from '../context.js';
import { getScheduledQueue } from '../lib/scheduled-queue.js';
import { enqueueAsyncExportJob, shouldUseAsyncExport, type AsyncExportJobName } from '../lib/export-jobs.js';
import {
  assertExportJobAccess,
  assertSafeExportStorageKey,
  exportPermissionForJobName,
  safeExportFilename,
  sanitizeJobRunForAuth,
  scopeExportFiltersForAuth,
} from '../lib/export-scope.js';
import { writeAuditLog } from '../lib/audit.js';
import { Errors } from '../lib/errors.js';
import { generateSecureToken, hashPassword, sha256Hex } from '../lib/password.js';
import { requireStaffPermissions, verifyCsrfIfSession } from '../middleware/auth.js';
import { issuePasswordToken } from './auth.js';

/**
 * Counts active staff users whose profile currently grants BOTH `users.manage` and `access.profiles.manage`.
 */
async function countActiveAccessAdmins(
  ctx: AppContext,
  overrides?: {
    excludeUserId?: number;
    profileOverride?: { profileId: number; nextPermissions: readonly string[] };
  },
): Promise<number> {
  const activeUsers = await ctx.db
    .select({ id: users.id, profileId: users.profileId })
    .from(users)
    .where(and(eq(users.isActive, true), eq(users.userType, 'staff')));

  const allProfilePerms = await ctx.db.select().from(profilePermissions);
  const permsByProfile = new Map<number, Set<string>>();
  for (const row of allProfilePerms) {
    let set = permsByProfile.get(row.profileId);
    if (!set) {
      set = new Set<string>();
      permsByProfile.set(row.profileId, set);
    }
    set.add(row.permissionCode);
  }
  if (overrides?.profileOverride) {
    permsByProfile.set(
      overrides.profileOverride.profileId,
      new Set(overrides.profileOverride.nextPermissions),
    );
  }

  let total = 0;
  for (const u of activeUsers) {
    if (overrides?.excludeUserId && u.id === overrides.excludeUserId) continue;
    const set = permsByProfile.get(u.profileId);
    if (set?.has('users.manage') && set.has('access.profiles.manage')) {
      total += 1;
    }
  }
  return total;
}

export async function registerAdminRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // --- Staff User Lookup (for pickers like Project Lead) ---
  app.get('/users/lookup', { preHandler: requireStaffPermissions('users.lookup') }, async () => {
    const items = await ctx.db
      .select({
        id: users.id,
        first_name: users.firstName,
        last_name: users.lastName,
        email: users.email,
      })
      .from(users)
      .where(and(eq(users.userType, 'staff'), eq(users.isActive, true)))
      .orderBy(users.firstName, users.lastName);
    return {
      items: items.map((u) => ({
        ...u,
        full_name: `${u.first_name} ${u.last_name}`.trim(),
      })),
    };
  });

  // --- Users ---
  app.get('/users', { preHandler: requireStaffPermissions('users.view') }, async (request) => {
    const query = paginationQuerySchema.parse(request.query);
    const offset = (query.page - 1) * query.page_size;

    const whereClause = query.q
      ? or(
          ilike(users.email, `%${query.q}%`),
          ilike(users.firstName, `%${query.q}%`),
          ilike(users.lastName, `%${query.q}%`),
        )
      : undefined;

    const [{ total } = { total: 0 }] = await ctx.db
      .select({ total: count() })
      .from(users)
      .where(whereClause);

    const rows = await ctx.db
      .select({
        id: users.id,
        first_name: users.firstName,
        last_name: users.lastName,
        email: users.email,
        user_type: users.userType,
        profile_id: users.profileId,
        profile_name: profiles.name,
        customer_id: users.customerId,
        customer_name: customers.name,
        warehouse_scope: users.warehouseScope,
        is_active: users.isActive,
        last_login_at: users.lastLoginAt,
        created_at: users.createdAt,
      })
      .from(users)
      .innerJoin(profiles, eq(users.profileId, profiles.id))
      .leftJoin(customers, eq(users.customerId, customers.id))
      .where(whereClause)
      .orderBy(desc(users.id))
      .limit(query.page_size)
      .offset(offset);

    const userIds = rows.map((r) => r.id);
    const whMap = new Map<number, Array<{ id: number; name: string }>>();
    if (userIds.length > 0) {
      const links = await ctx.db
        .select({
          userId: userWarehouses.userId,
          id: warehouses.id,
          name: warehouses.name,
        })
        .from(userWarehouses)
        .innerJoin(warehouses, eq(userWarehouses.warehouseId, warehouses.id))
        .where(inArray(userWarehouses.userId, userIds));
      for (const l of links) {
        const arr = whMap.get(l.userId) ?? [];
        arr.push({ id: l.id, name: l.name });
        whMap.set(l.userId, arr);
      }
    }

    return {
      items: rows.map((r) => ({
        ...r,
        assigned_warehouses: whMap.get(r.id) ?? [],
      })),
      pagination: {
        page: query.page,
        page_size: query.page_size,
        total_items: total,
        total_pages: Math.ceil(total / query.page_size),
      },
      summary: {},
    };
  });

  app.get('/users/:id', { preHandler: requireStaffPermissions('users.view') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const [u] = await ctx.db
      .select({
        id: users.id,
        first_name: users.firstName,
        last_name: users.lastName,
        email: users.email,
        user_type: users.userType,
        profile_id: users.profileId,
        profile_name: profiles.name,
        customer_id: users.customerId,
        customer_name: customers.name,
        warehouse_scope: users.warehouseScope,
        is_active: users.isActive,
        last_login_at: users.lastLoginAt,
        created_at: users.createdAt,
      })
      .from(users)
      .innerJoin(profiles, eq(users.profileId, profiles.id))
      .leftJoin(customers, eq(users.customerId, customers.id))
      .where(eq(users.id, id))
      .limit(1);
    if (!u) throw Errors.notFound('User not found.');

    const assigned = await ctx.db
      .select({ id: warehouses.id, name: warehouses.name })
      .from(userWarehouses)
      .innerJoin(warehouses, eq(userWarehouses.warehouseId, warehouses.id))
      .where(eq(userWarehouses.userId, id));

    return { ...u, assigned_warehouses: assigned, warehouse_ids: assigned.map((w) => w.id) };
  });

  app.post('/users', { preHandler: requireStaffPermissions('users.manage') }, async (request, reply) => {
    const body = createUserSchema.parse(request.body);
    const email = body.email.toLowerCase();

    const [profile] = await ctx.db
      .select()
      .from(profiles)
      .where(eq(profiles.id, body.profile_id))
      .limit(1);
    if (!profile) throw Errors.badRequest('Selected profile does not exist.');
    if (profile.userType !== body.user_type) {
      throw Errors.badRequest(`Profile "${profile.name}" cannot be assigned to a ${body.user_type} user.`);
    }

    if (body.user_type === 'customer' && !body.customer_id) {
      throw Errors.badRequest('Customer users must be linked to a customer tenant.');
    }
    if (body.user_type === 'staff' && body.customer_id) {
      throw Errors.badRequest('Staff users cannot be linked to a customer tenant.');
    }
    if (body.user_type === 'staff' && body.warehouse_scope === 'restricted' && body.warehouse_ids.length === 0) {
      throw Errors.badRequest('Restricted warehouse scope requires at least one assigned warehouse.');
    }

    const [existing] = await ctx.db.select().from(users).where(eq(users.email, email)).limit(1);
    if (existing) throw Errors.conflict('A user with this email already exists.');

    // Random unguessable initial hash; user sets password via 72-hour invite email
    const unusableHash = await hashPassword(generateSecureToken(32));

    const created = await ctx.db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(users)
        .values({
          firstName: body.first_name,
          lastName: body.last_name,
          email,
          passwordHash: unusableHash,
          userType: body.user_type,
          profileId: body.profile_id,
          customerId: body.user_type === 'customer' ? body.customer_id! : null,
          warehouseScope: body.user_type === 'staff' ? body.warehouse_scope : 'all',
          isActive: body.is_active,
        })
        .returning();

      if (body.user_type === 'staff' && body.warehouse_scope === 'restricted') {
        for (const whId of body.warehouse_ids) {
          await tx.insert(userWarehouses).values({ userId: inserted!.id, warehouseId: whId });
        }
      }
      return inserted!;
    });

    await issuePasswordToken(ctx, created, 'invite');
    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'user.created',
      targetType: 'user',
      targetId: created.id,
      requestId: request.id,
      ipAddress: request.ip,
      afterState: {
        email: created.email,
        user_type: created.userType,
        profile_id: created.profileId,
        warehouse_scope: created.warehouseScope,
        warehouse_ids: body.warehouse_ids,
      },
    });

    return reply.status(201).send({
      id: created.id,
      email: created.email,
      first_name: created.firstName,
      last_name: created.lastName,
      user_type: created.userType,
      profile_id: created.profileId,
      warehouse_scope: created.warehouseScope,
      is_active: created.isActive,
    });
  });

  app.patch('/users/:id', { preHandler: requireStaffPermissions('users.manage') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const body = updateUserSchema.parse(request.body);

    const [existing] = await ctx.db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!existing) throw Errors.notFound('User not found.');

    const nextProfileId = body.profile_id ?? existing.profileId;
    const nextActive = body.is_active ?? existing.isActive;

    if (body.profile_id && body.profile_id !== existing.profileId) {
      const [nextProfile] = await ctx.db
        .select()
        .from(profiles)
        .where(eq(profiles.id, body.profile_id))
        .limit(1);
      if (!nextProfile) throw Errors.badRequest('Selected profile does not exist.');
      if (nextProfile.userType !== existing.userType) {
        throw Errors.badRequest(
          `Profile "${nextProfile.name}" cannot be assigned to a ${existing.userType} user.`,
        );
      }
    }

    // Last-admin guardrail (Section 4.2 rule 10)
    if (existing.isActive && (!nextActive || nextProfileId !== existing.profileId)) {
      const nextPerms = await ctx.db
        .select({ code: profilePermissions.permissionCode })
        .from(profilePermissions)
        .where(eq(profilePermissions.profileId, nextProfileId));
      const nextPermSet = new Set(nextPerms.map((p) => p.code));
      const willStillBeAdmin =
        nextActive && nextPermSet.has('users.manage') && nextPermSet.has('access.profiles.manage');
      if (!willStillBeAdmin) {
        const remainingAdmins = await countActiveAccessAdmins(ctx, { excludeUserId: id });
        if (remainingAdmins < 1) {
          throw Errors.conflict(
            'Cannot deactivate or re-profile the last active user who can manage users and profiles.',
          );
        }
      }
    }

    const nextScope = body.warehouse_scope ?? existing.warehouseScope;
    if (existing.userType === 'staff' && nextScope === 'restricted' && body.warehouse_ids && body.warehouse_ids.length === 0) {
      throw Errors.badRequest('Restricted warehouse scope requires at least one assigned warehouse.');
    }

    const updated = await ctx.db.transaction(async (tx) => {
      const [row] = await tx
        .update(users)
        .set({
          firstName: body.first_name ?? existing.firstName,
          lastName: body.last_name ?? existing.lastName,
          email: body.email ? body.email.toLowerCase() : existing.email,
          profileId: nextProfileId,
          warehouseScope: existing.userType === 'staff' ? nextScope : 'all',
          isActive: nextActive,
          updatedAt: new Date(),
        })
        .where(eq(users.id, id))
        .returning();

      if (existing.userType === 'staff' && (body.warehouse_scope !== undefined || body.warehouse_ids !== undefined)) {
        await tx.delete(userWarehouses).where(eq(userWarehouses.userId, id));
        if (nextScope === 'restricted' && body.warehouse_ids) {
          for (const whId of body.warehouse_ids) {
            await tx.insert(userWarehouses).values({ userId: id, warehouseId: whId });
          }
        }
      }
      return row!;
    });

    if (!nextActive) {
      await ctx.sessionStore.revokeAllForUser(id);
    }

    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'user.updated',
      targetType: 'user',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
      beforeState: {
        profile_id: existing.profileId,
        warehouse_scope: existing.warehouseScope,
        is_active: existing.isActive,
      },
      afterState: {
        profile_id: updated.profileId,
        warehouse_scope: updated.warehouseScope,
        is_active: updated.isActive,
      },
    });

    return {
      id: updated.id,
      first_name: updated.firstName,
      last_name: updated.lastName,
      email: updated.email,
      profile_id: updated.profileId,
      warehouse_scope: updated.warehouseScope,
      is_active: updated.isActive,
    };
  });

  app.post('/users/:id/invite', { preHandler: requireStaffPermissions('users.manage') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const [u] = await ctx.db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!u || !u.isActive) throw Errors.notFound('Active user not found.');
    await issuePasswordToken(ctx, u, 'invite');
    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'user.invite_sent',
      targetType: 'user',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
    });
    return { ok: true };
  });

  app.post('/users/:id/reset-password', { preHandler: requireStaffPermissions('users.manage') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const [u] = await ctx.db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!u || !u.isActive) throw Errors.notFound('Active user not found.');
    await issuePasswordToken(ctx, u, 'reset');
    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'user.reset_password_sent',
      targetType: 'user',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
    });
    return { ok: true };
  });

  app.post('/users/:id/revoke-sessions', { preHandler: requireStaffPermissions('users.manage') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    await ctx.sessionStore.revokeAllForUser(id);
    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'user.sessions_revoked',
      targetType: 'user',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
    });
    return { ok: true };
  });

  // --- Scoped Machine API Keys ---
  app.get('/api-keys', { preHandler: requireStaffPermissions('api_keys.manage') }, async () => {
    const items = await ctx.db
      .select({
        id: apiKeys.id,
        name: apiKeys.name,
        prefix: apiKeys.prefix,
        permissions: apiKeys.permissions,
        expires_at: apiKeys.expiresAt,
        revoked_at: apiKeys.revokedAt,
        last_used_at: apiKeys.lastUsedAt,
        created_at: apiKeys.createdAt,
      })
      .from(apiKeys)
      .orderBy(desc(apiKeys.id));
    return { items };
  });

  app.post('/api-keys', { preHandler: requireStaffPermissions('api_keys.manage') }, async (request, reply) => {
    const body = createApiKeySchema.parse(request.body);
    const keyPermCheck = validateApiKeyPermissions(
      Array.from(request.auth!.permissions),
      body.permissions,
    );
    if (!keyPermCheck.valid) throw Errors.badRequest(keyPermCheck.errors.join(' '), keyPermCheck.errors);

    const rawSecret = `whrep_live_${generateSecureToken(28)}`;
    const prefix = rawSecret.slice(0, 18);
    const keyHash = sha256Hex(rawSecret);

    const [created] = await ctx.db
      .insert(apiKeys)
      .values({
        name: body.name,
        prefix,
        keyHash,
        permissions: body.permissions,
        createdBy: request.auth!.userId,
        expiresAt: body.expires_at ? new Date(body.expires_at) : null,
      })
      .returning();

    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'api_key.created',
      targetType: 'api_key',
      targetId: created!.id,
      requestId: request.id,
      ipAddress: request.ip,
      afterState: { name: created!.name, prefix: created!.prefix, permissions: created!.permissions },
    });

    return reply.status(201).send({
      id: created!.id,
      name: created!.name,
      prefix: created!.prefix,
      permissions: created!.permissions,
      api_key: rawSecret, // Shown once only
    });
  });

  app.delete('/api-keys/:id', { preHandler: requireStaffPermissions('api_keys.manage') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const [existing] = await ctx.db.select().from(apiKeys).where(eq(apiKeys.id, id)).limit(1);
    if (!existing) throw Errors.notFound('API key not found.');
    await ctx.db.update(apiKeys).set({ revokedAt: new Date() }).where(eq(apiKeys.id, id));
    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'api_key.revoked',
      targetType: 'api_key',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
    });
    return { ok: true };
  });

  // --- Profiles & Permissions ---
  app.get('/permissions', { preHandler: requireStaffPermissions('access.profiles.view') }, async () => {
    const items = await ctx.db.select().from(permissions).orderBy(permissions.groupName, permissions.code);
    return { items };
  });

  app.get('/profiles', { preHandler: requireStaffPermissions('access.profiles.view') }, async () => {
    const rows = await ctx.db.select().from(profiles).orderBy(profiles.id);
    const allPerms = await ctx.db.select().from(profilePermissions);
    const userCounts = await ctx.db
      .select({ profileId: users.profileId, cnt: count() })
      .from(users)
      .groupBy(users.profileId);

    const permMap = new Map<number, string[]>();
    for (const p of allPerms) {
      const list = permMap.get(p.profileId) ?? [];
      list.push(p.permissionCode);
      permMap.set(p.profileId, list);
    }
    const countMap = new Map(userCounts.map((c) => [c.profileId, c.cnt]));

    return {
      items: rows.map((r) => ({
        id: r.id,
        name: r.name,
        user_type: r.userType,
        is_system: r.isSystem,
        user_count: countMap.get(r.id) ?? 0,
        permissions: (permMap.get(r.id) ?? []).sort(),
      })),
    };
  });

  app.get('/profiles/:id', { preHandler: requireStaffPermissions('access.profiles.view') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const [p] = await ctx.db.select().from(profiles).where(eq(profiles.id, id)).limit(1);
    if (!p) throw Errors.notFound('Profile not found.');
    const perms = await ctx.db
      .select({ code: profilePermissions.permissionCode })
      .from(profilePermissions)
      .where(eq(profilePermissions.profileId, id));
    const [{ cnt } = { cnt: 0 }] = await ctx.db
      .select({ cnt: count() })
      .from(users)
      .where(eq(users.profileId, id));
    return {
      id: p.id,
      name: p.name,
      user_type: p.userType,
      is_system: p.isSystem,
      user_count: cnt,
      permissions: perms.map((r) => r.code).sort(),
    };
  });

  app.post('/profiles', { preHandler: requireStaffPermissions('access.profiles.manage') }, async (request, reply) => {
    const body = createProfileSchema.parse(request.body);
    const permList = Array.from(new Set([...body.permissions, 'account.self']));
    const check = validateProfilePermissions(body.user_type, permList);
    if (!check.valid) throw Errors.badRequest(check.errors.join(' '), check.errors);

    const created = await ctx.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(profiles)
        .values({ name: body.name, userType: body.user_type, isSystem: false })
        .returning();
      for (const code of permList) {
        await tx.insert(profilePermissions).values({ profileId: row!.id, permissionCode: code });
      }
      return row!;
    });

    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'profile.created',
      targetType: 'profile',
      targetId: created.id,
      requestId: request.id,
      ipAddress: request.ip,
      afterState: { name: created.name, user_type: created.userType, permissions: permList },
    });

    return reply.status(201).send({
      id: created.id,
      name: created.name,
      user_type: created.userType,
      permissions: permList.sort(),
    });
  });

  app.patch('/profiles/:id', { preHandler: requireStaffPermissions('access.profiles.manage') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const body = updateProfileSchema.parse(request.body);

    const [existing] = await ctx.db.select().from(profiles).where(eq(profiles.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Profile not found.');

    const beforePerms = (
      await ctx.db
        .select({ code: profilePermissions.permissionCode })
        .from(profilePermissions)
        .where(eq(profilePermissions.profileId, id))
    ).map((p) => p.code);

    const nextPerms = body.permissions
      ? Array.from(new Set([...body.permissions, 'account.self']))
      : beforePerms;

    const check = validateProfilePermissions(existing.userType as 'staff' | 'customer', nextPerms);
    if (!check.valid) throw Errors.badRequest(check.errors.join(' '), check.errors);

    // Operations Admin must always retain user and profile management
    if (
      existing.name === 'Operations Admin' &&
      (!nextPerms.includes('users.manage') || !nextPerms.includes('access.profiles.manage'))
    ) {
      throw Errors.conflict('Operations Admin must retain users.manage and access.profiles.manage.');
    }

    // Last-admin guardrail on profile edits (Section 4.2 rule 10)
    const remainingAdmins = await countActiveAccessAdmins(ctx, {
      profileOverride: { profileId: id, nextPermissions: nextPerms },
    });
    if (remainingAdmins < 1) {
      throw Errors.conflict(
        'Removing user or profile management from this profile would leave zero active access administrators.',
      );
    }

    await ctx.db.transaction(async (tx) => {
      if (body.name && body.name !== existing.name) {
        await tx
          .update(profiles)
          .set({ name: body.name, updatedAt: new Date() })
          .where(eq(profiles.id, id));
      }
      if (body.permissions) {
        await tx.delete(profilePermissions).where(eq(profilePermissions.profileId, id));
        for (const code of nextPerms) {
          await tx.insert(profilePermissions).values({ profileId: id, permissionCode: code });
        }
      }
    });

    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'profile.updated',
      targetType: 'profile',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
      beforeState: { name: existing.name, permissions: beforePerms.sort() },
      afterState: { name: body.name ?? existing.name, permissions: nextPerms.sort() },
    });

    return {
      id,
      name: body.name ?? existing.name,
      user_type: existing.userType,
      permissions: nextPerms.sort(),
    };
  });

  app.post('/profiles/:id/clone', { preHandler: requireStaffPermissions('access.profiles.manage') }, async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const body = cloneProfileSchema.parse(request.body);
    const [source] = await ctx.db.select().from(profiles).where(eq(profiles.id, id)).limit(1);
    if (!source) throw Errors.notFound('Source profile not found.');

    const sourcePerms = (
      await ctx.db
        .select({ code: profilePermissions.permissionCode })
        .from(profilePermissions)
        .where(eq(profilePermissions.profileId, id))
    ).map((r) => r.code);

    const created = await ctx.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(profiles)
        .values({ name: body.name, userType: source.userType, isSystem: false })
        .returning();
      for (const code of sourcePerms) {
        await tx.insert(profilePermissions).values({ profileId: row!.id, permissionCode: code });
      }
      return row!;
    });

    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'profile.cloned',
      targetType: 'profile',
      targetId: created.id,
      requestId: request.id,
      ipAddress: request.ip,
      afterState: { source_profile_id: id, name: created.name },
    });

    return reply.status(201).send({
      id: created.id,
      name: created.name,
      user_type: created.userType,
      permissions: sourcePerms.sort(),
    });
  });

  app.delete('/profiles/:id', { preHandler: requireStaffPermissions('access.profiles.manage') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const [existing] = await ctx.db.select().from(profiles).where(eq(profiles.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Profile not found.');
    if (existing.isSystem) {
      throw Errors.conflict('System seed profiles cannot be deleted.');
    }
    const [{ cnt } = { cnt: 0 }] = await ctx.db
      .select({ cnt: count() })
      .from(users)
      .where(eq(users.profileId, id));
    if (cnt > 0) {
      throw Errors.conflict(`Profile is still assigned to ${cnt} user(s) and cannot be deleted.`);
    }
    await ctx.db.delete(profiles).where(eq(profiles.id, id));
    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'profile.deleted',
      targetType: 'profile',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
      beforeState: { name: existing.name },
    });
    return { ok: true };
  });

  // --- Audit Logs & Backup Job Status ---
  app.get('/audit-logs', { preHandler: requireStaffPermissions('audit.view') }, async (request) => {
    const raw = request.query as Record<string, string | undefined>;
    const query = paginationQuerySchema.parse(raw);
    const offset = (query.page - 1) * query.page_size;

    const conditions = [];
    if (raw.action) conditions.push(ilike(auditLogs.action, `%${raw.action}%`));
    if (raw.actor) conditions.push(ilike(auditLogs.actorEmail, `%${raw.actor}%`));
    if (raw.target_type) conditions.push(eq(auditLogs.targetType, raw.target_type));
    if (raw.target_id) conditions.push(eq(auditLogs.targetId, raw.target_id));
    if (raw.date_from) conditions.push(sql`${auditLogs.createdAt} >= ${raw.date_from}::timestamptz`);
    if (raw.date_to) conditions.push(sql`${auditLogs.createdAt} <= ${raw.date_to}::timestamptz`);

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const [{ total } = { total: 0 }] = await ctx.db
      .select({ total: count() })
      .from(auditLogs)
      .where(whereClause);

    const items = await ctx.db
      .select()
      .from(auditLogs)
      .where(whereClause)
      .orderBy(desc(auditLogs.createdAt))
      .limit(query.page_size)
      .offset(offset);

    return {
      items,
      pagination: {
        page: query.page,
        page_size: query.page_size,
        total_items: total,
        total_pages: Math.ceil(total / query.page_size),
      },
      summary: {},
    };
  });

  app.get('/jobs/backup/latest', { preHandler: requireStaffPermissions('audit.view') }, async () => {
    const [latest] = await ctx.db
      .select()
      .from(jobRuns)
      .where(eq(jobRuns.jobName, 'nightly_dropbox_backup'))
      .orderBy(desc(jobRuns.startedAt))
      .limit(1);
    return { latest: latest ?? null };
  });

  app.get('/jobs/runs', { preHandler: requireStaffPermissions('audit.view') }, async (request) => {
    if (!request.auth) throw Errors.unauthorized();
    const raw = request.query as Record<string, string | undefined>;
    const query = paginationQuerySchema.parse(raw);
    const offset = (query.page - 1) * query.page_size;
    const conditions = [];
    if (raw.job_name?.trim()) conditions.push(eq(jobRuns.jobName, raw.job_name.trim()));

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const [{ total } = { total: 0 }] = await ctx.db
      .select({ total: count() })
      .from(jobRuns)
      .where(whereClause);

    const items = await ctx.db
      .select()
      .from(jobRuns)
      .where(whereClause)
      .orderBy(desc(jobRuns.startedAt))
      .limit(query.page_size)
      .offset(offset);

    return {
      items: items.map((run) => sanitizeJobRunForAuth(request.auth!, run)),
      pagination: {
        page: query.page,
        page_size: query.page_size,
        total_items: total,
        total_pages: Math.ceil(total / query.page_size),
      },
    };
  });

  app.get('/jobs/runs/:id', { preHandler: requireStaffPermissions('audit.view') }, async (request) => {
    if (!request.auth) throw Errors.unauthorized();
    const id = Number((request.params as { id: string }).id);
    const [run] = await ctx.db.select().from(jobRuns).where(eq(jobRuns.id, id)).limit(1);
    if (!run) throw Errors.notFound('Job run not found.');
    return { run: sanitizeJobRunForAuth(request.auth, run) };
  });

  app.get('/jobs/runs/:id/download', async (request, reply) => {
    if (!request.auth) throw Errors.unauthorized();
    if (request.auth.userType !== 'staff') throw Errors.forbidden('Staff access required.');
    const id = Number((request.params as { id: string }).id);
    const [run] = await ctx.db.select().from(jobRuns).where(eq(jobRuns.id, id)).limit(1);
    if (!run) throw Errors.notFound('Job run not found.');
    if (run.status !== 'succeeded') throw Errors.badRequest('Export is not ready for download.');
    const storageKey = (run.details as { storage_key?: string }).storage_key;
    if (!storageKey) throw Errors.notFound('Export file not found for this job.');
    const exportPerm = exportPermissionForJobName(run.jobName);
    if (!exportPerm) {
      throw Errors.forbidden('This job run is not available for download.');
    }
    assertExportJobAccess(request.auth, run.jobName, run.details);

    assertSafeExportStorageKey(storageKey);
    const obj = await ctx.podStorage.getObject(storageKey);
    if (!obj) throw Errors.notFound('Export file missing in object storage.');
    const filename = safeExportFilename(
      String((run.details as { filename?: string }).filename ?? `export-${id}.csv`),
    );
    return reply
      .header('Content-Type', obj.contentType || 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .header('X-Content-Type-Options', 'nosniff')
      .send(obj.body);
  });

  app.post('/jobs/backup/trigger', { preHandler: requireStaffPermissions('audit.view') }, async (request, reply) => {
    if (!ctx.redis) throw Errors.badGateway('Job queue is unavailable.');
    const queue = getScheduledQueue(ctx.redis);
    await queue.add('nightly_dropbox_backup', { manual: true, requestedBy: request.auth!.userId });
    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'job.backup.triggered',
      targetType: 'job_run',
      targetId: null,
      requestId: request.id,
      ipAddress: request.ip,
    });
    return reply.status(202).send({ ok: true, message: 'Nightly backup job queued.' });
  });

  app.get('/integrations/health', { preHandler: requireStaffPermissions('audit.view') }, async () => {
    let bill: { ok: boolean; message: string; customer_count?: number } = {
      ok: false,
      message: 'Bill.com credentials not configured.',
    };
    try {
      const customers = await ctx.billClient.listCustomers(false);
      bill = { ok: true, message: 'Bill.com catalog reachable.', customer_count: customers.length };
    } catch {
      bill = {
        ok: false,
        message: 'Bill.com health check failed. See server logs for details.',
      };
    }

    const extensivProbe = await ctx.extensivClient.pingHealth();
    const extensiv = {
      ok: extensivProbe.ok,
      message: extensivProbe.ok
        ? extensivProbe.message
        : 'Extensiv health check failed. See server logs for details.',
    };
    return {
      bill_com: bill,
      extensiv,
      checked_at: new Date().toISOString(),
    };
  });

  app.post('/exports/:kind', async (request, reply) => {
    if (!request.auth) throw Errors.unauthorized();
    verifyCsrfIfSession(request);
    if (request.auth.userType !== 'staff') {
      throw Errors.forbidden('Staff access required.');
    }
    const kind = (request.params as { kind: string }).kind;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const rawFilters = (body.filters ?? body) as Record<string, unknown>;
    const forceAsync = body.async === true || body.async === '1';

    const jobMap: Record<string, { jobName: AsyncExportJobName; permission: string; filename: string }> = {
      inbounds: { jobName: 'async_export_inbounds', permission: 'inbounds.export', filename: 'inbounds-report.csv' },
      outbounds: { jobName: 'async_export_outbounds', permission: 'outbounds.export', filename: 'outbounds-report.csv' },
      extensiv: { jobName: 'async_export_extensiv', permission: 'extensiv.export', filename: 'extensiv-charges.csv' },
    };
    const spec = jobMap[kind];
    if (!spec) throw Errors.notFound('Unknown export type.');
    if (!request.auth.permissions.has(spec.permission)) throw Errors.forbidden();

    const rl = await ctx.rateLimiter.consume(
      `export-async:${request.auth.userId ?? request.auth.apiKeyId ?? request.ip}`,
      5,
      60,
    );
    if (!rl.allowed) throw Errors.tooManyRequests();

    const dateFrom = typeof rawFilters.date_from === 'string' ? rawFilters.date_from : undefined;
    const dateTo = typeof rawFilters.date_to === 'string' ? rawFilters.date_to : undefined;
    const useAsync =
      kind === 'extensiv' || shouldUseAsyncExport(dateFrom, dateTo, forceAsync);
    if (!useAsync) {
      throw Errors.badRequest(
        'Date range is within synchronous export limits. Use the direct CSV download or pass async=true.',
      );
    }
    if (!ctx.redis) throw Errors.badGateway('Export job queue is unavailable.');

    const filters =
      kind === 'extensiv'
        ? rawFilters
        : scopeExportFiltersForAuth(request.auth, rawFilters);

    const result = await enqueueAsyncExportJob(ctx.db, ctx.redis, {
      jobName: spec.jobName,
      requestedByUserId: request.auth.authType === 'session' ? request.auth.userId : null,
      requestedByApiKeyId: request.auth.authType === 'api_key' ? request.auth.apiKeyId : null,
      filters,
      filename: spec.filename,
    });

    return reply.status(202).send(result);
  });
}
