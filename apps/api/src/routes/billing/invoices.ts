import type { FastifyInstance } from 'fastify';
import { and, count, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import {
  createInvoiceSchema,
  paginationQuerySchema,
  pushInvoiceToBillSchema,
  updateInvoiceSchema,
} from '@whrep/contracts';
import {
  billableCharges,
  billingCodes,
  idempotencyKeys,
  invoices,
  projectItems,
  projects,
  trucking,
  warehouses,
} from '@whrep/db';
import type { AppContext } from '../../context.js';
import { writeAuditLog } from '../../lib/audit.js';
import type { BillPushLine } from '../../lib/bill-client.js';
import { Errors } from '../../lib/errors.js';
import { getCurrentMonthRange } from '../../lib/time.js';
import {
  assertWarehouseReadable,
  getAllowedWarehouseIds,
  requireStaffPermissions,
  resolveWarehouseForWrite,
} from '../../middleware/auth.js';
import { recalculateInvoiceTotalTx } from './shared.js';

export async function registerInvoiceRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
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

}
