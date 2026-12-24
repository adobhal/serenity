import type { FastifyInstance } from 'fastify';
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  createProjectSchema,
  markBilledSchema,
  paginationQuerySchema,
  updateProjectSchema,
} from '@whrep/contracts';
import { projectItems, projects, users, warehouses } from '@whrep/db';
import type { AppContext } from '../../context.js';
import { writeAuditLog } from '../../lib/audit.js';
import { parseSentToBillQuery } from '../../lib/billing-list-filters.js';
import { Errors } from '../../lib/errors.js';
import {
  parseOptionalDateQuery,
  parseOptionalPositiveIntQuery,
  parsePositiveIntId,
} from '../../lib/params.js';
import { getCurrentMonthRange } from '../../lib/time.js';
import {
  assertWarehouseReadable,
  getAllowedWarehouseIds,
  requireStaffPermissions,
  resolveWarehouseForWrite,
} from '../../middleware/auth.js';
import {
  countInvoiceLinkedRowsTx,
  isExpenseBillingLocked,
  recalculateInvoiceTotalTx,
} from './shared.js';

export async function registerProjectRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // ===========================
  // PROJECTS
  // ===========================
  app.get('/projects', { preHandler: requireStaffPermissions('projects.view') }, async (request) => {
    const raw = request.query as Record<string, string | undefined>;
    const query = paginationQuerySchema.parse(raw);
    const offset = (query.page - 1) * query.page_size;
    const allowedWh = getAllowedWarehouseIds(request.auth!);

    const tz = ctx.config.APP_TIMEZONE;
    const defaultRange = getCurrentMonthRange(tz);
    const dateFrom =
      raw.all_dates === 'true' ? undefined : parseOptionalDateQuery(raw.date_from, 'date_from') ?? defaultRange.from;
    const dateTo =
      raw.all_dates === 'true' ? undefined : parseOptionalDateQuery(raw.date_to, 'date_to') ?? defaultRange.to;

    const conditions = [];
    if (dateFrom) conditions.push(sql`(${projects.createdAt} AT TIME ZONE ${tz})::date >= ${dateFrom}::date`);
    if (dateTo) conditions.push(sql`(${projects.createdAt} AT TIME ZONE ${tz})::date <= ${dateTo}::date`);
    const whId = parseOptionalPositiveIntQuery(raw.warehouse_id, 'warehouse_id');
    if (whId !== undefined) {
      if (allowedWh !== null && !allowedWh.includes(whId)) conditions.push(sql`FALSE`);
      else conditions.push(eq(projects.warehouseId, whId));
    } else if (allowedWh !== null) {
      conditions.push(allowedWh.length ? inArray(projects.warehouseId, allowedWh) : sql`FALSE`);
    }
    if (raw.bill_customer_id) conditions.push(eq(projects.billCustomerId, raw.bill_customer_id));
    if (raw.unbilled_only === 'true') {
      const includeInvoiceId = parseOptionalPositiveIntQuery(raw.include_invoice_id, 'include_invoice_id') ?? null;
      const unbilledClause = and(
        isNull(projects.invoiceId),
        eq(projects.billedManually, false),
        or(isNull(projects.invoiceDetail), eq(projects.invoiceDetail, '')),
      )!;
      if (includeInvoiceId) {
        conditions.push(or(unbilledClause, eq(projects.invoiceId, includeInvoiceId)));
      } else {
        conditions.push(unbilledClause);
      }
    }
    const sentToBill = parseSentToBillQuery(raw.sent_to_bill);
    if (sentToBill === 'true') {
      conditions.push(or(eq(projects.billedManually, true), sql`${projects.invoiceDetail} IS NOT NULL AND ${projects.invoiceDetail} <> ''`));
    } else if (sentToBill === 'false') {
      conditions.push(eq(projects.billedManually, false));
      conditions.push(or(isNull(projects.invoiceDetail), eq(projects.invoiceDetail, '')));
    }
    if (query.q) {
      const pattern = `%${query.q}%`;
      conditions.push(
        or(
          ilike(projects.notes, pattern),
          ilike(projects.billCustomerName, pattern),
          ilike(users.firstName, pattern),
          ilike(users.lastName, pattern),
        ),
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const [{ total } = { total: 0 }] = await ctx.db
      .select({ total: count() })
      .from(projects)
      .innerJoin(users, eq(projects.leadUserId, users.id))
      .where(whereClause);

    const rows = await ctx.db
      .select({
        id: projects.id,
        bill_customer_id: projects.billCustomerId,
        bill_customer_name: projects.billCustomerName,
        warehouse_id: projects.warehouseId,
        warehouse_name: warehouses.name,
        due_date: projects.dueDate,
        notes: projects.notes,
        total: projects.total,
        lead_user_id: projects.leadUserId,
        lead_name: sql<string>`${users.firstName} || ' ' || ${users.lastName}`,
        invoice_id: projects.invoiceId,
        invoice_detail: projects.invoiceDetail,
        billed_manually: projects.billedManually,
        version: projects.version,
        created_at: projects.createdAt,
      })
      .from(projects)
      .innerJoin(users, eq(projects.leadUserId, users.id))
      .innerJoin(warehouses, eq(projects.warehouseId, warehouses.id))
      .where(whereClause)
      .orderBy(
        ...(query.sort_by === 'total'
          ? [query.sort_dir === 'asc' ? asc(projects.total) : desc(projects.total), desc(projects.id)]
          : query.sort_by === 'due_date'
            ? [query.sort_dir === 'asc' ? asc(projects.dueDate) : desc(projects.dueDate), desc(projects.id)]
            : query.sort_by === 'customer'
              ? [query.sort_dir === 'asc' ? asc(projects.billCustomerName) : desc(projects.billCustomerName), desc(projects.id)]
              : query.sort_by === 'created_at' && query.sort_dir === 'asc'
                ? [asc(projects.createdAt), asc(projects.id)]
                : [desc(projects.createdAt), desc(projects.id)]),
      )
      .limit(query.page_size)
      .offset(offset);

    return {
      items: rows,
      pagination: {
        page: query.page,
        page_size: query.page_size,
        total_items: total,
        total_pages: Math.ceil(total / query.page_size),
      },
      summary: {},
    };
  });

  app.get('/projects/:id', { preHandler: requireStaffPermissions('projects.view') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'project ID');
    const [p] = await ctx.db
      .select({
        id: projects.id,
        bill_customer_id: projects.billCustomerId,
        bill_customer_name: projects.billCustomerName,
        warehouse_id: projects.warehouseId,
        warehouse_name: warehouses.name,
        due_date: projects.dueDate,
        notes: projects.notes,
        total: projects.total,
        lead_user_id: projects.leadUserId,
        lead_name: sql<string>`${users.firstName} || ' ' || ${users.lastName}`,
        invoice_id: projects.invoiceId,
        invoice_detail: projects.invoiceDetail,
        billed_manually: projects.billedManually,
        version: projects.version,
        created_at: projects.createdAt,
        updated_at: projects.updatedAt,
      })
      .from(projects)
      .innerJoin(users, eq(projects.leadUserId, users.id))
      .innerJoin(warehouses, eq(projects.warehouseId, warehouses.id))
      .where(eq(projects.id, id))
      .limit(1);
    if (!p) throw Errors.notFound('Project not found.');
    assertWarehouseReadable(request.auth!, p.warehouse_id);

    const items = await ctx.db
      .select()
      .from(projectItems)
      .where(eq(projectItems.projectId, id))
      .orderBy(projectItems.id);
    const isLocked = await isExpenseBillingLocked(ctx, {
      billedManually: p.billed_manually,
      invoiceId: p.invoice_id,
    });

    return {
      ...p,
      is_locked: isLocked,
      items: items.map((i) => ({
        id: i.id,
        bill_item_id: i.billItemId,
        name: i.name,
        description: i.description,
        quantity: i.quantity,
        unit_price: Number(i.unitPrice),
        line_total: Number(i.lineTotal),
      })),
    };
  });

  app.post('/projects', { preHandler: requireStaffPermissions('projects.manage') }, async (request, reply) => {
    const body = createProjectSchema.parse(request.body);
    const warehouseId = resolveWarehouseForWrite(request.auth!, body.warehouse_id, true)!;
    const [wh] = await ctx.db
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(and(eq(warehouses.id, warehouseId), eq(warehouses.status, 'active')))
      .limit(1);
    if (!wh) throw Errors.badRequest('Selected warehouse does not exist or is inactive.');

    let leadUserId = request.auth!.userId;
    if (body.lead_user_id && body.lead_user_id !== request.auth!.userId) {
      if (!request.auth!.permissions.has('projects.lead.assign')) {
        throw Errors.forbidden('Reassigning project lead requires projects.lead.assign.');
      }
      leadUserId = body.lead_user_id;
    }
    if (!leadUserId) throw Errors.badRequest('Project lead user is required.');
    const [leadUser] = await ctx.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, leadUserId), eq(users.userType, 'staff'), eq(users.isActive, true)))
      .limit(1);
    if (!leadUser) throw Errors.badRequest('Selected project lead must be an active staff user.');

    const total = body.items
      .reduce((acc, item) => acc + item.quantity * item.unit_price, 0)
      .toFixed(2);

    const created = await ctx.db.transaction(async (tx) => {
      const [proj] = await tx
        .insert(projects)
        .values({
          billCustomerId: body.bill_customer_id,
          billCustomerName: body.bill_customer_name,
          warehouseId,
          dueDate: body.due_date || null,
          notes: body.notes || null,
          total,
          leadUserId,
        })
        .returning();

      for (const item of body.items) {
        const lineTotal = (item.quantity * item.unit_price).toFixed(2);
        await tx.insert(projectItems).values({
          projectId: proj!.id,
          billItemId: item.bill_item_id,
          name: item.name,
          description: item.description || '---',
          quantity: item.quantity,
          unitPrice: item.unit_price.toFixed(2),
          lineTotal,
        });
      }
      return proj!;
    });

    return reply.status(201).send(created);
  });

  app.patch('/projects/:id', { preHandler: requireStaffPermissions('projects.manage') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'project ID');
    const body = updateProjectSchema.parse(request.body);

    const [existing] = await ctx.db.select().from(projects).where(eq(projects.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Project not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);

    const locked = await isExpenseBillingLocked(ctx, existing);
    if ((locked || body.unmark_billed) && !request.auth!.permissions.has('billing.lock.override')) {
      throw Errors.conflict('This project is billing-locked. billing.lock.override is required.');
    }

    if (existing.invoiceId !== null) {
      if (
        (body.bill_customer_id !== undefined && body.bill_customer_id !== existing.billCustomerId) ||
        (body.warehouse_id !== undefined && body.warehouse_id !== existing.warehouseId)
      ) {
        throw Errors.conflict(
          'Unlink this project from its invoice before changing customer or warehouse.',
        );
      }
      if (body.unmark_billed) {
        throw Errors.conflict(
          'Unlink this project from its invoice before unmarking it as billed.',
        );
      }
    }

    if (body.lead_user_id && body.lead_user_id !== existing.leadUserId) {
      if (!request.auth!.permissions.has('projects.lead.assign')) {
        throw Errors.forbidden('Reassigning project lead requires projects.lead.assign.');
      }
      const [leadUser] = await ctx.db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, body.lead_user_id), eq(users.userType, 'staff'), eq(users.isActive, true)))
        .limit(1);
      if (!leadUser) throw Errors.badRequest('Selected project lead must be an active staff user.');
    }

    const nextWh =
      body.warehouse_id !== undefined
        ? resolveWarehouseForWrite(request.auth!, body.warehouse_id, true)!
        : existing.warehouseId;

    if (nextWh !== existing.warehouseId) {
      const [wh] = await ctx.db
        .select({ id: warehouses.id })
        .from(warehouses)
        .where(and(eq(warehouses.id, nextWh), eq(warehouses.status, 'active')))
        .limit(1);
      if (!wh) throw Errors.badRequest('Selected warehouse does not exist or is inactive.');
    }

    const updated = await ctx.db.transaction(async (tx) => {
      let nextTotal = existing.total;
      if (body.items) {
        await tx.delete(projectItems).where(eq(projectItems.projectId, id));
        nextTotal = body.items
          .reduce((acc, item) => acc + item.quantity * item.unit_price, 0)
          .toFixed(2);
        for (const item of body.items) {
          await tx.insert(projectItems).values({
            projectId: id,
            billItemId: item.bill_item_id,
            name: item.name,
            description: item.description || '---',
            quantity: item.quantity,
            unitPrice: item.unit_price.toFixed(2),
            lineTotal: (item.quantity * item.unit_price).toFixed(2),
          });
        }
      }

      const rows = await tx
        .update(projects)
        .set({
          billCustomerId: body.bill_customer_id ?? existing.billCustomerId,
          billCustomerName: body.bill_customer_name ?? existing.billCustomerName,
          warehouseId: nextWh,
          dueDate: body.due_date !== undefined ? body.due_date || null : existing.dueDate,
          notes: body.notes !== undefined ? body.notes || null : existing.notes,
          leadUserId: body.lead_user_id ?? existing.leadUserId,
          total: nextTotal,
          billedManually: body.unmark_billed ? false : existing.billedManually,
          invoiceDetail: body.unmark_billed ? null : existing.invoiceDetail,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(projects.id, id), eq(projects.version, body.version)))
        .returning();

      if (rows.length === 0) {
        throw Errors.conflict('This project was modified by another user. Please refresh.');
      }

      if (existing.invoiceId) {
        await recalculateInvoiceTotalTx(tx, existing.invoiceId);
      }
      return rows[0]!;
    });

    if (locked || body.unmark_billed) {
      await writeAuditLog(ctx.db, {
        actorUserId: request.auth!.userId,
        actorEmail: request.auth!.email,
        action: 'project.lock_override.updated',
        targetType: 'project',
        targetId: id,
        requestId: request.id,
        ipAddress: request.ip,
        beforeState: { total: existing.total, billed_manually: existing.billedManually, invoice_detail: existing.invoiceDetail },
        afterState: { total: updated.total, billed_manually: updated.billedManually, invoice_detail: updated.invoiceDetail },
      });
    }
    return updated;
  });

  app.post('/projects/:id/mark-billed', { preHandler: requireStaffPermissions('projects.manage') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'project ID');
    const body = markBilledSchema.parse(request.body);
    const [existing] = await ctx.db.select().from(projects).where(eq(projects.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Project not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);

    if (existing.invoiceId !== null) {
      throw Errors.conflict('Project is linked to a local invoice. Unlink it from the invoice first.');
    }
    if (existing.billedManually || (existing.invoiceDetail && existing.invoiceDetail.trim() !== '')) {
      throw Errors.conflict('Project is already marked billed.');
    }

    const [updated] = await ctx.db
      .update(projects)
      .set({
        billedManually: true,
        invoiceDetail: body.invoice_detail,
        version: existing.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(projects.id, id))
      .returning();

    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'project.marked_billed',
      targetType: 'project',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
      afterState: { invoice_detail: body.invoice_detail },
    });
    return updated;
  });

  app.delete('/projects/:id', { preHandler: requireStaffPermissions('projects.manage') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'project ID');
    const [existing] = await ctx.db.select().from(projects).where(eq(projects.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Project not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);

    const locked = await isExpenseBillingLocked(ctx, existing);
    if (locked && !request.auth!.permissions.has('billing.lock.override')) {
      throw Errors.conflict('This project is billing-locked. billing.lock.override is required.');
    }

    await ctx.db.transaction(async (tx) => {
      if (existing.invoiceId) {
        const linkedCount = await countInvoiceLinkedRowsTx(tx, existing.invoiceId);
        if (linkedCount <= 1) {
          throw Errors.conflict(
            'Cannot delete the last linked expense on an invoice. Delete or edit the invoice first.',
          );
        }
      }
      await tx.delete(projects).where(eq(projects.id, id));
      if (existing.invoiceId) {
        await recalculateInvoiceTotalTx(tx, existing.invoiceId);
      }
    });

    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: locked ? 'project.lock_override.deleted' : 'project.deleted',
      targetType: 'project',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
      beforeState: { bill_customer_name: existing.billCustomerName, total: existing.total },
    });
    return { ok: true };
  });

}
