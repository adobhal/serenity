import type { FastifyInstance } from 'fastify';
import { and, count, desc, eq, ilike, inArray, or } from 'drizzle-orm';
import {
  createUserSchema,
  paginationQuerySchema,
  updateUserSchema,
} from '@whrep/contracts';
import {
  customers,
  profilePermissions,
  profiles,
  projects,
  userWarehouses,
  users,
  warehouses,
} from '@whrep/db';
import type { AppContext } from '../../context.js';
import { writeAuditLog } from '../../lib/audit.js';
import { Errors } from '../../lib/errors.js';
import { parsePositiveIntId } from '../../lib/params.js';
import { generateSecureToken, hashPassword } from '../../lib/password.js';
import { requireStaffPermissions } from '../../middleware/auth.js';
import { issuePasswordToken } from '../auth.js';
import { countActiveAccessAdmins } from './shared.js';

export async function registerAdminUserRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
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
    const id = parsePositiveIntId((request.params as { id: string }).id, 'user ID');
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
    const id = parsePositiveIntId((request.params as { id: string }).id, 'user ID');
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
    if (existing.userType === 'staff' && nextScope === 'restricted') {
      if (body.warehouse_ids !== undefined && body.warehouse_ids.length === 0) {
        throw Errors.badRequest('Restricted warehouse scope requires at least one assigned warehouse.');
      }
      if (body.warehouse_ids === undefined) {
        const existingWh = await ctx.db
          .select({ c: count() })
          .from(userWarehouses)
          .where(eq(userWarehouses.userId, id));
        if ((existingWh[0]?.c ?? 0) === 0) {
          throw Errors.badRequest('Restricted warehouse scope requires at least one assigned warehouse.');
        }
      }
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

      if (existing.userType === 'staff') {
        if (nextScope === 'all') {
          if (body.warehouse_scope !== undefined || body.warehouse_ids !== undefined) {
            await tx.delete(userWarehouses).where(eq(userWarehouses.userId, id));
          }
        } else if (body.warehouse_ids !== undefined) {
          await tx.delete(userWarehouses).where(eq(userWarehouses.userId, id));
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
    const id = parsePositiveIntId((request.params as { id: string }).id, 'user ID');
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
    const id = parsePositiveIntId((request.params as { id: string }).id, 'user ID');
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
    const id = parsePositiveIntId((request.params as { id: string }).id, 'user ID');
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

  app.delete('/users/:id', { preHandler: requireStaffPermissions('users.manage') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'user ID');
    if (request.auth!.userId === id) {
      throw Errors.forbidden('You cannot delete your own user account.');
    }

    const [existing] = await ctx.db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!existing) throw Errors.notFound('User not found.');

    if (existing.isActive) {
      const profilePerms = await ctx.db
        .select({ code: profilePermissions.permissionCode })
        .from(profilePermissions)
        .where(eq(profilePermissions.profileId, existing.profileId));
      const permSet = new Set(profilePerms.map((p) => p.code));
      if (permSet.has('users.manage') && permSet.has('access.profiles.manage')) {
        const remainingAdmins = await countActiveAccessAdmins(ctx, { excludeUserId: id });
        if (remainingAdmins < 1) {
          throw Errors.conflict(
            'Cannot delete the last active user who can manage users and profiles.',
          );
        }
      }
    }

    const [{ projectLeadCnt } = { projectLeadCnt: 0 }] = await ctx.db
      .select({ projectLeadCnt: count() })
      .from(projects)
      .where(eq(projects.leadUserId, id));
    if (projectLeadCnt > 0) {
      throw Errors.conflict('User is assigned as lead on billing projects and cannot be deleted.', {
        billing_projects_as_lead: projectLeadCnt,
      });
    }

    await ctx.sessionStore.revokeAllForUser(id);
    await ctx.db.delete(users).where(eq(users.id, id));

    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'user.deleted',
      targetType: 'user',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
      beforeState: {
        email: existing.email,
        user_type: existing.userType,
        profile_id: existing.profileId,
        customer_id: existing.customerId,
      },
    });

    return { ok: true };
  });

}
