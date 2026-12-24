import type { FastifyInstance } from 'fastify';
import { and, asc, count, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import {
  createFbaReceiptSchema,
  createFbaRemovalSchema,
  formatCsvRow,
  paginationQuerySchema,
  updateFbaReceiptSchema,
  updateFbaRemovalSchema,
} from '@whrep/contracts';
import {
  customers,
  fbaRemovalReceipts,
  fbaRemovalSkus,
  fbaRemovals,
  warehouses,
} from '@whrep/db';
import type { AppContext } from '../context.js';
import { shouldForceAsyncExport, SYNC_EXPORT_MAX_ROWS } from '../lib/export-async-policy.js';
import { writeAuditLog } from '../lib/audit.js';
import { Errors } from '../lib/errors.js';
import {
  parseOptionalDateQuery,
  parseOptionalPositiveIntQuery,
  parsePositiveIntId,
} from '../lib/params.js';
import {
  assertWarehouseReadable,
  getAllowedWarehouseIds,
  requireStaffPermissions,
  resolveWarehouseForWrite,
} from '../middleware/auth.js';

type FbaSkuInput = {
  id?: number;
  sku: string;
  quantity: number;
  box_size: string;
  box_weight_lb: number;
  qty_per_box: number;
  boxes: number;
};

function fbaSkuInsertRow(removalId: number, s: FbaSkuInput) {
  return {
    removalId,
    sku: s.sku,
    quantity: s.quantity,
    boxSize: s.box_size,
    boxWeightLb: s.box_weight_lb.toFixed(2),
    qtyPerBox: s.qty_per_box,
    boxes: s.boxes,
  };
}

type SkuWriteExecutor = Pick<AppContext['db'], 'select' | 'insert' | 'update' | 'delete'>;

async function syncFbaRemovalSkus(
  tx: SkuWriteExecutor,
  removalId: number,
  bodySkus: FbaSkuInput[],
): Promise<void> {
  const currentSkus = await tx
    .select()
    .from(fbaRemovalSkus)
    .where(eq(fbaRemovalSkus.removalId, removalId));
  const currentIdSet = new Set(currentSkus.map((c) => c.id));
  const incomingIds = new Set<number>();
  for (const s of bodySkus) {
    if (s.id !== undefined) {
      if (!currentIdSet.has(s.id)) {
        throw Errors.badRequest(`SKU ID ${s.id} does not belong to this FBA removal.`);
      }
      incomingIds.add(s.id);
    }
  }
  const removeIds = currentSkus.filter((cur) => !incomingIds.has(cur.id)).map((cur) => cur.id);
  if (removeIds.length > 0) {
    await tx.delete(fbaRemovalSkus).where(inArray(fbaRemovalSkus.id, removeIds));
  }

  const newRows = bodySkus.filter((s) => !s.id).map((s) => fbaSkuInsertRow(removalId, s));
  if (newRows.length > 0) {
    await tx.insert(fbaRemovalSkus).values(newRows);
  }

  const updates = bodySkus.filter((s): s is FbaSkuInput & { id: number } => !!s.id);
  if (updates.length > 0) {
    await Promise.all(
      updates.map((s) =>
        tx
          .update(fbaRemovalSkus)
          .set({
            sku: s.sku,
            quantity: s.quantity,
            boxSize: s.box_size,
            boxWeightLb: s.box_weight_lb.toFixed(2),
            qtyPerBox: s.qty_per_box,
            boxes: s.boxes,
            updatedAt: new Date(),
          })
          .where(and(eq(fbaRemovalSkus.id, s.id), eq(fbaRemovalSkus.removalId, removalId))),
      ),
    );
  }
}

export async function registerFbaRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/fba-removals', { preHandler: requireStaffPermissions('fba.view') }, async (request) => {
    const raw = request.query as Record<string, string | undefined>;
    const query = paginationQuerySchema.parse(raw);
    const offset = (query.page - 1) * query.page_size;
    const allowedWh = getAllowedWarehouseIds(request.auth!);

    const conditions = [];
    const status = raw.status ?? 'Open';
    if (status === 'Open' || status === 'Complete' || status === 'Canceled') {
      conditions.push(eq(fbaRemovals.status, status));
    }
    const whId = parseOptionalPositiveIntQuery(raw.warehouse_id, 'warehouse_id');
    if (whId !== undefined) {
      if (allowedWh !== null && !allowedWh.includes(whId)) {
        conditions.push(sql`FALSE`);
      } else {
        conditions.push(eq(fbaRemovals.warehouseId, whId));
      }
    } else if (allowedWh !== null) {
      conditions.push(allowedWh.length ? inArray(fbaRemovals.warehouseId, allowedWh) : sql`FALSE`);
    }
    const customerId = parseOptionalPositiveIntQuery(raw.customer_id, 'customer_id');
    if (customerId !== undefined) {
      conditions.push(eq(fbaRemovals.customerId, customerId));
    }
    if (query.q) {
      const pattern = `%${query.q}%`;
      conditions.push(
        or(
          ilike(fbaRemovals.reference, pattern),
          ilike(customers.name, pattern),
          ilike(warehouses.name, pattern),
        ),
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const [{ total } = { total: 0 }] = await ctx.db
      .select({ total: count() })
      .from(fbaRemovals)
      .innerJoin(customers, eq(fbaRemovals.customerId, customers.id))
      .innerJoin(warehouses, eq(fbaRemovals.warehouseId, warehouses.id))
      .where(whereClause);

    const rows = await ctx.db
      .select({
        id: fbaRemovals.id,
        customer_id: fbaRemovals.customerId,
        customer_name: customers.name,
        warehouse_id: fbaRemovals.warehouseId,
        warehouse_name: warehouses.name,
        reference: fbaRemovals.reference,
        status: fbaRemovals.status,
        version: fbaRemovals.version,
        created_at: fbaRemovals.createdAt,
        updated_at: fbaRemovals.updatedAt,
      })
      .from(fbaRemovals)
      .innerJoin(customers, eq(fbaRemovals.customerId, customers.id))
      .innerJoin(warehouses, eq(fbaRemovals.warehouseId, warehouses.id))
      .where(whereClause)
      .orderBy(
        ...(query.sort_by === 'reference'
          ? [query.sort_dir === 'asc' ? asc(fbaRemovals.reference) : desc(fbaRemovals.reference), desc(fbaRemovals.id)]
          : query.sort_by === 'customer'
            ? [query.sort_dir === 'asc' ? asc(customers.name) : desc(customers.name), desc(fbaRemovals.id)]
            : query.sort_by === 'status'
              ? [query.sort_dir === 'asc' ? asc(fbaRemovals.status) : desc(fbaRemovals.status), desc(fbaRemovals.id)]
              : query.sort_by === 'created_at' && query.sort_dir === 'asc'
                ? [asc(fbaRemovals.createdAt), asc(fbaRemovals.id)]
                : [desc(fbaRemovals.createdAt), desc(fbaRemovals.id)]),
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

  app.get(
    '/fba-removals/report-by-sku',
    { preHandler: requireStaffPermissions('fba.report') },
    async (request, reply) => {
      const rl = await ctx.rateLimiter.consume(`export:fba:${request.auth!.userId ?? request.ip}`, 10, 60);
      if (!rl.allowed) throw Errors.tooManyRequests();

      const raw = request.query as Record<string, string | undefined>;
      const allowedWh = getAllowedWarehouseIds(request.auth!);
      const conditions = [];

      if (raw.status && ['Open', 'Complete', 'Canceled'].includes(raw.status)) {
        conditions.push(eq(fbaRemovals.status, raw.status));
      }
      const reportCustId = parseOptionalPositiveIntQuery(raw.customer_id, 'customer_id');
      if (reportCustId !== undefined) {
        conditions.push(eq(fbaRemovals.customerId, reportCustId));
      }
      const reportWhId = parseOptionalPositiveIntQuery(raw.warehouse_id, 'warehouse_id');
      if (reportWhId !== undefined) {
        if (allowedWh !== null && !allowedWh.includes(reportWhId)) {
          conditions.push(sql`FALSE`);
        } else {
          conditions.push(eq(fbaRemovals.warehouseId, reportWhId));
        }
      } else if (allowedWh !== null) {
        conditions.push(allowedWh.length ? inArray(fbaRemovals.warehouseId, allowedWh) : sql`FALSE`);
      }

      const dateFrom = parseOptionalDateQuery(raw.date_from, 'date_from');
      const dateTo = parseOptionalDateQuery(raw.date_to, 'date_to');
      if (dateFrom || dateTo) {
        const tz = ctx.config.APP_TIMEZONE;
        // Migrated removals without a trustworthy creation date are excluded when date filter is active
        conditions.push(eq(fbaRemovals.hasTrustworthyCreatedAt, true));
        if (dateFrom) {
          conditions.push(sql`(${fbaRemovals.createdAt} AT TIME ZONE ${tz})::date >= ${dateFrom}::date`);
        }
        if (dateTo) {
          conditions.push(sql`(${fbaRemovals.createdAt} AT TIME ZONE ${tz})::date <= ${dateTo}::date`);
        }
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
      if (shouldForceAsyncExport(raw.date_from, raw.date_to, undefined)) {
        throw Errors.conflict(
          'SKU report date range is too large for synchronous download. Narrow the date filter or export in smaller ranges.',
        );
      }
      const [{ total } = { total: 0 }] = await ctx.db
        .select({ total: count() })
        .from(fbaRemovals)
        .innerJoin(fbaRemovalSkus, eq(fbaRemovalSkus.removalId, fbaRemovals.id))
        .where(whereClause);
      if (total > SYNC_EXPORT_MAX_ROWS) {
        throw Errors.conflict(
          `SKU report matches ${total} rows (limit ${SYNC_EXPORT_MAX_ROWS}). Narrow filters and retry.`,
        );
      }

      const rows = await ctx.db
        .select({
          customerName: customers.name,
          warehouseName: warehouses.name,
          reference: fbaRemovals.reference,
          status: fbaRemovals.status,
          sku: fbaRemovalSkus.sku,
          quantity: fbaRemovalSkus.quantity,
          boxSize: fbaRemovalSkus.boxSize,
          boxWeightLb: fbaRemovalSkus.boxWeightLb,
          qtyPerBox: fbaRemovalSkus.qtyPerBox,
          boxes: fbaRemovalSkus.boxes,
        })
        .from(fbaRemovalSkus)
        .innerJoin(fbaRemovals, eq(fbaRemovalSkus.removalId, fbaRemovals.id))
        .innerJoin(customers, eq(fbaRemovals.customerId, customers.id))
        .innerJoin(warehouses, eq(fbaRemovals.warehouseId, warehouses.id))
        .where(whereClause)
        .orderBy(desc(fbaRemovals.createdAt), fbaRemovalSkus.sku);

      const header = formatCsvRow(
        [
          'Customer',
          'Warehouse',
          'Reference',
          'Status',
          'SKU',
          'Quantity',
          'Box Size',
          'Box Weight (lb)',
          'Quantity Per Box',
          'Boxes',
        ],
        { neutralize: false },
      );

      const lines = rows.map((r) =>
        formatCsvRow(
          [
            r.customerName,
            r.warehouseName,
            r.reference,
            r.status,
            r.sku,
            r.quantity,
            r.boxSize,
            r.boxWeightLb,
            r.qtyPerBox,
            r.boxes,
          ],
          { neutralize: true },
        ),
      );

      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="fba-removals-by-sku.csv"')
        .header('X-Content-Type-Options', 'nosniff')
        .send(header + lines.join(''));
    },
  );

  app.get('/fba-removals/:id', { preHandler: requireStaffPermissions('fba.view') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'FBA removal ID');
    const [removal] = await ctx.db
      .select({
        id: fbaRemovals.id,
        customer_id: fbaRemovals.customerId,
        customer_name: customers.name,
        warehouse_id: fbaRemovals.warehouseId,
        warehouse_name: warehouses.name,
        reference: fbaRemovals.reference,
        status: fbaRemovals.status,
        version: fbaRemovals.version,
        created_at: fbaRemovals.createdAt,
        updated_at: fbaRemovals.updatedAt,
      })
      .from(fbaRemovals)
      .innerJoin(customers, eq(fbaRemovals.customerId, customers.id))
      .innerJoin(warehouses, eq(fbaRemovals.warehouseId, warehouses.id))
      .where(eq(fbaRemovals.id, id))
      .limit(1);

    if (!removal) throw Errors.notFound('FBA removal not found.');
    assertWarehouseReadable(request.auth!, removal.warehouse_id);

    const [skus, receipts] = await Promise.all([
      ctx.db.select().from(fbaRemovalSkus).where(eq(fbaRemovalSkus.removalId, id)).orderBy(fbaRemovalSkus.id),
      ctx.db
        .select()
        .from(fbaRemovalReceipts)
        .where(eq(fbaRemovalReceipts.removalId, id))
        .orderBy(desc(fbaRemovalReceipts.receivedDate), desc(fbaRemovalReceipts.id)),
    ]);

    // Received quantity for a SKU = sum of received + damaged across its receipts (Section 7.4)
    const receivedBySku = new Map<number, number>();
    for (const r of receipts) {
      receivedBySku.set(r.skuId, (receivedBySku.get(r.skuId) ?? 0) + r.receivedQty + r.damagedQty);
    }

    return {
      ...removal,
      skus: skus.map((s) => {
        const expectedBoxes = Math.ceil(s.quantity / s.qtyPerBox);
        const totalReceived = receivedBySku.get(s.id) ?? 0;
        return {
          id: s.id,
          sku: s.sku,
          quantity: s.quantity,
          box_size: s.boxSize,
          box_weight_lb: Number(s.boxWeightLb),
          qty_per_box: s.qtyPerBox,
          boxes: s.boxes,
          boxes_mismatch_warning: s.boxes !== expectedBoxes,
          total_received_qty: totalReceived,
          is_complete_match: totalReceived === s.quantity,
        };
      }),
      receipts: receipts.map((r) => ({
        id: r.id,
        sku_id: r.skuId,
        received_date: r.receivedDate,
        tracking: r.tracking,
        amazon_barcode: r.amazonBarcode,
        stated_qty: r.statedQty,
        received_qty: r.receivedQty,
        damaged_qty: r.damagedQty,
        missing_qty: r.missingQty,
        qty_mismatch_warning: r.statedQty !== r.receivedQty + r.damagedQty + r.missingQty,
      })),
    };
  });

  app.post('/fba-removals', { preHandler: requireStaffPermissions('fba.create') }, async (request, reply) => {
    const body = createFbaRemovalSchema.parse(request.body);
    const warehouseId = resolveWarehouseForWrite(request.auth!, body.warehouse_id, true)!;

    const [cust] = await ctx.db
      .select()
      .from(customers)
      .where(and(eq(customers.id, body.customer_id), eq(customers.status, 'active')))
      .limit(1);
    if (!cust) throw Errors.badRequest('Selected customer does not exist or is inactive.');

    const [wh] = await ctx.db
      .select()
      .from(warehouses)
      .where(and(eq(warehouses.id, warehouseId), eq(warehouses.status, 'active')))
      .limit(1);
    if (!wh) throw Errors.badRequest('Selected warehouse does not exist or is inactive.');

    const created = await ctx.db.transaction(async (tx) => {
      const [rem] = await tx
        .insert(fbaRemovals)
        .values({
          customerId: body.customer_id,
          warehouseId,
          reference: body.reference,
          status: 'Open',
          hasTrustworthyCreatedAt: true,
        })
        .returning();

      const skuRows = body.skus.map((s) => fbaSkuInsertRow(rem!.id, s));
      const insertedSkus =
        skuRows.length > 0
          ? await tx.insert(fbaRemovalSkus).values(skuRows).returning()
          : [];
      return { ...rem!, skus: insertedSkus };
    });

    return reply.status(201).send(created);
  });

  app.patch('/fba-removals/:id', { preHandler: requireStaffPermissions('fba.edit') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'FBA removal ID');
    const body = updateFbaRemovalSchema.parse(request.body);
    const [existing] = await ctx.db.select().from(fbaRemovals).where(eq(fbaRemovals.id, id)).limit(1);
    if (!existing) throw Errors.notFound('FBA removal not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);

    if (existing.status !== 'Open') {
      throw Errors.conflict('Complete or Canceled FBA removals cannot be edited.');
    }

    if (body.status === 'Complete' && !request.auth!.permissions.has('fba.complete')) {
      throw Errors.forbidden('Setting status to Complete requires fba.complete.');
    }
    if (body.status === 'Canceled' && !request.auth!.permissions.has('fba.cancel')) {
      throw Errors.forbidden('Setting status to Canceled requires fba.cancel.');
    }

    if (body.customer_id !== undefined && body.customer_id !== existing.customerId) {
      const [cust] = await ctx.db
        .select({ id: customers.id })
        .from(customers)
        .where(and(eq(customers.id, body.customer_id), eq(customers.status, 'active')))
        .limit(1);
      if (!cust) throw Errors.badRequest('Selected customer does not exist or is inactive.');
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
        .update(fbaRemovals)
        .set({
          customerId: body.customer_id ?? existing.customerId,
          warehouseId: nextWh,
          reference: body.reference ?? existing.reference,
          status: body.status ?? existing.status,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(fbaRemovals.id, id), eq(fbaRemovals.status, 'Open'), eq(fbaRemovals.version, body.version)))
        .returning();

      if (rows.length === 0) {
        throw Errors.conflict('This FBA removal was modified by another user. Please refresh.');
      }

      if (body.skus) {
        await syncFbaRemovalSkus(tx, id, body.skus);
      }

      return rows[0]!;
    });

    return updated;
  });

  app.post('/fba-removals/:id/complete', { preHandler: requireStaffPermissions('fba.complete') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'FBA removal ID');
    const [existing] = await ctx.db.select().from(fbaRemovals).where(eq(fbaRemovals.id, id)).limit(1);
    if (!existing) throw Errors.notFound('FBA removal not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);
    if (existing.status !== 'Open') throw Errors.conflict('Only Open removals can be marked Complete.');

    const updated = await ctx.db
      .update(fbaRemovals)
      .set({ status: 'Complete', version: existing.version + 1, updatedAt: new Date() })
      .where(and(eq(fbaRemovals.id, id), eq(fbaRemovals.status, 'Open')))
      .returning();
    if (updated.length === 0) throw Errors.conflict('FBA removal status changed concurrently.');
    return updated[0];
  });

  app.post('/fba-removals/:id/cancel', { preHandler: requireStaffPermissions('fba.cancel') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'FBA removal ID');
    const [existing] = await ctx.db.select().from(fbaRemovals).where(eq(fbaRemovals.id, id)).limit(1);
    if (!existing) throw Errors.notFound('FBA removal not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);
    if (existing.status !== 'Open') throw Errors.conflict('Only Open removals can be canceled.');

    const updated = await ctx.db
      .update(fbaRemovals)
      .set({ status: 'Canceled', version: existing.version + 1, updatedAt: new Date() })
      .where(and(eq(fbaRemovals.id, id), eq(fbaRemovals.status, 'Open')))
      .returning();
    if (updated.length === 0) throw Errors.conflict('FBA removal status changed concurrently.');
    return updated[0];
  });

  app.delete('/fba-removals/:id', { preHandler: requireStaffPermissions('fba.delete') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'FBA removal ID');
    const [existing] = await ctx.db.select().from(fbaRemovals).where(eq(fbaRemovals.id, id)).limit(1);
    if (!existing) throw Errors.notFound('FBA removal not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);
    if (existing.status !== 'Open') {
      throw Errors.conflict('Complete or Canceled FBA removals cannot be deleted.');
    }
    const deleted = await ctx.db
      .delete(fbaRemovals)
      .where(and(eq(fbaRemovals.id, id), eq(fbaRemovals.status, 'Open')))
      .returning({ id: fbaRemovals.id });
    if (deleted.length === 0) {
      throw Errors.conflict('Complete or Canceled FBA removals cannot be deleted.');
    }
    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'fba_removal.deleted',
      targetType: 'fba_removal',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
      beforeState: { reference: existing.reference },
    });
    return { ok: true };
  });

  // --- Independent concurrent-safe Receipts (Section 7.4 & Launch Criterion 7) ---
  app.post(
    '/fba-removals/:id/receipts',
    { preHandler: requireStaffPermissions('fba.receipts.manage') },
    async (request, reply) => {
      const removalId = parsePositiveIntId((request.params as { id: string }).id, 'FBA removal ID');
      const body = createFbaReceiptSchema.parse(request.body);

      const created = await ctx.db.transaction(async (tx) => {
        const [removal] = await tx
          .select()
          .from(fbaRemovals)
          .where(eq(fbaRemovals.id, removalId))
          .for('share')
          .limit(1);
        if (!removal) throw Errors.notFound('FBA removal not found.');
        assertWarehouseReadable(request.auth!, removal.warehouseId);
        if (removal.status !== 'Open') {
          throw Errors.conflict('Receipts can only be added to Open FBA removals.');
        }

        const [sku] = await tx
          .select()
          .from(fbaRemovalSkus)
          .where(and(eq(fbaRemovalSkus.id, body.sku_id), eq(fbaRemovalSkus.removalId, removalId)))
          .limit(1);
        if (!sku) throw Errors.badRequest('Selected SKU does not belong to this FBA removal.');

        const [row] = await tx
          .insert(fbaRemovalReceipts)
          .values({
            removalId,
            skuId: body.sku_id,
            receivedDate: body.received_date,
            tracking: body.tracking,
            amazonBarcode: body.amazon_barcode,
            statedQty: body.stated_qty,
            receivedQty: body.received_qty,
            damagedQty: body.damaged_qty,
            missingQty: body.missing_qty,
          })
          .returning();
        return row!;
      });

      return reply.status(201).send(created);
    },
  );

  app.patch(
    '/fba-removals/:id/receipts/:receiptId',
    { preHandler: requireStaffPermissions('fba.receipts.manage') },
    async (request) => {
      const { id, receiptId } = request.params as { id: string; receiptId: string };
      const removalId = parsePositiveIntId(id, 'FBA removal ID');
      const rId = parsePositiveIntId(receiptId, 'receipt ID');
      const body = updateFbaReceiptSchema.parse(request.body);

      return ctx.db.transaction(async (tx) => {
        const [removal] = await tx
          .select()
          .from(fbaRemovals)
          .where(eq(fbaRemovals.id, removalId))
          .for('share')
          .limit(1);
        if (!removal) throw Errors.notFound('FBA removal not found.');
        assertWarehouseReadable(request.auth!, removal.warehouseId);
        if (removal.status !== 'Open') {
          throw Errors.conflict('Receipts on Complete or Canceled removals cannot be edited.');
        }

        const [existing] = await tx
          .select()
          .from(fbaRemovalReceipts)
          .where(and(eq(fbaRemovalReceipts.id, rId), eq(fbaRemovalReceipts.removalId, removalId)))
          .limit(1);
        if (!existing) throw Errors.notFound('Receipt not found.');

        if (body.sku_id && body.sku_id !== existing.skuId) {
          const [sku] = await tx
            .select()
            .from(fbaRemovalSkus)
            .where(and(eq(fbaRemovalSkus.id, body.sku_id), eq(fbaRemovalSkus.removalId, removalId)))
            .limit(1);
          if (!sku) throw Errors.badRequest('Selected SKU does not belong to this FBA removal.');
        }

        const [updated] = await tx
          .update(fbaRemovalReceipts)
          .set({
            skuId: body.sku_id ?? existing.skuId,
            receivedDate: body.received_date ?? existing.receivedDate,
            tracking: body.tracking ?? existing.tracking,
            amazonBarcode: body.amazon_barcode ?? existing.amazonBarcode,
            statedQty: body.stated_qty ?? existing.statedQty,
            receivedQty: body.received_qty ?? existing.receivedQty,
            damagedQty: body.damaged_qty ?? existing.damagedQty,
            missingQty: body.missing_qty ?? existing.missingQty,
            updatedAt: new Date(),
          })
          .where(eq(fbaRemovalReceipts.id, rId))
          .returning();

        return updated;
      });
    },
  );

  app.delete(
    '/fba-removals/:id/receipts/:receiptId',
    { preHandler: requireStaffPermissions('fba.receipts.manage') },
    async (request) => {
      const { id, receiptId } = request.params as { id: string; receiptId: string };
      const removalId = parsePositiveIntId(id, 'FBA removal ID');
      const rId = parsePositiveIntId(receiptId, 'receipt ID');

      return ctx.db.transaction(async (tx) => {
        const [removal] = await tx
          .select()
          .from(fbaRemovals)
          .where(eq(fbaRemovals.id, removalId))
          .for('share')
          .limit(1);
        if (!removal) throw Errors.notFound('FBA removal not found.');
        assertWarehouseReadable(request.auth!, removal.warehouseId);
        if (removal.status !== 'Open') {
          throw Errors.conflict('Receipts on Complete or Canceled removals cannot be deleted.');
        }

        const deleted = await tx
          .delete(fbaRemovalReceipts)
          .where(and(eq(fbaRemovalReceipts.id, rId), eq(fbaRemovalReceipts.removalId, removalId)))
          .returning({ id: fbaRemovalReceipts.id });
        if (deleted.length === 0) throw Errors.notFound('Receipt not found.');
        return { ok: true };
      });
    },
  );
}
