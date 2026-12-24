import type { FastifyInstance } from 'fastify';
import { and, count, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  createBillDraftInvoiceSchema,
  createBillItemSchema,
  createInvoiceSchema,
  createProjectSchema,
  createTruckingSchema,
  extensivExportFilterSchema,
  markBilledSchema,
  paginationQuerySchema,
  pushInvoiceToBillSchema,
  updateInvoiceSchema,
  updateProjectSchema,
  updateTruckingSchema,
} from '@whrep/contracts';
import {
  billableCharges,
  billingCodes,
  idempotencyKeys,
  invoices,
  projectItems,
  projects,
  trucking,
  users,
  warehouses,
} from '@whrep/db';
import type { AppContext } from '../context.js';
import { parseSentToBillQuery } from '../lib/billing-list-filters.js';
import { writeAuditLog } from '../lib/audit.js';
import type { BillPushLine } from '../lib/bill-client.js';
import { Errors } from '../lib/errors.js';
import { getCurrentMonthRange } from '../lib/time.js';
import {
  assertWarehouseReadable,
  getAllowedWarehouseIds,
  requireStaffPermissions,
  resolveWarehouseForWrite,
} from '../middleware/auth.js';

type Tx = Parameters<Parameters<AppContext['db']['transaction']>[0]>[0];

async function recalculateInvoiceTotalTx(tx: Tx, invoiceId: number): Promise<string> {
  const [pSum] = await tx
    .select({ sum: sql<string>`COALESCE(SUM(${projects.total}), 0)::numeric(12,2)::text` })
    .from(projects)
    .where(eq(projects.invoiceId, invoiceId));
  const [tSum] = await tx
    .select({ sum: sql<string>`COALESCE(SUM(${trucking.priceBilled}), 0)::numeric(12,2)::text` })
    .from(trucking)
    .where(eq(trucking.invoiceId, invoiceId));
  const [cSum] = await tx
    .select({ sum: sql<string>`COALESCE(SUM(${billableCharges.total}), 0)::numeric(12,2)::text` })
    .from(billableCharges)
    .where(eq(billableCharges.invoiceId, invoiceId));

  const total = (
    Number(pSum?.sum ?? 0) +
    Number(tSum?.sum ?? 0) +
    Number(cSum?.sum ?? 0)
  ).toFixed(2);
  await tx
    .update(invoices)
    .set({ total, updatedAt: new Date() })
    .where(eq(invoices.id, invoiceId));
  return total;
}

async function countInvoiceLinkedRowsTx(tx: Tx, invoiceId: number): Promise<number> {
  const [p] = await tx.select({ c: count() }).from(projects).where(eq(projects.invoiceId, invoiceId));
  const [t] = await tx.select({ c: count() }).from(trucking).where(eq(trucking.invoiceId, invoiceId));
  const [b] = await tx
    .select({ c: count() })
    .from(billableCharges)
    .where(eq(billableCharges.invoiceId, invoiceId));
  return (p?.c ?? 0) + (t?.c ?? 0) + (b?.c ?? 0);
}

async function isExpenseBillingLocked(
  ctx: AppContext,
  row: { billedManually: boolean; invoiceId: number | null },
): Promise<boolean> {
  if (row.billedManually) return true;
  if (!row.invoiceId) return false;
  const [inv] = await ctx.db
    .select({ pushStatus: invoices.pushStatus, invoiceInBill: invoices.invoiceInBill })
    .from(invoices)
    .where(eq(invoices.id, row.invoiceId))
    .limit(1);
  return inv?.pushStatus === 'pushed' || !!inv?.invoiceInBill;
}

