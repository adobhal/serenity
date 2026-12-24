import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, asc, count, desc, eq, gte, ilike, inArray, lte, ne, or, sql } from 'drizzle-orm';
import {
  createOutboundSchema,
  formatCsvRow,
  paginationQuerySchema,
  updateOutboundSchema,
} from '@whrep/contracts';
import { customers, outbounds, warehouses } from '@whrep/db';
import type { AppContext } from '../context.js';
import { writeAuditLog } from '../lib/audit.js';
import { Errors } from '../lib/errors.js';
import {
  parseOptionalDateQuery,
  parseOptionalPositiveIntQuery,
  parsePositiveIntId,
} from '../lib/params.js';
import { verifyPodFileBuffer } from '../lib/storage.js';
import {
  shouldForceAsyncExport,
  SYNC_EXPORT_MAX_ROWS,
} from '../lib/export-async-policy.js';
import {
  assertWarehouseReadable,
  getAllowedWarehouseIds,
  requireStaffPermissions,
  resolveWarehouseForWrite,
} from '../middleware/auth.js';

function buildOutboundConditions(
  raw: Record<string, string | undefined>,
  allowedWarehouseIds: number[] | null,
) {
  const conditions = [];
  const status = raw.status ?? 'Pending';
  if (status === 'Pending' || status === 'Shipped' || status === 'Canceled') {
    conditions.push(eq(outbounds.status, status));
  }

  const dateFrom = parseOptionalDateQuery(raw.date_from, 'date_from');
  const dateTo = parseOptionalDateQuery(raw.date_to, 'date_to');
  if (dateFrom) conditions.push(gte(outbounds.pickUpDate, dateFrom));
  if (dateTo) conditions.push(lte(outbounds.pickUpDate, dateTo));

  const whId = parseOptionalPositiveIntQuery(raw.warehouse_id, 'warehouse_id');
  if (whId !== undefined) {
    if (allowedWarehouseIds !== null && !allowedWarehouseIds.includes(whId)) {
      conditions.push(sql`FALSE`);
    } else {
      conditions.push(eq(outbounds.warehouseId, whId));
    }
  } else if (allowedWarehouseIds !== null) {
    if (allowedWarehouseIds.length === 0) {
      conditions.push(sql`FALSE`);
    } else {
      conditions.push(inArray(outbounds.warehouseId, allowedWarehouseIds));
    }
  }

  const customerId = parseOptionalPositiveIntQuery(raw.customer_id, 'customer_id');
  if (customerId !== undefined) {
    conditions.push(eq(outbounds.customerId, customerId));
  }

  if (raw.q?.trim()) {
    const pattern = `%${raw.q.trim()}%`;
    conditions.push(
      or(
        ilike(customers.name, pattern),
        ilike(outbounds.fbaId, pattern),
        ilike(outbounds.arn, pattern),
      ),
    );
  }

  return conditions.length > 0 ? and(...conditions) : undefined;
}

