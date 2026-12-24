import type { FastifyInstance } from 'fastify';
import { and, asc, count, desc, eq, ilike, inArray, or } from 'drizzle-orm';
import {
  createWarehouseSchema,
  paginationQuerySchema,
  updateWarehouseSchema,
} from '@whrep/contracts';
import {
  appointments,
  billableCharges,
  billingClassificationRules,
  fbaRemovals,
  invoices,
  outbounds,
  projects,
  trucking,
  userWarehouses,
  users,
  warehouses,
  wmsEvents,
} from '@whrep/db';
import type { AppContext } from '../context.js';
import { writeAuditLog } from '../lib/audit.js';
import { Errors } from '../lib/errors.js';
import { parsePositiveIntId } from '../lib/params.js';
import {
  assertWarehouseReadable,
  getAllowedWarehouseIds,
  requireAnyStaffPermission,
  requireStaffPermissions,
} from '../middleware/auth.js';

export async function registerWarehouseRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get(
    '/warehouses',
    { preHandler: requireAnyStaffPermission('warehouses.view', 'warehouses.lookup') },
    async (request) => {
      const raw = request.query as Record<string, string | undefined>;
      const query = paginationQuerySchema.parse(raw);
      const statusFilter = raw.status ?? 'active';
      const offset = (query.page - 1) * query.page_size;

      const conditions = [];
      if (statusFilter === 'active' || statusFilter === 'inactive') {
        conditions.push(eq(warehouses.status, statusFilter));
      }
      if (query.q) {
        conditions.push(
          or(ilike(warehouses.name, `%${query.q}%`), ilike(warehouses.code, `%${query.q}%`)),
        );
      }

      // Restricted staff calling lookup/list only see their assigned warehouses
      const allowedIds = getAllowedWarehouseIds(request.auth!);
      if (allowedIds !== null) {
        if (allowedIds.length === 0) {
          return {
            items: [],
            pagination: { page: query.page, page_size: query.page_size, total_items: 0, total_pages: 0 },
            summary: {},
          };
        }
        conditions.push(inArray(warehouses.id, allowedIds));
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
      const [{ total } = { total: 0 }] = await ctx.readDb
        .select({ total: count() })
        .from(warehouses)
        .where(whereClause);

      const dir = query.sort_dir === 'desc' ? desc : asc;
      const sortCol =
        query.sort_by === 'code'
          ? warehouses.code
          : query.sort_by === 'status'
            ? warehouses.status
            : query.sort_by === 'created_at'
              ? warehouses.createdAt
              : warehouses.name;

      const items = await ctx.readDb
        .select()
        .from(warehouses)
        .where(whereClause)
        .orderBy(dir(sortCol), asc(warehouses.id))
        .limit(query.page_size)
        .offset(offset);

      const hasFullView = request.auth!.permissions.has('warehouses.view');
      return {
        items: items.map((w) =>
          hasFullView
            ? {
                id: w.id,
                name: w.name,
                code: w.code,
                address: w.address,
                timezone: w.timezone,
                extensiv_warehouse_id: w.extensivWarehouseId,
                external_mappings: w.externalMappings,
                status: w.status,
                created_at: w.createdAt,
                updated_at: w.updatedAt,
              }
            : {
                id: w.id,
                name: w.name,
                code: w.code,
                status: w.status,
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

  app.get('/warehouses/:id', { preHandler: requireStaffPermissions('warehouses.view') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'warehouse ID');
    assertWarehouseReadable(request.auth!, id);
    const [w] = await ctx.db.select().from(warehouses).where(eq(warehouses.id, id)).limit(1);
    if (!w) throw Errors.notFound('Warehouse not found.');
    return {
      id: w.id,
      name: w.name,
      code: w.code,
      address: w.address,
      timezone: w.timezone,
      extensiv_warehouse_id: w.extensivWarehouseId,
      external_mappings: w.externalMappings,
      status: w.status,
      created_at: w.createdAt,
      updated_at: w.updatedAt,
    };
  });

  app.post('/warehouses', { preHandler: requireStaffPermissions('warehouses.manage') }, async (request, reply) => {
    const body = createWarehouseSchema.parse(request.body);
    const [existing] = await ctx.db
      .select()
      .from(warehouses)
      .where(ilike(warehouses.name, body.name))
      .limit(1);
    if (existing) throw Errors.conflict('A warehouse with this name already exists.');

    const [created] = await ctx.db
      .insert(warehouses)
      .values({
        name: body.name,
        code: body.code || null,
        address: body.address || null,
        timezone: body.timezone,
        extensivWarehouseId: body.extensiv_warehouse_id || null,
        externalMappings: body.external_mappings,
        status: body.status,
      })
      .returning();

    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'warehouse.created',
      targetType: 'warehouse',
      targetId: created!.id,
      requestId: request.id,
      ipAddress: request.ip,
      afterState: { name: created!.name, code: created!.code, status: created!.status },
    });

    return reply.status(201).send(created);
  });

  app.patch('/warehouses/:id', { preHandler: requireStaffPermissions('warehouses.manage') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'warehouse ID');
    const body = updateWarehouseSchema.parse(request.body);
    const [existing] = await ctx.db.select().from(warehouses).where(eq(warehouses.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Warehouse not found.');

    const updated = await ctx.db.transaction(async (tx) => {
      const [row] = await tx
        .update(warehouses)
        .set({
          name: body.name ?? existing.name,
          code: body.code !== undefined ? body.code || null : existing.code,
          address: body.address !== undefined ? body.address || null : existing.address,
          timezone: body.timezone ?? existing.timezone,
          extensivWarehouseId:
            body.extensiv_warehouse_id !== undefined
              ? body.extensiv_warehouse_id || null
              : existing.extensivWarehouseId,
          externalMappings: body.external_mappings ?? existing.externalMappings,
          status: body.status ?? existing.status,
          updatedAt: new Date(),
        })
        .where(eq(warehouses.id, id))
        .returning();

      const assignedUsers = await tx
        .select({ userId: userWarehouses.userId })
        .from(userWarehouses)
        .where(eq(userWarehouses.warehouseId, id));
      if (assignedUsers.length > 0) {
        await tx
          .update(users)
          .set({ updatedAt: new Date() })
          .where(inArray(users.id, assignedUsers.map((u) => u.userId)));
      }
      return row!;
    });

    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'warehouse.updated',
      targetType: 'warehouse',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
      beforeState: { name: existing.name, status: existing.status },
      afterState: { name: updated.name, status: updated.status },
    });

    return updated;
  });

  app.delete('/warehouses/:id', { preHandler: requireStaffPermissions('warehouses.manage') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'warehouse ID');
    const [existing] = await ctx.db.select().from(warehouses).where(eq(warehouses.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Warehouse not found.');

    const [inb, outb, fba, proj, trk, inv, usr, wmsEv, charges, rules] = await Promise.all([
      ctx.db.select({ c: count() }).from(appointments).where(eq(appointments.warehouseId, id)),
      ctx.db.select({ c: count() }).from(outbounds).where(eq(outbounds.warehouseId, id)),
      ctx.db.select({ c: count() }).from(fbaRemovals).where(eq(fbaRemovals.warehouseId, id)),
      ctx.db.select({ c: count() }).from(projects).where(eq(projects.warehouseId, id)),
      ctx.db.select({ c: count() }).from(trucking).where(eq(trucking.warehouseId, id)),
      ctx.db.select({ c: count() }).from(invoices).where(eq(invoices.warehouseId, id)),
      ctx.db.select({ c: count() }).from(userWarehouses).where(eq(userWarehouses.warehouseId, id)),
      ctx.db.select({ c: count() }).from(wmsEvents).where(eq(wmsEvents.warehouseId, id)),
      ctx.db.select({ c: count() }).from(billableCharges).where(eq(billableCharges.warehouseId, id)),
      ctx.db
        .select({ c: count() })
        .from(billingClassificationRules)
        .where(eq(billingClassificationRules.warehouseId, id)),
    ]);

    const counts = {
      inbounds: inb[0]!.c,
      outbounds: outb[0]!.c,
      fba_removals: fba[0]!.c,
      projects: proj[0]!.c,
      trucking: trk[0]!.c,
      invoices: inv[0]!.c,
      user_scopes: usr[0]!.c,
      wms_events: wmsEv[0]!.c,
      billable_charges: charges[0]!.c,
      billing_rules: rules[0]!.c,
    };
    const totalRefs = Object.values(counts).reduce((a, b) => a + b, 0);
    if (totalRefs > 0) {
      throw Errors.conflict(
        'Warehouse cannot be deleted while referenced by operational records, billing records, or user scopes.',
        counts,
      );
    }

    await ctx.db.delete(warehouses).where(eq(warehouses.id, id));
    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'warehouse.deleted',
      targetType: 'warehouse',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
      beforeState: { name: existing.name },
    });
    return { ok: true };
  });
}