export async function registerBillingRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // ===========================
  // PROJECTS
  // ===========================
  app.get('/projects', { preHandler: requireStaffPermissions('projects.view') }, async (request) => {
    const raw = request.query as Record<string, string | undefined>;
    const query = paginationQuerySchema.parse(raw);
    const offset = (query.page - 1) * query.page_size;
    const allowedWh = getAllowedWarehouseIds(request.auth!);

    const defaultRange = getCurrentMonthRange(ctx.config.APP_TIMEZONE);
    const dateFrom = raw.all_dates === 'true' ? undefined : raw.date_from ?? defaultRange.from;
    const dateTo = raw.all_dates === 'true' ? undefined : raw.date_to ?? defaultRange.to;

    const conditions = [];
    if (dateFrom) conditions.push(sql`${projects.createdAt}::date >= ${dateFrom}::date`);
    if (dateTo) conditions.push(sql`${projects.createdAt}::date <= ${dateTo}::date`);
    if (raw.warehouse_id) {
      const whId = Number(raw.warehouse_id);
      if (allowedWh !== null && !allowedWh.includes(whId)) conditions.push(sql`FALSE`);
      else conditions.push(eq(projects.warehouseId, whId));
    } else if (allowedWh !== null) {
      conditions.push(allowedWh.length ? inArray(projects.warehouseId, allowedWh) : sql`FALSE`);
    }
    if (raw.bill_customer_id) conditions.push(eq(projects.billCustomerId, raw.bill_customer_id));
    if (raw.unbilled_only === 'true') {
      const includeInvoiceId = raw.include_invoice_id ? Number(raw.include_invoice_id) : null;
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
      .orderBy(desc(projects.createdAt), desc(projects.id))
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
    const id = Number((request.params as { id: string }).id);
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
    let leadUserId = request.auth!.userId;
    if (body.lead_user_id && body.lead_user_id !== request.auth!.userId) {
      if (!request.auth!.permissions.has('projects.lead.assign')) {
        throw Errors.forbidden('Reassigning project lead requires projects.lead.assign.');
      }
      leadUserId = body.lead_user_id;
    }
    if (!leadUserId) throw Errors.badRequest('Project lead user is required.');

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
    const id = Number((request.params as { id: string }).id);
    const body = updateProjectSchema.parse(request.body);

    const [existing] = await ctx.db.select().from(projects).where(eq(projects.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Project not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);

    const locked = await isExpenseBillingLocked(ctx, existing);
    if ((locked || body.unmark_billed) && !request.auth!.permissions.has('billing.lock.override')) {
      throw Errors.conflict('This project is billing-locked. billing.lock.override is required.');
    }

    if (body.lead_user_id && body.lead_user_id !== existing.leadUserId) {
      if (!request.auth!.permissions.has('projects.lead.assign')) {
        throw Errors.forbidden('Reassigning project lead requires projects.lead.assign.');
      }
    }

    const nextWh =
      body.warehouse_id !== undefined
        ? resolveWarehouseForWrite(request.auth!, body.warehouse_id, true)!
        : existing.warehouseId;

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
    const id = Number((request.params as { id: string }).id);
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
    const id = Number((request.params as { id: string }).id);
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

  // ===========================
  // TRUCKING
  // ===========================
  app.get('/trucking', { preHandler: requireStaffPermissions('trucking.view') }, async (request) => {
    const raw = request.query as Record<string, string | undefined>;
    const query = paginationQuerySchema.parse(raw);
    const offset = (query.page - 1) * query.page_size;
    const allowedWh = getAllowedWarehouseIds(request.auth!);
    const canSeeCosts = request.auth!.permissions.has('trucking.costs.view');

    const defaultRange = getCurrentMonthRange(ctx.config.APP_TIMEZONE);
    const dateFrom = raw.all_dates === 'true' ? undefined : raw.date_from ?? defaultRange.from;
    const dateTo = raw.all_dates === 'true' ? undefined : raw.date_to ?? defaultRange.to;

    const conditions = [];
    if (dateFrom) conditions.push(sql`${trucking.createdAt}::date >= ${dateFrom}::date`);
    if (dateTo) conditions.push(sql`${trucking.createdAt}::date <= ${dateTo}::date`);
    if (raw.warehouse_id) {
      const whId = Number(raw.warehouse_id);
      if (allowedWh !== null && !allowedWh.includes(whId)) conditions.push(sql`FALSE`);
      else conditions.push(eq(trucking.warehouseId, whId));
    } else if (allowedWh !== null) {
      conditions.push(allowedWh.length ? inArray(trucking.warehouseId, allowedWh) : sql`FALSE`);
    }
    if (raw.bill_customer_id) conditions.push(eq(trucking.billCustomerId, raw.bill_customer_id));
    if (raw.unbilled_only === 'true') {
      const includeInvoiceId = raw.include_invoice_id ? Number(raw.include_invoice_id) : null;
      const unbilledClause = and(
        isNull(trucking.invoiceId),
        eq(trucking.billedManually, false),
        or(isNull(trucking.invoiceDetail), eq(trucking.invoiceDetail, '')),
      )!;
      if (includeInvoiceId) {
        conditions.push(or(unbilledClause, eq(trucking.invoiceId, includeInvoiceId)));
      } else {
        conditions.push(unbilledClause);
      }
    }
    const sentToBillTruck = parseSentToBillQuery(raw.sent_to_bill);
    if (sentToBillTruck === 'true') {
      conditions.push(or(eq(trucking.billedManually, true), sql`${trucking.invoiceDetail} IS NOT NULL AND ${trucking.invoiceDetail} <> ''`));
    } else if (sentToBillTruck === 'false') {
      conditions.push(eq(trucking.billedManually, false));
      conditions.push(or(isNull(trucking.invoiceDetail), eq(trucking.invoiceDetail, '')));
    }
    if (query.q) {
      const pattern = `%${query.q}%`;
      conditions.push(
        or(
          ilike(trucking.billCustomerName, pattern),
          ilike(trucking.proNumber, pattern),
          ilike(trucking.carrierOrderNumber, pattern),
          ilike(trucking.ticketReference, pattern),
          ilike(trucking.extensivTransactionId, pattern),
          ilike(trucking.description, pattern),
        ),
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const [{ total } = { total: 0 }] = await ctx.db
      .select({ total: count() })
      .from(trucking)
      .where(whereClause);

    const rows = await ctx.db
      .select({
        id: trucking.id,
        bill_customer_id: trucking.billCustomerId,
        bill_customer_name: trucking.billCustomerName,
        warehouse_id: trucking.warehouseId,
        warehouse_name: warehouses.name,
        pro_number: trucking.proNumber,
        description: trucking.description,
        extensiv_transaction_id: trucking.extensivTransactionId,
        carrier_order_number: trucking.carrierOrderNumber,
        ticket_reference: trucking.ticketReference,
        cost: trucking.cost,
        price_quoted: trucking.priceQuoted,
        price_billed: trucking.priceBilled,
        delivery_status: trucking.deliveryStatus,
        invoice_id: trucking.invoiceId,
        invoice_detail: trucking.invoiceDetail,
        billed_manually: trucking.billedManually,
        version: trucking.version,
        created_at: trucking.createdAt,
      })
      .from(trucking)
      .innerJoin(warehouses, eq(trucking.warehouseId, warehouses.id))
      .where(whereClause)
      .orderBy(desc(trucking.createdAt), desc(trucking.id))
      .limit(query.page_size)
      .offset(offset);

    return {
      items: rows.map((r) => {
        if (canSeeCosts) return r;
        const { cost: _c, price_quoted: _q, ...redacted } = r;
        return redacted;
      }),
      pagination: {
        page: query.page,
        page_size: query.page_size,
        total_items: total,
        total_pages: Math.ceil(total / query.page_size),
      },
      summary: {},
    };
  });

  app.get('/trucking/:id', { preHandler: requireStaffPermissions('trucking.view') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const canSeeCosts = request.auth!.permissions.has('trucking.costs.view');
    const [r] = await ctx.db
      .select({
        id: trucking.id,
        bill_customer_id: trucking.billCustomerId,
        bill_customer_name: trucking.billCustomerName,
        warehouse_id: trucking.warehouseId,
        warehouse_name: warehouses.name,
        pro_number: trucking.proNumber,
        description: trucking.description,
        extensiv_transaction_id: trucking.extensivTransactionId,
        carrier_order_number: trucking.carrierOrderNumber,
        ticket_reference: trucking.ticketReference,
        cost: trucking.cost,
        price_quoted: trucking.priceQuoted,
        price_billed: trucking.priceBilled,
        delivery_status: trucking.deliveryStatus,
        invoice_id: trucking.invoiceId,
        invoice_detail: trucking.invoiceDetail,
        billed_manually: trucking.billedManually,
        version: trucking.version,
        created_at: trucking.createdAt,
        updated_at: trucking.updatedAt,
      })
      .from(trucking)
      .innerJoin(warehouses, eq(trucking.warehouseId, warehouses.id))
      .where(eq(trucking.id, id))
      .limit(1);
    if (!r) throw Errors.notFound('Trucking record not found.');
    assertWarehouseReadable(request.auth!, r.warehouse_id);

    const isLocked = await isExpenseBillingLocked(ctx, {
      billedManually: r.billed_manually,
      invoiceId: r.invoice_id,
    });
    if (canSeeCosts) return { ...r, is_locked: isLocked };
    const { cost: _c, price_quoted: _q, ...redacted } = r;
    return { ...redacted, is_locked: isLocked };
  });

  app.post(
    '/trucking',
    { preHandler: requireStaffPermissions('trucking.manage', 'trucking.costs.view') },
    async (request, reply) => {
      const body = createTruckingSchema.parse(request.body);
      const warehouseId = resolveWarehouseForWrite(request.auth!, body.warehouse_id, true)!;
      const [created] = await ctx.db
        .insert(trucking)
        .values({
          billCustomerId: body.bill_customer_id,
          billCustomerName: body.bill_customer_name,
          warehouseId,
          proNumber: body.pro_number || null,
          description: body.description || null,
          extensivTransactionId: body.extensiv_transaction_id,
          carrierOrderNumber: body.carrier_order_number,
          ticketReference: body.ticket_reference,
          cost: body.cost.toFixed(2),
          priceQuoted: body.price_quoted.toFixed(2),
          priceBilled: body.price_billed.toFixed(2),
          deliveryStatus: body.delivery_status,
        })
        .returning();
      return reply.status(201).send(created);
    },
  );

  app.patch(
    '/trucking/:id',
    { preHandler: requireStaffPermissions('trucking.manage', 'trucking.costs.view') },
    async (request) => {
      const id = Number((request.params as { id: string }).id);
      const body = updateTruckingSchema.parse(request.body);
      const [existing] = await ctx.db.select().from(trucking).where(eq(trucking.id, id)).limit(1);
      if (!existing) throw Errors.notFound('Trucking record not found.');
      assertWarehouseReadable(request.auth!, existing.warehouseId);

      const locked = await isExpenseBillingLocked(ctx, existing);
      if ((locked || body.unmark_billed) && !request.auth!.permissions.has('billing.lock.override')) {
        throw Errors.conflict('This trucking record is billing-locked. billing.lock.override is required.');
      }

      const nextWh =
        body.warehouse_id !== undefined
          ? resolveWarehouseForWrite(request.auth!, body.warehouse_id, true)!
          : existing.warehouseId;

      const updated = await ctx.db.transaction(async (tx) => {
        const rows = await tx
          .update(trucking)
          .set({
            billCustomerId: body.bill_customer_id ?? existing.billCustomerId,
            billCustomerName: body.bill_customer_name ?? existing.billCustomerName,
            warehouseId: nextWh,
            proNumber: body.pro_number !== undefined ? body.pro_number || null : existing.proNumber,
            description: body.description !== undefined ? body.description || null : existing.description,
            extensivTransactionId: body.extensiv_transaction_id ?? existing.extensivTransactionId,
            carrierOrderNumber: body.carrier_order_number ?? existing.carrierOrderNumber,
            ticketReference: body.ticket_reference ?? existing.ticketReference,
            cost: body.cost !== undefined ? body.cost.toFixed(2) : existing.cost,
            priceQuoted: body.price_quoted !== undefined ? body.price_quoted.toFixed(2) : existing.priceQuoted,
            priceBilled: body.price_billed !== undefined ? body.price_billed.toFixed(2) : existing.priceBilled,
            deliveryStatus: body.delivery_status ?? existing.deliveryStatus,
            billedManually: body.unmark_billed ? false : existing.billedManually,
            invoiceDetail: body.unmark_billed ? null : existing.invoiceDetail,
            version: existing.version + 1,
            updatedAt: new Date(),
          })
          .where(and(eq(trucking.id, id), eq(trucking.version, body.version)))
          .returning();

        if (rows.length === 0) {
          throw Errors.conflict('This trucking record was modified by another user. Please refresh.');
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
          action: 'trucking.lock_override.updated',
          targetType: 'trucking',
          targetId: id,
          requestId: request.id,
          ipAddress: request.ip,
          beforeState: { price_billed: existing.priceBilled, billed_manually: existing.billedManually },
          afterState: { price_billed: updated.priceBilled, billed_manually: updated.billedManually },
        });
      }
      return updated;
    },
  );

  app.post('/trucking/:id/mark-billed', { preHandler: requireStaffPermissions('trucking.manage') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const body = markBilledSchema.parse(request.body);
    const [existing] = await ctx.db.select().from(trucking).where(eq(trucking.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Trucking record not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);

    if (existing.invoiceId !== null) {
      throw Errors.conflict('Trucking row is linked to a local invoice. Unlink it from the invoice first.');
    }
    if (existing.billedManually || (existing.invoiceDetail && existing.invoiceDetail.trim() !== '')) {
      throw Errors.conflict('Trucking row is already marked billed.');
    }

    const [updated] = await ctx.db
      .update(trucking)
      .set({
        billedManually: true,
        invoiceDetail: body.invoice_detail,
        version: existing.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(trucking.id, id))
      .returning();

    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'trucking.marked_billed',
      targetType: 'trucking',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
      afterState: { invoice_detail: body.invoice_detail },
    });
    return updated;
  });

  app.delete('/trucking/:id', { preHandler: requireStaffPermissions('trucking.manage') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const [existing] = await ctx.db.select().from(trucking).where(eq(trucking.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Trucking record not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);

    const locked = await isExpenseBillingLocked(ctx, existing);
    if (locked && !request.auth!.permissions.has('billing.lock.override')) {
      throw Errors.conflict('This trucking record is billing-locked. billing.lock.override is required.');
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
      await tx.delete(trucking).where(eq(trucking.id, id));
      if (existing.invoiceId) {
        await recalculateInvoiceTotalTx(tx, existing.invoiceId);
      }
    });

    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: locked ? 'trucking.lock_override.deleted' : 'trucking.deleted',
      targetType: 'trucking',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
      beforeState: { bill_customer_name: existing.billCustomerName, price_billed: existing.priceBilled },
    });
    return { ok: true };
  });

  // ===========================
  // INVOICES & TWO-PHASE BILL.COM PUSH
  // ===========================
  app.get('/invoices', { preHandler: requireStaffPermissions('invoices.view') }, async (request) => {
    const raw = request.query as Record<string, string | undefined>;
    const query = paginationQuerySchema.parse(raw);
    const offset = (query.page - 1) * query.page_size;
    const allowedWh = getAllowedWarehouseIds(request.auth!);

    const defaultRange = getCurrentMonthRange(ctx.config.APP_TIMEZONE);
    const dateFrom = raw.all_dates === 'true' ? undefined : raw.date_from ?? defaultRange.from;
    const dateTo = raw.all_dates === 'true' ? undefined : raw.date_to ?? defaultRange.to;

    const conditions = [];
    if (dateFrom) conditions.push(sql`${invoices.createdAt}::date >= ${dateFrom}::date`);
    if (dateTo) conditions.push(sql`${invoices.createdAt}::date <= ${dateTo}::date`);
    if (raw.warehouse_id) {
      const whId = Number(raw.warehouse_id);
      if (allowedWh !== null && !allowedWh.includes(whId)) conditions.push(sql`FALSE`);
      else conditions.push(eq(invoices.warehouseId, whId));
    } else if (allowedWh !== null) {
      conditions.push(allowedWh.length ? inArray(invoices.warehouseId, allowedWh) : sql`FALSE`);
    }
    if (query.q) {
      const pattern = `%${query.q}%`;
      conditions.push(
        or(ilike(invoices.billCustomerName, pattern), ilike(invoices.description, pattern)),
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const [{ total } = { total: 0 }] = await ctx.db
      .select({ total: count() })
      .from(invoices)
      .where(whereClause);

    const rows = await ctx.db
      .select({
        id: invoices.id,
        bill_customer_id: invoices.billCustomerId,
        bill_customer_name: invoices.billCustomerName,
        warehouse_id: invoices.warehouseId,
        warehouse_name: warehouses.name,
        date_from: invoices.dateFrom,
        date_to: invoices.dateTo,
        description: invoices.description,
        total: invoices.total,
        push_status: invoices.pushStatus,
        invoice_in_bill: invoices.invoiceInBill,
        invoice_number_in_bill: invoices.invoiceNumberInBill,
        pushed_at: invoices.pushedAt,
        version: invoices.version,
        created_at: invoices.createdAt,
      })
      .from(invoices)
      .innerJoin(warehouses, eq(invoices.warehouseId, warehouses.id))
      .where(whereClause)
      .orderBy(desc(invoices.createdAt), desc(invoices.id))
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

  app.get('/invoices/:id', { preHandler: requireStaffPermissions('invoices.view') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const [inv] = await ctx.db
      .select({
        id: invoices.id,
        bill_customer_id: invoices.billCustomerId,
        bill_customer_name: invoices.billCustomerName,
        warehouse_id: invoices.warehouseId,
        warehouse_name: warehouses.name,
        date_from: invoices.dateFrom,
        date_to: invoices.dateTo,
        description: invoices.description,
        total: invoices.total,
        push_status: invoices.pushStatus,
        push_target_bill_invoice_id: invoices.pushTargetBillInvoiceId,
        push_error: invoices.pushError,
        invoice_in_bill: invoices.invoiceInBill,
        invoice_number_in_bill: invoices.invoiceNumberInBill,
        pushed_at: invoices.pushedAt,
        pushed_by: invoices.pushedBy,
        version: invoices.version,
        created_at: invoices.createdAt,
      })
      .from(invoices)
      .innerJoin(warehouses, eq(invoices.warehouseId, warehouses.id))
      .where(eq(invoices.id, id))
      .limit(1);
    if (!inv) throw Errors.notFound('Invoice not found.');
    assertWarehouseReadable(request.auth!, inv.warehouse_id);

    const linkedProjects = await ctx.db.select().from(projects).where(eq(projects.invoiceId, id));
    const pIds = linkedProjects.map((p) => p.id);
    const items =
      pIds.length > 0
        ? await ctx.db.select().from(projectItems).where(inArray(projectItems.projectId, pIds))
        : [];
    const linkedTrucking = await ctx.db.select().from(trucking).where(eq(trucking.invoiceId, id));
    const linkedCharges = await ctx.db
      .select()
      .from(billableCharges)
      .where(eq(billableCharges.invoiceId, id));

    const canSeeCosts = request.auth!.permissions.has('trucking.costs.view');
    return {
      ...inv,
      projects: linkedProjects.map((p) => ({
        ...p,
        items: items.filter((i) => i.projectId === p.id),
      })),
      trucking: linkedTrucking.map((t) => {
        if (canSeeCosts) return t;
        const { cost: _c, priceQuoted: _q, ...redacted } = t;
        return redacted;
      }),
      billable_charges: linkedCharges,
    };
  });

  app.post('/invoices', { preHandler: requireStaffPermissions('invoices.manage') }, async (request, reply) => {
    const body = createInvoiceSchema.parse(request.body);
    const warehouseId = resolveWarehouseForWrite(request.auth!, body.warehouse_id, true)!;

    const created = await ctx.db.transaction(async (tx) => {
      // Lock & verify selected projects are still uninvoiced and unbilled (SELECT ... FOR UPDATE)
      if (body.project_ids.length > 0) {
        const lockedP = await tx
          .select()
          .from(projects)
          .where(inArray(projects.id, body.project_ids))
          .for('update');
        if (lockedP.length !== body.project_ids.length) {
          throw Errors.badRequest('One or more selected projects do not exist.');
        }
        for (const p of lockedP) {
          if (
            p.invoiceId !== null ||
            p.billedManually ||
            (p.invoiceDetail && p.invoiceDetail.trim() !== '')
          ) {
            throw Errors.conflict(`Project #${p.id} is already linked to an invoice or marked billed.`);
          }
          if (p.billCustomerId !== body.bill_customer_id || p.warehouseId !== warehouseId) {
            throw Errors.badRequest(`Project #${p.id} does not match invoice customer or warehouse.`);
          }
        }
      }

      if (body.trucking_ids.length > 0) {
        const lockedT = await tx
          .select()
          .from(trucking)
          .where(inArray(trucking.id, body.trucking_ids))
          .for('update');
        if (lockedT.length !== body.trucking_ids.length) {
          throw Errors.badRequest('One or more selected trucking rows do not exist.');
        }
        for (const t of lockedT) {
          if (
            t.invoiceId !== null ||
            t.billedManually ||
            (t.invoiceDetail && t.invoiceDetail.trim() !== '')
          ) {
            throw Errors.conflict(`Trucking #${t.id} is already linked to an invoice or marked billed.`);
          }
          if (t.billCustomerId !== body.bill_customer_id || t.warehouseId !== warehouseId) {
            throw Errors.badRequest(`Trucking #${t.id} does not match invoice customer or warehouse.`);
          }
        }
      }

      if (body.billable_charge_ids.length > 0) {
        const lockedC = await tx
          .select()
          .from(billableCharges)
          .where(inArray(billableCharges.id, body.billable_charge_ids))
          .for('update');
        if (lockedC.length !== body.billable_charge_ids.length) {
          throw Errors.badRequest('One or more selected billable charges do not exist.');
        }
        for (const c of lockedC) {
          if (c.invoiceId !== null || c.billedManually) {
            throw Errors.conflict(`Billable charge #${c.id} is already invoiced or billed.`);
          }
        }
      }

      const [inv] = await tx
        .insert(invoices)
        .values({
          billCustomerId: body.bill_customer_id,
          billCustomerName: body.bill_customer_name,
          warehouseId,
          dateFrom: body.date_from,
          dateTo: body.date_to,
          description: body.description || null,
          total: '0.00',
          pushStatus: 'none',
        })
        .returning();

      if (body.project_ids.length > 0) {
        await tx
          .update(projects)
          .set({ invoiceId: inv!.id, updatedAt: new Date() })
          .where(inArray(projects.id, body.project_ids));
      }
      if (body.trucking_ids.length > 0) {
        await tx
          .update(trucking)
          .set({ invoiceId: inv!.id, updatedAt: new Date() })
          .where(inArray(trucking.id, body.trucking_ids));
      }
      if (body.billable_charge_ids.length > 0) {
        await tx
          .update(billableCharges)
          .set({ invoiceId: inv!.id, updatedAt: new Date() })
          .where(inArray(billableCharges.id, body.billable_charge_ids));
      }

      const total = await recalculateInvoiceTotalTx(tx, inv!.id);
      return { ...inv!, total };
    });

    return reply.status(201).send(created);
  });

  app.patch('/invoices/:id', { preHandler: requireStaffPermissions('invoices.manage') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const body = updateInvoiceSchema.parse(request.body);

    const [existing] = await ctx.db.select().from(invoices).where(eq(invoices.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Invoice not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);

    const isPushed = existing.pushStatus === 'pushed' || !!existing.invoiceInBill;
    if (isPushed && !request.auth!.permissions.has('billing.lock.override')) {
      throw Errors.conflict('Pushed invoices are locked. billing.lock.override is required.');
    }
    if (existing.pushStatus === 'pending') {
      throw Errors.conflict('Invoice push is currently pending reconciliation.');
    }

    const updated = await ctx.db.transaction(async (tx) => {
      // Unlink previously linked rows that are no longer selected
      await tx
        .update(projects)
        .set({ invoiceId: null, invoiceDetail: null, updatedAt: new Date() })
        .where(eq(projects.invoiceId, id));
      await tx
        .update(trucking)
        .set({ invoiceId: null, invoiceDetail: null, updatedAt: new Date() })
        .where(eq(trucking.invoiceId, id));
      await tx
        .update(billableCharges)
        .set({ invoiceId: null, invoiceDetail: null, updatedAt: new Date() })
        .where(eq(billableCharges.invoiceId, id));

      if (body.project_ids.length > 0) {
        const lockedP = await tx
          .select()
          .from(projects)
          .where(inArray(projects.id, body.project_ids))
          .for('update');
        for (const p of lockedP) {
          if (p.invoiceId !== null || p.billedManually) {
            throw Errors.conflict(`Project #${p.id} is already linked to another invoice or billed.`);
          }
          if (p.billCustomerId !== existing.billCustomerId || p.warehouseId !== existing.warehouseId) {
            throw Errors.badRequest(`Project #${p.id} does not match invoice customer/warehouse.`);
          }
        }
        await tx
          .update(projects)
          .set({ invoiceId: id, updatedAt: new Date() })
          .where(inArray(projects.id, body.project_ids));
      }

      if (body.trucking_ids.length > 0) {
        const lockedT = await tx
          .select()
          .from(trucking)
          .where(inArray(trucking.id, body.trucking_ids))
          .for('update');
        for (const t of lockedT) {
          if (t.invoiceId !== null || t.billedManually) {
            throw Errors.conflict(`Trucking #${t.id} is already linked to another invoice or billed.`);
          }
          if (t.billCustomerId !== existing.billCustomerId || t.warehouseId !== existing.warehouseId) {
            throw Errors.badRequest(`Trucking #${t.id} does not match invoice customer/warehouse.`);
          }
        }
        await tx
          .update(trucking)
          .set({ invoiceId: id, updatedAt: new Date() })
          .where(inArray(trucking.id, body.trucking_ids));
      }

      if (body.billable_charge_ids.length > 0) {
        const lockedC = await tx
          .select()
          .from(billableCharges)
          .where(inArray(billableCharges.id, body.billable_charge_ids))
          .for('update');
        if (lockedC.length !== body.billable_charge_ids.length) {
          throw Errors.badRequest('One or more selected billable charges do not exist.');
        }
        for (const c of lockedC) {
          if (c.invoiceId !== null && c.invoiceId !== id) {
            throw Errors.conflict(`Billable charge #${c.id} is already linked to another invoice.`);
          }
          if (c.billedManually) {
            throw Errors.conflict(`Billable charge #${c.id} is already marked billed.`);
          }
        }
        await tx
          .update(billableCharges)
          .set({ invoiceId: id, updatedAt: new Date() })
          .where(inArray(billableCharges.id, body.billable_charge_ids));
      }

      const rows = await tx
        .update(invoices)
        .set({
          dateFrom: body.date_from ?? existing.dateFrom,
          dateTo: body.date_to ?? existing.dateTo,
          description: body.description !== undefined ? body.description || null : existing.description,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(invoices.id, id), eq(invoices.version, body.version)))
        .returning();

      if (rows.length === 0) {
        throw Errors.conflict('Invoice version conflict. Please refresh.');
      }

      const total = await recalculateInvoiceTotalTx(tx, id);
      return { ...rows[0]!, total };
    });

    if (isPushed) {
      await writeAuditLog(ctx.db, {
        actorUserId: request.auth!.userId,
        actorEmail: request.auth!.email,
        action: 'invoice.lock_override.updated',
        targetType: 'invoice',
        targetId: id,
        requestId: request.id,
        ipAddress: request.ip,
        beforeState: { total: existing.total, description: existing.description },
        afterState: { total: updated.total, description: updated.description, local_only: true },
      });
    }
    return updated;
  });

  app.delete('/invoices/:id', { preHandler: requireStaffPermissions('invoices.manage') }, async (request) => {
    const id = Number((request.params as { id: string }).id);
    const [existing] = await ctx.db.select().from(invoices).where(eq(invoices.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Invoice not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);

    const isPushed = existing.pushStatus === 'pushed' || !!existing.invoiceInBill;
    if (isPushed && !request.auth!.permissions.has('billing.lock.override')) {
      throw Errors.conflict('Pushed invoices cannot be deleted without billing.lock.override.');
    }

    await ctx.db.transaction(async (tx) => {
      await tx
        .update(projects)
        .set({ invoiceId: null, invoiceDetail: null, updatedAt: new Date() })
        .where(eq(projects.invoiceId, id));
      await tx
        .update(trucking)
        .set({ invoiceId: null, invoiceDetail: null, updatedAt: new Date() })
        .where(eq(trucking.invoiceId, id));
      await tx
        .update(billableCharges)
        .set({ invoiceId: null, invoiceDetail: null, updatedAt: new Date() })
        .where(eq(billableCharges.invoiceId, id));
      await tx.delete(invoices).where(eq(invoices.id, id));
    });

    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: isPushed ? 'invoice.lock_override.deleted' : 'invoice.deleted',
      targetType: 'invoice',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
      beforeState: {
        bill_customer_name: existing.billCustomerName,
        total: existing.total,
        invoice_in_bill: existing.invoiceInBill,
      },
    });
    return { ok: true };
  });

  // Two-phase durable push to Bill.com (Section 7.7)
  app.post(
    '/invoices/:id/push-to-bill',
    { preHandler: requireStaffPermissions('invoices.push', 'bill.catalog.read') },
    async (request) => {
      const id = Number((request.params as { id: string }).id);
      const body = pushInvoiceToBillSchema.parse(request.body);

      const lockKey = `whrep:lock:invoice_push:${id}`;
      let lockAcquired = true;
      if (ctx.redis) {
        const res = await ctx.redis.set(lockKey, body.idempotency_key, 'EX', 60, 'NX');
        lockAcquired = res === 'OK';
      }
      if (!lockAcquired) {
        throw Errors.conflict('A push for this invoice is already in progress.');
      }

      try {
        // Idempotency check
        const [existingKey] = await ctx.db
          .select()
          .from(idempotencyKeys)
          .where(eq(idempotencyKeys.key, body.idempotency_key))
          .limit(1);
        if (existingKey?.status === 'completed' && existingKey.responseBody) {
          return existingKey.responseBody;
        }
        if (existingKey?.status === 'pending') {
          throw Errors.conflict('Push request with this idempotency key is still pending reconciliation.');
        }

        const [inv] = await ctx.db.select().from(invoices).where(eq(invoices.id, id)).limit(1);
        if (!inv) throw Errors.notFound('Invoice not found.');
        assertWarehouseReadable(request.auth!, inv.warehouseId);

        if (inv.pushStatus === 'pushed' || inv.invoiceInBill) {
          throw Errors.conflict('Invoice has already been pushed to Bill.com.');
        }
        if (inv.pushStatus === 'pending') {
          throw Errors.conflict(
            'A previous push attempt did not finish cleanly. Run reconcile-push against the target Bill.com draft before retrying.',
          );
        }

        // Build lines from linked projects, trucking, and billable charges
        const linkedProjects = await ctx.db.select().from(projects).where(eq(projects.invoiceId, id));
        const pIds = linkedProjects.map((p) => p.id);
        const pItems =
          pIds.length > 0
            ? await ctx.db.select().from(projectItems).where(inArray(projectItems.projectId, pIds))
            : [];
        const linkedTrucking = await ctx.db.select().from(trucking).where(eq(trucking.invoiceId, id));
        const linkedCharges = await ctx.db
          .select()
          .from(billableCharges)
          .where(eq(billableCharges.invoiceId, id));

        const lines: BillPushLine[] = [];
        const projNotesById = new Map(linkedProjects.map((p) => [p.id, p.notes || '---']));
        for (const item of pItems) {
          lines.push({
            itemId: item.billItemId,
            quantity: item.quantity,
            price: Number(item.unitPrice),
            description: projNotesById.get(item.projectId) || '---',
          });
        }
        if (linkedTrucking.length > 0) {
          const truckingItemId = ctx.config.BILL_TRUCKING_ITEM_ID || 'bill-item-trucking';
          for (const t of linkedTrucking) {
            lines.push({
              itemId: truckingItemId,
              quantity: 1,
              price: Number(t.priceBilled),
              description: t.description || '---',
            });
          }
        }
        if (linkedCharges.length > 0) {
          const codeIds = Array.from(new Set(linkedCharges.map((c) => c.billingCodeId)));
          const codes = await ctx.db
            .select()
            .from(billingCodes)
            .where(inArray(billingCodes.id, codeIds));
          const codeMap = new Map(codes.map((c) => [c.id, c]));
          for (const c of linkedCharges) {
            const bCode = codeMap.get(c.billingCodeId);
            if (!bCode?.billItemId) {
              throw Errors.badRequest(`Billing code "${bCode?.code ?? c.billingCodeId}" has no Bill.com item id mapped.`);
            }
            lines.push({
              itemId: bCode.billItemId,
              quantity: Number(c.quantity),
              price: Number(c.unitPrice),
              description: c.description || '---',
            });
          }
        }

        if (lines.length === 0) {
          throw Errors.badRequest('Invoice has no billable lines to push.');
        }

        // Phase 1: Durable pre-push intent commit BEFORE calling Bill.com
        await ctx.db.transaction(async (tx) => {
          await tx
            .insert(idempotencyKeys)
            .values({ key: body.idempotency_key, scope: `invoice_push:${id}`, status: 'pending' })
            .onConflictDoUpdate({
              target: idempotencyKeys.key,
              set: { status: 'pending', updatedAt: new Date() },
            });
          await tx
            .update(invoices)
            .set({
              pushStatus: 'pending',
              pushTargetBillInvoiceId: body.bill_draft_invoice_id,
              pushError: null,
              updatedAt: new Date(),
            })
            .where(eq(invoices.id, id));
        });

        // External HTTP update to Bill.com
        let updatedDraft;
        try {
          updatedDraft = await ctx.billClient.appendLinesToDraft(body.bill_draft_invoice_id, lines);
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Bill.com push failed.';
          await ctx.db.transaction(async (tx) => {
            await tx
              .update(invoices)
              .set({ pushStatus: 'failed', pushError: message, updatedAt: new Date() })
              .where(eq(invoices.id, id));
            await tx
              .update(idempotencyKeys)
              .set({ status: 'failed', updatedAt: new Date() })
              .where(eq(idempotencyKeys.key, body.idempotency_key));
          });
          throw err;
        }

        // Phase 2: Commit pushed state & copy Bill invoice number onto linked rows in one transaction
        const pushedAt = new Date();
        const responsePayload = {
          id,
          push_status: 'pushed',
          invoice_in_bill: updatedDraft.id,
          invoice_number_in_bill: updatedDraft.invoiceNumber,
          pushed_at: pushedAt.toISOString(),
          lines_appended: lines.length,
        };

        await ctx.db.transaction(async (tx) => {
          await tx
            .update(invoices)
            .set({
              pushStatus: 'pushed',
              invoiceInBill: updatedDraft.id,
              invoiceNumberInBill: updatedDraft.invoiceNumber,
              pushedAt,
              pushedBy: request.auth!.userId,
              pushError: null,
              version: inv.version + 1,
              updatedAt: pushedAt,
            })
            .where(eq(invoices.id, id));

          await tx
            .update(projects)
            .set({ invoiceDetail: updatedDraft.invoiceNumber, updatedAt: pushedAt })
            .where(eq(projects.invoiceId, id));
          await tx
            .update(trucking)
            .set({ invoiceDetail: updatedDraft.invoiceNumber, updatedAt: pushedAt })
            .where(eq(trucking.invoiceId, id));
          await tx
            .update(billableCharges)
            .set({ invoiceDetail: updatedDraft.invoiceNumber, updatedAt: pushedAt })
            .where(eq(billableCharges.invoiceId, id));

          await tx
            .update(idempotencyKeys)
            .set({
              status: 'completed',
              responseStatus: 200,
              responseBody: responsePayload,
              updatedAt: pushedAt,
            })
            .where(eq(idempotencyKeys.key, body.idempotency_key));
        });

        await writeAuditLog(ctx.db, {
          actorUserId: request.auth!.userId,
          actorEmail: request.auth!.email,
          action: 'invoice.pushed_to_bill',
          targetType: 'invoice',
          targetId: id,
          requestId: request.id,
          ipAddress: request.ip,
          afterState: responsePayload,
        });

        return responsePayload;
      } finally {
        if (ctx.redis) {
          await ctx.redis.del(lockKey).catch(() => undefined);
        }
      }
    },
  );

  app.post(
    '/invoices/:id/reconcile-push',
    { preHandler: requireStaffPermissions('invoices.push', 'bill.catalog.read') },
    async (request) => {
      const id = Number((request.params as { id: string }).id);
      const body = (request.body as { confirm_applied?: boolean } | undefined) ?? {};
      const [inv] = await ctx.db.select().from(invoices).where(eq(invoices.id, id)).limit(1);
      if (!inv) throw Errors.notFound('Invoice not found.');
      assertWarehouseReadable(request.auth!, inv.warehouseId);

      if (inv.pushStatus !== 'pending' && inv.pushStatus !== 'failed') {
        throw Errors.conflict('Only pending or failed invoice pushes require reconciliation.');
      }
      if (!inv.pushTargetBillInvoiceId) {
        throw Errors.badRequest('No target Bill.com draft invoice recorded.');
      }

      const draft = await ctx.billClient.getInvoice(inv.pushTargetBillInvoiceId);
      if (body.confirm_applied === true) {
        const now = new Date();
        await ctx.db.transaction(async (tx) => {
          await tx
            .update(invoices)
            .set({
              pushStatus: 'pushed',
              invoiceInBill: draft.id,
              invoiceNumberInBill: draft.invoiceNumber,
              pushedAt: now,
              pushedBy: request.auth!.userId,
              pushError: null,
              version: inv.version + 1,
              updatedAt: now,
            })
            .where(eq(invoices.id, id));
          await tx
            .update(projects)
            .set({ invoiceDetail: draft.invoiceNumber, updatedAt: now })
            .where(eq(projects.invoiceId, id));
          await tx
            .update(trucking)
            .set({ invoiceDetail: draft.invoiceNumber, updatedAt: now })
            .where(eq(trucking.invoiceId, id));
        });
        return { reconciled: true, push_status: 'pushed', draft };
      }
      if (body.confirm_applied === false) {
        await ctx.db
          .update(invoices)
          .set({ pushStatus: 'none', pushError: null, updatedAt: new Date() })
          .where(eq(invoices.id, id));
        return { reconciled: true, push_status: 'none', draft };
      }

      return { reconciled: false, current_push_status: inv.pushStatus, draft };
    },
  );

  // ===========================
  // BILL.COM PROXY ENDPOINTS
  // ===========================
  app.get('/bill/customers', { preHandler: requireStaffPermissions('bill.catalog.read') }, async (request) => {
    const force = (request.query as { force_refresh?: string }).force_refresh === 'true';
    const items = await ctx.billClient.listCustomers(force);
    return { items };
  });

  app.get('/bill/items', { preHandler: requireStaffPermissions('bill.catalog.read') }, async (request) => {
    const force = (request.query as { force_refresh?: string }).force_refresh === 'true';
    const items = await ctx.billClient.listItems(force);
    return { items };
  });

  app.post('/bill/items', { preHandler: requireStaffPermissions('bill.catalog.manage') }, async (request, reply) => {
    const body = createBillItemSchema.parse(request.body);
    const created = await ctx.billClient.createItem(body);
    return reply.status(201).send(created);
  });

  app.get('/bill/invoices', { preHandler: requireStaffPermissions('bill.catalog.read') }, async (request) => {
    const customerId = (request.query as { customer_id?: string }).customer_id;
    if (!customerId) throw Errors.badRequest('customer_id query parameter is required.');
    const items = await ctx.billClient.listDraftInvoices(customerId);
    return { items };
  });

  app.post('/bill/invoices', { preHandler: requireStaffPermissions('invoices.push') }, async (request, reply) => {
    const body = createBillDraftInvoiceSchema.parse(request.body);
    const created = await ctx.billClient.createDraftInvoice({
      customerId: body.customer_id,
      invoiceNumber: body.invoice_number,
      invoiceDate: body.invoice_date,
      dueDate: body.due_date,
    });
    return reply.status(201).send(created);
  });

  app.get('/bill/invoices/:id', { preHandler: requireStaffPermissions('bill.catalog.read') }, async (request) => {
    const id = (request.params as { id: string }).id;
    return ctx.billClient.getInvoice(id);
  });

  // ===========================
  // EXTENSIV CHARGES EXPORT (POST + legacy GET, supports session & scoped API key)
  // ===========================
  app.post(
    '/extensiv/charges-csv',
    { preHandler: requireStaffPermissions('extensiv.export') },
    async (request, reply) => {
      const rl = await ctx.rateLimiter.consume(
        `export:extensiv:${request.auth!.userId ?? request.auth!.apiKeyId ?? request.ip}`,
        10,
        60,
      );
      if (!rl.allowed) throw Errors.tooManyRequests();
      const filters = extensivExportFilterSchema.parse(request.body ?? {});
      const csv = await ctx.extensivClient.exportChargesCsv(filters);
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="extensiv-charges.csv"')
        .header('X-Content-Type-Options', 'nosniff')
        .send(csv);
    },
  );

  app.get(
    '/extensiv/charges-csv',
    { preHandler: requireStaffPermissions('extensiv.export') },
    async (request, reply) => {
      const rl = await ctx.rateLimiter.consume(
        `export:extensiv:${request.auth!.userId ?? request.auth!.apiKeyId ?? request.ip}`,
        10,
        60,
      );
      if (!rl.allowed) throw Errors.tooManyRequests();
      const raw = request.query as Record<string, string | string[] | undefined>;
      const toArr = (v: string | string[] | undefined) =>
        v === undefined ? undefined : Array.isArray(v) ? v : v.split(',').filter(Boolean);
      const filters = extensivExportFilterSchema.parse({
        warehouses: toArr(raw.warehouses),
        transaction_type: typeof raw.transaction_type === 'string' ? raw.transaction_type : undefined,
        statuses: toArr(raw.statuses),
        category: typeof raw.category === 'string' ? raw.category : undefined,
        charge_ids: toArr(raw.charge_ids),
        created_from: typeof raw.created_from === 'string' ? raw.created_from : undefined,
        created_to: typeof raw.created_to === 'string' ? raw.created_to : undefined,
        confirmed_from: typeof raw.confirmed_from === 'string' ? raw.confirmed_from : undefined,
        confirmed_to: typeof raw.confirmed_to === 'string' ? raw.confirmed_to : undefined,
        invoice_number: typeof raw.invoice_number === 'string' ? raw.invoice_number : undefined,
        event_id: typeof raw.event_id === 'string' ? raw.event_id : undefined,
        transaction_id: typeof raw.transaction_id === 'string' ? raw.transaction_id : undefined,
        customer_name: typeof raw.customer_name === 'string' ? raw.customer_name : undefined,
        customer_id: typeof raw.customer_id === 'string' ? raw.customer_id : undefined,
      });
      const csv = await ctx.extensivClient.exportChargesCsv(filters);
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="extensiv-charges.csv"')
        .header('X-Content-Type-Options', 'nosniff')
        .send(csv);
    },
  );
}