export async function registerOutboundRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/outbounds', { preHandler: requireStaffPermissions('outbounds.view') }, async (request) => {
    const raw = request.query as Record<string, string | undefined>;
    const query = paginationQuerySchema.parse(raw);
    const offset = (query.page - 1) * query.page_size;
    const allowedWh = getAllowedWarehouseIds(request.auth!);
    const whereClause = buildOutboundConditions(raw, allowedWh);

    const [{ total, pendingPallets } = { total: 0, pendingPallets: 0 }] = await ctx.db
      .select({
        total: count(),
        pendingPallets: sql<number>`COALESCE(SUM(CASE WHEN ${outbounds.status} = 'Pending' THEN ${outbounds.pallets} ELSE 0 END), 0)::int`,
      })
      .from(outbounds)
      .innerJoin(customers, eq(outbounds.customerId, customers.id))
      .where(whereClause);

    const rows = await ctx.db
      .select({
        id: outbounds.id,
        customer_id: outbounds.customerId,
        customer_name: customers.name,
        warehouse_id: outbounds.warehouseId,
        warehouse_name: warehouses.name,
        fba_id: outbounds.fbaId,
        arn: outbounds.arn,
        pick_done_date: outbounds.pickDoneDate,
        pick_up_date: outbounds.pickUpDate,
        carrier: outbounds.carrier,
        pallets: outbounds.pallets,
        status: outbounds.status,
        notes: outbounds.notes,
        has_delivery_file: sql<boolean>`${outbounds.deliveryStorageKey} IS NOT NULL`,
        delivery_original_name: outbounds.deliveryOriginalName,
        version: outbounds.version,
        created_at: outbounds.createdAt,
        updated_at: outbounds.updatedAt,
      })
      .from(outbounds)
      .innerJoin(customers, eq(outbounds.customerId, customers.id))
      .leftJoin(warehouses, eq(outbounds.warehouseId, warehouses.id))
      .where(whereClause)
      .orderBy(
        ...(query.sort_by === 'fba_id'
          ? [query.sort_dir === 'asc' ? asc(outbounds.fbaId) : desc(outbounds.fbaId), desc(outbounds.id)]
          : query.sort_by === 'customer'
            ? [query.sort_dir === 'asc' ? asc(customers.name) : desc(customers.name), desc(outbounds.id)]
            : query.sort_by === 'status'
              ? [query.sort_dir === 'asc' ? asc(outbounds.status) : desc(outbounds.status), desc(outbounds.id)]
              : query.sort_by === 'pick_up_date' && query.sort_dir === 'asc'
                ? [asc(outbounds.pickUpDate), asc(outbounds.id)]
                : [desc(outbounds.pickUpDate), desc(outbounds.id)]),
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
      summary: {
        pending_pallets: pendingPallets,
      },
    };
  });

  app.get('/outbounds/export', { preHandler: requireStaffPermissions('outbounds.export') }, async (request, reply) => {
    const rl = await ctx.rateLimiter.consume(
      `export:outbounds:${request.auth!.userId ?? request.auth!.apiKeyId ?? request.ip}`,
      10,
      60,
    );
    if (!rl.allowed) throw Errors.tooManyRequests();

    const raw = request.query as Record<string, string | undefined>;
    const allowedWh = getAllowedWarehouseIds(request.auth!);
    if (shouldForceAsyncExport(raw.date_from, raw.date_to, raw.status === 'All' ? 'all' : undefined)) {
      throw Errors.conflict(
        'Export range is too large or unbounded for synchronous download. Queue an async export via POST /exports/outbounds.',
      );
    }
    const whereClause = buildOutboundConditions(raw, allowedWh);

    const [{ total } = { total: 0 }] = await ctx.db
      .select({ total: count() })
      .from(outbounds)
      .innerJoin(customers, eq(outbounds.customerId, customers.id))
      .where(whereClause);
    if (total > SYNC_EXPORT_MAX_ROWS) {
      throw Errors.conflict(
        `Export matches ${total} rows (limit ${SYNC_EXPORT_MAX_ROWS}). Queue an async export via POST /exports/outbounds.`,
      );
    }

    const rows = await ctx.db
      .select({
        fbaId: outbounds.fbaId,
        arn: outbounds.arn,
        pickDoneDate: outbounds.pickDoneDate,
        pickUpDate: outbounds.pickUpDate,
        customerName: customers.name,
        carrier: outbounds.carrier,
        pallets: outbounds.pallets,
        status: outbounds.status,
        notes: outbounds.notes,
      })
      .from(outbounds)
      .innerJoin(customers, eq(outbounds.customerId, customers.id))
      .where(whereClause)
      .orderBy(desc(outbounds.pickUpDate), desc(outbounds.id));

    const header = formatCsvRow(
      [
        'FBA ID',
        'ARN Number',
        'Pick Done',
        'Pick Up',
        'Customer',
        'Carrier',
        'Number of Pallets',
        'Status',
        'Notes',
      ],
      { neutralize: false },
    );

    const lines = rows.map((r) =>
      formatCsvRow(
        [
          r.fbaId,
          r.arn ?? '',
          r.pickDoneDate,
          r.pickUpDate,
          r.customerName,
          r.carrier ?? '',
          r.pallets,
          r.status,
          r.notes ?? '',
        ],
        { neutralize: true },
      ),
    );

    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="outbounds.csv"')
      .header('X-Content-Type-Options', 'nosniff')
      .send(header + lines.join(''));
  });

  app.get('/outbounds/:id', { preHandler: requireStaffPermissions('outbounds.view') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'outbound ID');
    const [row] = await ctx.db
      .select({
        id: outbounds.id,
        customer_id: outbounds.customerId,
        customer_name: customers.name,
        warehouse_id: outbounds.warehouseId,
        warehouse_name: warehouses.name,
        fba_id: outbounds.fbaId,
        arn: outbounds.arn,
        pick_done_date: outbounds.pickDoneDate,
        pick_up_date: outbounds.pickUpDate,
        carrier: outbounds.carrier,
        pallets: outbounds.pallets,
        status: outbounds.status,
        notes: outbounds.notes,
        has_delivery_file: sql<boolean>`${outbounds.deliveryStorageKey} IS NOT NULL`,
        delivery_original_name: outbounds.deliveryOriginalName,
        delivery_size_bytes: outbounds.deliverySizeBytes,
        delivery_content_type: outbounds.deliveryContentType,
        version: outbounds.version,
        created_at: outbounds.createdAt,
        updated_at: outbounds.updatedAt,
      })
      .from(outbounds)
      .innerJoin(customers, eq(outbounds.customerId, customers.id))
      .leftJoin(warehouses, eq(outbounds.warehouseId, warehouses.id))
      .where(eq(outbounds.id, id))
      .limit(1);

    if (!row) throw Errors.notFound('Outbound shipment not found.');
    assertWarehouseReadable(request.auth!, row.warehouse_id);
    return row;
  });

  app.post('/outbounds', { preHandler: requireStaffPermissions('outbounds.create') }, async (request, reply) => {
    const body = createOutboundSchema.parse(request.body);
    if (body.status === 'Shipped' && !request.auth!.permissions.has('outbounds.ship')) {
      throw Errors.forbidden('Creating an outbound shipment directly as Shipped requires outbounds.ship.');
    }
    const warehouseId = resolveWarehouseForWrite(request.auth!, body.warehouse_id, false);

    const [cust] = await ctx.db
      .select()
      .from(customers)
      .where(and(eq(customers.id, body.customer_id), eq(customers.status, 'active')))
      .limit(1);
    if (!cust) throw Errors.badRequest('Selected customer does not exist or is inactive.');

    if (warehouseId !== null) {
      const [wh] = await ctx.db
        .select({ id: warehouses.id })
        .from(warehouses)
        .where(and(eq(warehouses.id, warehouseId), eq(warehouses.status, 'active')))
        .limit(1);
      if (!wh) throw Errors.badRequest('Selected warehouse does not exist or is inactive.');
    }

    const [dup] = await ctx.db
      .select({ id: outbounds.id })
      .from(outbounds)
      .where(eq(outbounds.fbaId, body.fba_id))
      .limit(1);
    if (dup) throw Errors.conflict(`FBA ID "${body.fba_id}" already exists.`);

    const [created] = await ctx.db
      .insert(outbounds)
      .values({
        customerId: body.customer_id,
        warehouseId,
        fbaId: body.fba_id,
        arn: body.arn || null,
        pickDoneDate: body.pick_done_date,
        pickUpDate: body.pick_up_date,
        carrier: body.carrier || null,
        pallets: body.pallets,
        status: body.status,
        notes: body.notes || null,
      })
      .returning();

    return reply.status(201).send(created);
  });

  app.patch('/outbounds/:id', { preHandler: requireStaffPermissions('outbounds.edit') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'outbound ID');
    const body = updateOutboundSchema.parse(request.body);
    const [existing] = await ctx.db.select().from(outbounds).where(eq(outbounds.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Outbound shipment not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);

    if (body.status && body.status !== existing.status) {
      if (existing.status === 'Canceled') {
        throw Errors.conflict('Canceled outbound shipments cannot be transitioned back to Pending or Shipped.');
      }
      if (body.status === 'Shipped' && !request.auth!.permissions.has('outbounds.ship')) {
        throw Errors.forbidden('Marking an outbound shipment as Shipped requires outbounds.ship.');
      }
    }

    if (body.customer_id !== undefined && body.customer_id !== existing.customerId) {
      const [cust] = await ctx.db
        .select({ id: customers.id })
        .from(customers)
        .where(and(eq(customers.id, body.customer_id), eq(customers.status, 'active')))
        .limit(1);
      if (!cust) throw Errors.badRequest('Selected customer does not exist or is inactive.');
    }

    if (body.fba_id && body.fba_id !== existing.fbaId) {
      const [dup] = await ctx.db
        .select({ id: outbounds.id })
        .from(outbounds)
        .where(eq(outbounds.fbaId, body.fba_id))
        .limit(1);
      if (dup) throw Errors.conflict(`FBA ID "${body.fba_id}" already exists.`);
    }

    const nextWh =
      body.warehouse_id !== undefined
        ? resolveWarehouseForWrite(request.auth!, body.warehouse_id, false)
        : existing.warehouseId;

    if (nextWh !== null && nextWh !== existing.warehouseId) {
      const [wh] = await ctx.db
        .select({ id: warehouses.id })
        .from(warehouses)
        .where(and(eq(warehouses.id, nextWh), eq(warehouses.status, 'active')))
        .limit(1);
      if (!wh) throw Errors.badRequest('Selected warehouse does not exist or is inactive.');
    }

    const updated = await ctx.db
      .update(outbounds)
      .set({
        customerId: body.customer_id ?? existing.customerId,
        warehouseId: nextWh,
        fbaId: body.fba_id ?? existing.fbaId,
        arn: body.arn !== undefined ? body.arn || null : existing.arn,
        pickDoneDate: body.pick_done_date ?? existing.pickDoneDate,
        pickUpDate: body.pick_up_date ?? existing.pickUpDate,
        carrier: body.carrier !== undefined ? body.carrier || null : existing.carrier,
        pallets: body.pallets ?? existing.pallets,
        status: body.status ?? existing.status,
        notes: body.notes !== undefined ? body.notes || null : existing.notes,
        version: existing.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(outbounds.id, id), eq(outbounds.version, body.version)))
      .returning();

    if (updated.length === 0) {
      throw Errors.conflict('This outbound shipment was modified by another user. Please refresh and retry.');
    }
    return updated[0];
  });

  app.post('/outbounds/:id/ship', { preHandler: requireStaffPermissions('outbounds.ship') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'outbound ID');
    const [existing] = await ctx.db.select().from(outbounds).where(eq(outbounds.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Outbound shipment not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);
    if (existing.status !== 'Pending') {
      throw Errors.conflict('Only Pending outbound shipments can be marked Shipped.');
    }

    const updated = await ctx.db
      .update(outbounds)
      .set({
        status: 'Shipped',
        version: existing.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(outbounds.id, id), eq(outbounds.status, 'Pending')))
      .returning();
    if (updated.length === 0) {
      throw Errors.conflict('Outbound shipment status changed concurrently. Please refresh.');
    }
    return updated[0];
  });

  app.post(
    '/outbounds/:id/delivery',
    { preHandler: requireStaffPermissions('outbounds.files.manage') },
    async (request) => {
      const id = parsePositiveIntId((request.params as { id: string }).id, 'outbound ID');
      const [existing] = await ctx.db.select().from(outbounds).where(eq(outbounds.id, id)).limit(1);
      if (!existing) throw Errors.notFound('Outbound shipment not found.');
      assertWarehouseReadable(request.auth!, existing.warehouseId);
      if (existing.status === 'Canceled') {
        throw Errors.conflict('Cannot upload proof of delivery to a Canceled outbound shipment.');
      }

      const file = await request.file();
      if (!file) throw Errors.badRequest('No file uploaded.');
      const buffer = await file.toBuffer();
      const detected = verifyPodFileBuffer(buffer);

      const safeFilename = (file.filename || `pod.${detected.ext}`).replace(/[^a-zA-Z0-9._-]/g, '_');
      const storageKey = `customers/${existing.customerId}/outbounds/${existing.id}/${crypto.randomUUID()}.${detected.ext}`;

      await ctx.podStorage.putObject(storageKey, buffer, detected.contentType);

      const oldKey = existing.deliveryStorageKey;
      const updatedRows = await ctx.db
        .update(outbounds)
        .set({
          deliveryStorageKey: storageKey,
          deliveryOriginalName: safeFilename,
          deliverySizeBytes: detected.sizeBytes,
          deliveryContentType: detected.contentType,
          deliverySha256: detected.sha256,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(outbounds.id, id), ne(outbounds.status, 'Canceled')))
        .returning();

      if (updatedRows.length === 0) {
        await ctx.podStorage.deleteObject(storageKey).catch(() => undefined);
        throw Errors.conflict('Cannot upload proof of delivery to a Canceled outbound shipment.');
      }
      const updated = updatedRows[0]!;

      if (oldKey) {
        await ctx.podStorage.deleteObject(oldKey).catch(() => undefined);
      }

      return {
        id: updated.id,
        has_delivery_file: true,
        delivery_original_name: updated.deliveryOriginalName,
        delivery_size_bytes: updated.deliverySizeBytes,
        delivery_content_type: updated.deliveryContentType,
        delivery_sha256: updated.deliverySha256,
      };
    },
  );

  app.get(
    '/outbounds/:id/delivery',
    { preHandler: requireStaffPermissions('outbounds.files.download') },
    async (request, reply) => {
      const id = parsePositiveIntId((request.params as { id: string }).id, 'outbound ID');
      const [existing] = await ctx.db.select().from(outbounds).where(eq(outbounds.id, id)).limit(1);
      if (!existing) throw Errors.notFound('Outbound shipment not found.');
      assertWarehouseReadable(request.auth!, existing.warehouseId);
      if (!existing.deliveryStorageKey) {
        throw Errors.notFound('No proof-of-delivery file is attached.');
      }

      const obj = await ctx.podStorage.getObject(existing.deliveryStorageKey);
      if (!obj) throw Errors.notFound('Proof-of-delivery object not found in storage.');

      const filename = (existing.deliveryOriginalName || 'proof-of-delivery.pdf').replace(/"/g, '');
      return reply
        .header('Content-Type', existing.deliveryContentType || obj.contentType)
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .header('X-Content-Type-Options', 'nosniff')
        .send(obj.body);
    },
  );

  app.delete(
    '/outbounds/:id/delivery',
    { preHandler: requireStaffPermissions('outbounds.files.manage') },
    async (request) => {
      const id = parsePositiveIntId((request.params as { id: string }).id, 'outbound ID');
      const [existing] = await ctx.db.select().from(outbounds).where(eq(outbounds.id, id)).limit(1);
      if (!existing) throw Errors.notFound('Outbound shipment not found.');
      assertWarehouseReadable(request.auth!, existing.warehouseId);
      if (existing.status === 'Canceled') {
        throw Errors.conflict('Cannot remove proof of delivery on a Canceled outbound shipment.');
      }
      if (!existing.deliveryStorageKey) return { ok: true };

      const oldKey = existing.deliveryStorageKey;
      const updated = await ctx.db
        .update(outbounds)
        .set({
          deliveryStorageKey: null,
          deliveryOriginalName: null,
          deliverySizeBytes: null,
          deliveryContentType: null,
          deliverySha256: null,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(outbounds.id, id), ne(outbounds.status, 'Canceled')))
        .returning({ id: outbounds.id });
      if (updated.length === 0) {
        throw Errors.conflict('Cannot remove proof of delivery on a Canceled outbound shipment.');
      }
      await ctx.podStorage.deleteObject(oldKey).catch(() => undefined);
      return { ok: true };
    },
  );

  app.delete('/outbounds/:id', { preHandler: requireStaffPermissions('outbounds.delete') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'outbound ID');
    const [existing] = await ctx.db.select().from(outbounds).where(eq(outbounds.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Outbound shipment not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);

    await ctx.db.delete(outbounds).where(eq(outbounds.id, id));
    if (existing.deliveryStorageKey) {
      await ctx.podStorage.deleteObject(existing.deliveryStorageKey).catch(() => undefined);
    }
    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'outbound.deleted',
      targetType: 'outbound',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
      beforeState: { fba_id: existing.fbaId, status: existing.status },
    });
    return { ok: true };
  });
}
