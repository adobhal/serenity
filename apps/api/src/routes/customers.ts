import type { FastifyInstance } from 'fastify';
import { and, count, eq, ilike } from 'drizzle-orm';
import {
  createCustomerSchema,
  createPortalUserSchema,
  paginationQuerySchema,
  updateCustomerSchema,
  updatePortalUserSchema,
} from '@whrep/contracts';
import {
  appointments,
  customers,
  fbaRemovals,
  invoices,
  outbounds,
  profiles,
  projects,
  trucking,
  users,
} from '@whrep/db';
import type { AppContext } from '../context.js';
import { writeAuditLog } from '../lib/audit.js';
import { Errors } from '../lib/errors.js';
import { generateSecureToken, hashPassword } from '../lib/password.js';
import { requireAnyStaffPermission, requireStaffPermissions } from '../middleware/auth.js';
import { issuePasswordToken } from './auth.js';

async function getCustomerReferenceCounts(
  ctx: AppContext,
  customerId: number,
  billCustomerId: string | null,
) {
  const [inb, outb, fba] = await Promise.all([
    ctx.db.select({ c: count() }).from(appointments).where(eq(appointments.customerId, customerId)),
    ctx.db.select({ c: count() }).from(outbounds).where(eq(outbounds.customerId, customerId)),
    ctx.db.select({ c: count() }).from(fbaRemovals).where(eq(fbaRemovals.customerId, customerId)),
  ]);

  let projCount = 0;
  let trkCount = 0;
  let invCount = 0;
  if (billCustomerId) {
    const [proj, trk, inv] = await Promise.all([
      ctx.db.select({ c: count() }).from(projects).where(eq(projects.billCustomerId, billCustomerId)),
      ctx.db.select({ c: count() }).from(trucking).where(eq(trucking.billCustomerId, billCustomerId)),
      ctx.db.select({ c: count() }).from(invoices).where(eq(invoices.billCustomerId, billCustomerId)),
    ]);
    projCount = proj[0]!.c;
    trkCount = trk[0]!.c;
    invCount = inv[0]!.c;
  }

  return {
    inbounds: inb[0]!.c,
    outbounds: outb[0]!.c,
    fba_removals: fba[0]!.c,
    projects: projCount,
    trucking: trkCount,
    invoices: invCount,
  };
}

