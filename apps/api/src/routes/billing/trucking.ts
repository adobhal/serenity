import type { FastifyInstance } from 'fastify';
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  createTruckingSchema,
  markBilledSchema,
  paginationQuerySchema,
  updateTruckingSchema,
} from '@whrep/contracts';
import { trucking, warehouses } from '@whrep/db';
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

export async function registerTruckingRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // ===========================
  // TRUCKING
  // ===========================
  app.get('/trucking', { preHandler: requireStaffPermissions('trucking.view') }, async (request) => {
    const raw = request.query as Record<string, string | undefined>;
    const query = paginationQuerySchema.parse(raw);
    const offset = (query.page - 1) * query.page_size;
    const allowedWh = getAllowedWarehouseIds(request.auth!);
    const canSeeCosts = request.auth!.permissions.has('trucking.costs.view');

    const tz = ctx.config.APP_TIMEZONE;
    const defaultRange = getCurrentMonthRange(tz);
    const dateFrom =
      raw.all_dates === 'true' ? undefined : parseOptionalDateQuery(raw.date_from, 'date_from') ?? defaultRange.from;
    const dateTo =
      raw.all_dates === 'true' ? undefined : parseOptionalDateQuery(raw.date_to, 'date_to') ?? defaultRange.to;

    const conditions = [];
    if (dateFrom) conditions.push(sql`(${trucking.createdAt} AT TIME ZONE ${tz})::date >= ${dateFrom}::date`);
    if (dateTo) conditions.push(sql`(${trucking.createdAt} AT TIME ZONE ${tz})::date <= ${dateTo}::date`);
    const whId = parseOptionalPositiveIntQuery(raw.warehouse_id, 'warehouse_id');
    if (whId !== undefined) {
      if (allowedWh !== null && !allowedWh.includes(whId)) conditions.push(sql`FALSE`);
      else conditions.push(eq(trucking.warehouseId, whId));
    } else if (allowedWh !== null) {
      conditions.push(allowedWh.length ? inArray(trucking.warehouseId, allowedWh) : sql`FALSE`);
    }
    if (raw.bill_customer_id) conditions.push(eq(trucking.billCustomerId, raw.bill_customer_id));
    if (raw.unbilled_only === 'true') {
      const includeInvoiceId = parseOptionalPositiveIntQuery(raw.include_invoice_id, 'include_invoice_id') ?? null;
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
      .orderBy(
        ...(query.sort_by === 'price_billed'
          ? [query.sort_dir === 'asc' ? asc(trucking.priceBilled) : desc(trucking.priceBilled), desc(trucking.id)]
          : query.sort_by === 'customer'
            ? [query.sort_dir === 'asc' ? asc(trucking.billCustomerName) : desc(trucking.billCustomerName), desc(trucking.id)]
            : query.sort_by === 'created_at' && query.sort_dir === 'asc'
              ? [asc(trucking.createdAt), asc(trucking.id)]
              : [desc(trucking.createdAt), desc(trucking.id)]),
      )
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
    const id = parsePositiveIntId((request.params as { id: string }).id, 'trucking ID');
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
      const [wh] = await ctx.db
        .select({ id: warehouses.id })
        .from(warehouses)
        .where(and(eq(warehouses.id, warehouseId), eq(warehouses.status, 'active')))
        .limit(1);
      if (!wh) throw Errors.badRequest('Selected warehouse does not exist or is inactive.');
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
      const id = parsePositiveIntId((request.params as { id: string }).id, 'trucking ID');
      const body = updateTruckingSchema.parse(request.body);
      const [existing] = await ctx.db.select().from(trucking).where(eq(trucking.id, id)).limit(1);
      if (!existing) throw Errors.notFound('Trucking record not found.');
      assertWarehouseReadable(request.auth!, existing.warehouseId);

      const locked = await isExpenseBillingLocked(ctx, existing);
      if ((locked || body.unmark_billed) && !request.auth!.permissions.has('billing.lock.override')) {
        throw Errors.conflict('This trucking record is billing-locked. billing.lock.override is required.');
      }

      if (existing.invoiceId !== null) {
        if (
          (body.bill_customer_id !== undefined && body.bill_customer_id !== existing.billCustomerId) ||
          (body.warehouse_id !== undefined && body.warehouse_id !== existing.warehouseId)
        ) {
          throw Errors.conflict(
            'Unlink this trucking record from its invoice before changing customer or warehouse.',
          );
        }
        if (body.unmark_billed) {
          throw Errors.conflict(
            'Unlink this trucking record from its invoice before unmarking it as billed.',
          );
        }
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
    const id = parsePositiveIntId((request.params as { id: string }).id, 'trucking ID');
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
    const id = parsePositiveIntId((request.params as { id: string }).id, 'trucking ID');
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

}
