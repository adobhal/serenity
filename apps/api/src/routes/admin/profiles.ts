import type { FastifyInstance } from 'fastify';
import { count, eq } from 'drizzle-orm';
import {
  cloneProfileSchema,
  createProfileSchema,
  updateProfileSchema,
  validateProfilePermissions,
} from '@whrep/contracts';
import { permissions, profilePermissions, profiles, users } from '@whrep/db';
import type { AppContext } from '../../context.js';
import { writeAuditLog } from '../../lib/audit.js';
import { Errors } from '../../lib/errors.js';
import { parsePositiveIntId } from '../../lib/params.js';
import { requireAnyStaffPermission, requireStaffPermissions } from '../../middleware/auth.js';
import { countActiveAccessAdmins } from './shared.js';

export async function registerAdminProfileRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // --- Profiles & Permissions ---
  app.get('/permissions', { preHandler: requireStaffPermissions('access.profiles.view') }, async () => {
    const items = await ctx.db.select().from(permissions).orderBy(permissions.groupName, permissions.code);
    return { items };
  });

  app.get(
    '/profiles',
    { preHandler: requireAnyStaffPermission('access.profiles.view', 'users.manage') },
    async () => {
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
    const id = parsePositiveIntId((request.params as { id: string }).id, 'profile ID');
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
    const id = parsePositiveIntId((request.params as { id: string }).id, 'profile ID');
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
      const nameChanged = Boolean(body.name && body.name !== existing.name);
      if (nameChanged) {
        await tx
          .update(profiles)
          .set({ name: body.name!, updatedAt: new Date() })
          .where(eq(profiles.id, id));
      }
      if (body.permissions) {
        await tx.delete(profilePermissions).where(eq(profilePermissions.profileId, id));
        for (const code of nextPerms) {
          await tx.insert(profilePermissions).values({ profileId: id, permissionCode: code });
        }
      }
      if (body.permissions || nameChanged) {
        await tx
          .update(users)
          .set({ updatedAt: new Date() })
          .where(eq(users.profileId, id));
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
    const id = parsePositiveIntId((request.params as { id: string }).id, 'profile ID');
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
    const id = parsePositiveIntId((request.params as { id: string }).id, 'profile ID');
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

}