export async function registerCustomerRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get(
    '/customers',
    { preHandler: requireAnyStaffPermission('customers.view', 'customers.lookup') },
    async (request) => {
      const raw = request.query as Record<string, string | undefined>;
      const query = paginationQuerySchema.parse(raw);
      const statusFilter = raw.status ?? 'active';
      const offset = (query.page - 1) * query.page_size;

      const conditions = [];
      if (statusFilter === 'active' || statusFilter === 'inactive') {
        conditions.push(eq(customers.status, statusFilter));
      }
      if (query.q) {
        conditions.push(ilike(customers.name, `%${query.q}%`));
      }
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

      const [{ total } = { total: 0 }] = await ctx.readDb
        .select({ total: count() })
        .from(customers)
        .where(whereClause);

      const rows = await ctx.readDb
        .select()
        .from(customers)
        .where(whereClause)
        .orderBy(customers.name)
        .limit(query.page_size)
        .offset(offset);

      const fullView = request.auth!.permissions.has('customers.view');
      return {
        items: rows.map((c) =>
          fullView
            ? {
                id: c.id,
                name: c.name,
                operations_email: c.operationsEmail,
                billing_email: c.billingEmail,
                manager_email: c.managerEmail,
                three_pl_id: c.threePlId,
                bill_customer_id: c.billCustomerId,
                external_mappings: c.externalMappings,
                status: c.status,
                created_at: c.createdAt,
              }
            : {
                id: c.id,
                name: c.name,
                status: c.status,
              },
        ),
        pagination: {
          page: query.page,
          page_size: query.page_size,
          total_items: total,
          total_pages: Math.ceil(total / query.page_size),
        },
        summary: {},
      };
    },
  );

  app.get('/customers/:id', { preHandler: requireStaffPermissions('customers.view') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const [c] = await ctx.db.select().from(customers).where(eq(customers.id, id)).limit(1);
    if (!c) throw Errors.notFound('Customer not found.');

    const [counts, portalUsers] = await Promise.all([
      getCustomerReferenceCounts(ctx, id, c.billCustomerId),
      ctx.db
        .select({
          id: users.id,
          first_name: users.firstName,
          last_name: users.lastName,
          email: users.email,
          is_active: users.isActive,
          last_login_at: users.lastLoginAt,
        })
        .from(users)
        .where(and(eq(users.customerId, id), eq(users.userType, 'customer'))),
    ]);

    const removable = Object.values(counts).reduce((a, b) => a + b, 0) === 0;
    return {
      id: c.id,
      name: c.name,
      operations_email: c.operationsEmail,
      billing_email: c.billingEmail,
      manager_email: c.managerEmail,
      three_pl_id: c.threePlId,
      bill_customer_id: c.billCustomerId,
      external_mappings: c.externalMappings,
      status: c.status,
      counts,
      removable,
      portal_users: portalUsers,
      created_at: c.createdAt,
      updated_at: c.updatedAt,
    };
  });

  app.post('/customers', { preHandler: requireStaffPermissions('customers.manage') }, async (request, reply) => {
    const body = createCustomerSchema.parse(request.body);
    if (body.enable_portal_access && !request.auth!.permissions.has('customers.portal.manage')) {
      throw Errors.forbidden('Enabling portal access requires customers.portal.manage permission.');
    }

    const [dup] = await ctx.db
      .select()
      .from(customers)
      .where(ilike(customers.name, body.name))
      .limit(1);
    if (dup) throw Errors.conflict('A customer with this name already exists.');

    const [created] = await ctx.db
      .insert(customers)
      .values({
        name: body.name,
        operationsEmail: body.operations_email.toLowerCase(),
        billingEmail: body.billing_email ? body.billing_email.toLowerCase() : null,
        managerEmail: body.manager_email ? body.manager_email.toLowerCase() : null,
        threePlId: body.three_pl_id || null,
        billCustomerId: body.bill_customer_id || null,
        externalMappings: body.external_mappings,
        status: body.status,
      })
      .returning();

    let portalUserId: number | null = null;
    if (body.enable_portal_access) {
      const [viewerProfile] = await ctx.db
        .select()
        .from(profiles)
        .where(eq(profiles.name, 'Customer Viewer'))
        .limit(1);
      if (!viewerProfile) throw Errors.badRequest('Customer Viewer profile is not seeded.');

      const unusableHash = await hashPassword(generateSecureToken(32));
      const [pUser] = await ctx.db
        .insert(users)
        .values({
          firstName: body.name.slice(0, 100),
          lastName: 'Portal',
          email: body.operations_email.toLowerCase(),
          passwordHash: unusableHash,
          userType: 'customer',
          profileId: viewerProfile.id,
          customerId: created!.id,
          warehouseScope: 'all',
          isActive: true,
        })
        .returning();
      portalUserId = pUser!.id;
      await issuePasswordToken(ctx, pUser!, 'invite');
    }

    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'customer.created',
      targetType: 'customer',
      targetId: created!.id,
      requestId: request.id,
      ipAddress: request.ip,
      afterState: { name: created!.name, status: created!.status, portal_user_id: portalUserId },
    });

    return reply.status(201).send({
      id: created!.id,
      name: created!.name,
      operations_email: created!.operationsEmail,
      status: created!.status,
      portal_user_id: portalUserId,
    });
  });

  app.patch('/customers/:id', { preHandler: requireStaffPermissions('customers.manage') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const body = updateCustomerSchema.parse(request.body);
    const [existing] = await ctx.db.select().from(customers).where(eq(customers.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Customer not found.');

    const [updated] = await ctx.db
      .update(customers)
      .set({
        name: body.name ?? existing.name,
        operationsEmail: body.operations_email
          ? body.operations_email.toLowerCase()
          : existing.operationsEmail,
        billingEmail:
          body.billing_email !== undefined
            ? body.billing_email
              ? body.billing_email.toLowerCase()
              : null
            : existing.billingEmail,
        managerEmail:
          body.manager_email !== undefined
            ? body.manager_email
              ? body.manager_email.toLowerCase()
              : null
            : existing.managerEmail,
        threePlId: body.three_pl_id !== undefined ? body.three_pl_id || null : existing.threePlId,
        billCustomerId:
          body.bill_customer_id !== undefined
            ? body.bill_customer_id || null
            : existing.billCustomerId,
        externalMappings: body.external_mappings ?? existing.externalMappings,
        status: body.status ?? existing.status,
        updatedAt: new Date(),
      })
      .where(eq(customers.id, id))
      .returning();

    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'customer.updated',
      targetType: 'customer',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
      beforeState: { name: existing.name, status: existing.status },
      afterState: { name: updated!.name, status: updated!.status },
    });

    return updated;
  });

  app.delete('/customers/:id', { preHandler: requireStaffPermissions('customers.manage') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const [existing] = await ctx.db.select().from(customers).where(eq(customers.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Customer not found.');

    const counts = await getCustomerReferenceCounts(ctx, id, existing.billCustomerId);
    const totalRefs = Object.values(counts).reduce((a, b) => a + b, 0);
    if (totalRefs > 0) {
      throw Errors.conflict('Customer has existing operational or billing records and cannot be deleted.', counts);
    }

    const [{ portalCnt } = { portalCnt: 0 }] = await ctx.db
      .select({ portalCnt: count() })
      .from(users)
      .where(eq(users.customerId, id));
    if (portalCnt > 0) {
      throw Errors.conflict('Customer still has linked portal users and cannot be deleted.', {
        portal_users: portalCnt,
      });
    }

    await ctx.db.delete(customers).where(eq(customers.id, id));
    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'customer.deleted',
      targetType: 'customer',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
      beforeState: { name: existing.name },
    });
    return { ok: true };
  });

  // --- Customer Portal User Management ---
  app.get(
    '/customers/:id/portal-users',
    { preHandler: requireStaffPermissions('customers.view') },
    async (request) => {
      const customerId = Number((request.params as { id: string }).id);
      const items = await ctx.db
        .select({
          id: users.id,
          first_name: users.firstName,
          last_name: users.lastName,
          email: users.email,
          is_active: users.isActive,
          last_login_at: users.lastLoginAt,
        })
        .from(users)
        .where(and(eq(users.customerId, customerId), eq(users.userType, 'customer')));
      return { items };
    },
  );

  app.post(
    '/customers/:id/portal-users',
    { preHandler: requireStaffPermissions('customers.portal.manage') },
    async (request, reply) => {
      const customerId = Number((request.params as { id: string }).id);
      const body = createPortalUserSchema.parse(request.body);
      const [cust] = await ctx.db.select().from(customers).where(eq(customers.id, customerId)).limit(1);
      if (!cust) throw Errors.notFound('Customer not found.');

      const [viewerProfile] = await ctx.db
        .select()
        .from(profiles)
        .where(eq(profiles.name, 'Customer Viewer'))
        .limit(1);
      if (!viewerProfile) throw Errors.badRequest('Customer Viewer profile is not seeded.');

      const email = body.email.toLowerCase();
      const [dup] = await ctx.db.select().from(users).where(eq(users.email, email)).limit(1);
      if (dup) throw Errors.conflict('A user with this email already exists.');

      const unusableHash = await hashPassword(generateSecureToken(32));
      const [created] = await ctx.db
        .insert(users)
        .values({
          firstName: body.first_name,
          lastName: body.last_name,
          email,
          passwordHash: unusableHash,
          userType: 'customer',
          profileId: viewerProfile.id,
          customerId,
          warehouseScope: 'all',
          isActive: true,
        })
        .returning();

      await issuePasswordToken(ctx, created!, 'invite');
      await writeAuditLog(ctx.db, {
        actorUserId: request.auth!.userId,
        actorEmail: request.auth!.email,
        action: 'customer.portal_user.created',
        targetType: 'user',
        targetId: created!.id,
        requestId: request.id,
        ipAddress: request.ip,
        afterState: { customer_id: customerId, email },
      });

      return reply.status(201).send({
        id: created!.id,
        first_name: created!.firstName,
        last_name: created!.lastName,
        email: created!.email,
        is_active: created!.isActive,
      });
    },
  );

  app.patch(
    '/customers/:id/portal-users/:userId',
    { preHandler: requireStaffPermissions('customers.portal.manage') },
    async (request) => {
      const { id, userId } = request.params as { id: string; userId: string };
      const customerId = Number(id);
      const uId = Number(userId);
      const body = updatePortalUserSchema.parse(request.body);

      const [existing] = await ctx.db
        .select()
        .from(users)
        .where(and(eq(users.id, uId), eq(users.customerId, customerId), eq(users.userType, 'customer')))
        .limit(1);
      if (!existing) throw Errors.notFound('Portal user not found for this customer.');

      const nextActive = body.is_active ?? existing.isActive;
      const [updated] = await ctx.db
        .update(users)
        .set({
          firstName: body.first_name ?? existing.firstName,
          lastName: body.last_name ?? existing.lastName,
          isActive: nextActive,
          updatedAt: new Date(),
        })
        .where(eq(users.id, uId))
        .returning();

      if (!nextActive) {
        await ctx.sessionStore.revokeAllForUser(uId);
      }

      await writeAuditLog(ctx.db, {
        actorUserId: request.auth!.userId,
        actorEmail: request.auth!.email,
        action: 'customer.portal_user.updated',
        targetType: 'user',
        targetId: uId,
        requestId: request.id,
        ipAddress: request.ip,
        beforeState: { is_active: existing.isActive },
        afterState: { is_active: nextActive },
      });

      return {
        id: updated!.id,
        first_name: updated!.firstName,
        last_name: updated!.lastName,
        email: updated!.email,
        is_active: updated!.isActive,
      };
    },
  );

  app.post(
    '/customers/:id/portal-users/:userId/invite',
    { preHandler: requireStaffPermissions('customers.portal.manage') },
    async (request) => {
      const { id, userId } = request.params as { id: string; userId: string };
      const [existing] = await ctx.db
        .select()
        .from(users)
        .where(
          and(
            eq(users.id, Number(userId)),
            eq(users.customerId, Number(id)),
            eq(users.userType, 'customer'),
            eq(users.isActive, true),
          ),
        )
        .limit(1);
      if (!existing) throw Errors.notFound('Active portal user not found for this customer.');
      await issuePasswordToken(ctx, existing, 'invite');
      return { ok: true };
    },
  );
}
