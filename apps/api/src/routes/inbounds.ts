import type { FastifyInstance } from 'fastify';
import { and, asc, count, desc, eq, gte, ilike, inArray, lte, or, sql } from 'drizzle-orm';
import {
  LOAD_TYPE_LABELS,
  LOADING_LABELS,
  cancelInboundSchema,
  closeInboundSchema,
  createInboundSchema,
  formatCsvRow,
  paginationQuerySchema,
  updateInboundSchema,
  type LoadType,
  type LoadingType,
} from '@whrep/contracts';
import { appointments, customers, warehouses } from '@whrep/db';
import type { AppContext } from '../context.js';
import { writeAuditLog } from '../lib/audit.js';
import { Errors } from '../lib/errors.js';
import {
  parseOptionalDateQuery,
  parseOptionalPositiveIntQuery,
  parsePositiveIntId,
} from '../lib/params.js';
import { getTodayDateString } from '../lib/time.js';
import {
  assertWarehouseReadable,
  getAllowedWarehouseIds,
  requireStaffPermissions,
  resolveWarehouseForWrite,
} from '../middleware/auth.js';
import {
  shouldForceAsyncExport,
  SYNC_EXPORT_MAX_ROWS,
} from '../lib/export-async-policy.js';
import { inboundViewUsesTodayOpenFilter, normalizeInboundListView } from '../lib/inbound-list-view.js';

function buildInboundConditions(
  raw: Record<string, string | undefined>,
  allowedWarehouseIds: number[] | null,
  timeZone: string,
) {
  const conditions = [];
  const view = normalizeInboundListView(raw.view);

  if (inboundViewUsesTodayOpenFilter(view)) {
    conditions.push(eq(appointments.date, getTodayDateString(timeZone)));
    conditions.push(eq(appointments.status, 'Open'));
  } else if (view === 'Open' || view === 'Closed' || view === 'Canceled') {
    conditions.push(eq(appointments.status, view));
  } else if (raw.status && ['Open', 'Closed', 'Canceled'].includes(raw.status)) {
    conditions.push(eq(appointments.status, raw.status));
  }

  if (!inboundViewUsesTodayOpenFilter(view)) {
    const dateFrom = parseOptionalDateQuery(raw.date_from, 'date_from');
    const dateTo = parseOptionalDateQuery(raw.date_to, 'date_to');
    if (dateFrom) conditions.push(gte(appointments.date, dateFrom));
    if (dateTo) conditions.push(lte(appointments.date, dateTo));
  }

  const requestedWhId = parseOptionalPositiveIntQuery(raw.warehouse_id, 'warehouse_id');
  if (requestedWhId !== undefined) {
    if (allowedWarehouseIds !== null && !allowedWarehouseIds.includes(requestedWhId)) {
      conditions.push(sql`FALSE`);
    } else {
      conditions.push(eq(appointments.warehouseId, requestedWhId));
    }
  } else if (allowedWarehouseIds !== null) {
    if (allowedWarehouseIds.length === 0) {
      conditions.push(sql`FALSE`);
    } else {
      // Restricted staff never see legacy NULL warehouse rows
      conditions.push(inArray(appointments.warehouseId, allowedWarehouseIds));
    }
  }

  const customerId = parseOptionalPositiveIntQuery(raw.customer_id, 'customer_id');
  if (customerId !== undefined) {
    conditions.push(eq(appointments.customerId, customerId));
  }

  if (raw.q?.trim()) {
    const pattern = `%${raw.q.trim()}%`;
    conditions.push(
      or(
        ilike(customers.name, pattern),
        ilike(appointments.container, pattern),
        ilike(appointments.po, pattern),
        ilike(appointments.notes, pattern),
      ),
    );
  }

  return conditions.length > 0 ? and(...conditions) : undefined;
}

export async function registerInboundRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/inbounds', { preHandler: requireStaffPermissions('inbounds.view') }, async (request) => {
    const raw = request.query as Record<string, string | undefined>;
    const query = paginationQuerySchema.parse(raw);
    const offset = (query.page - 1) * query.page_size;
    const allowedWh = getAllowedWarehouseIds(request.auth!);
    const whereClause = buildInboundConditions(raw, allowedWh, ctx.config.APP_TIMEZONE);

    const [{ total } = { total: 0 }] = await ctx.db
      .select({ total: count() })
      .from(appointments)
      .innerJoin(customers, eq(appointments.customerId, customers.id))
      .where(whereClause);

    const rows = await ctx.db
      .select({
        id: appointments.id,
        customer_id: appointments.customerId,
        customer_name: customers.name,
        warehouse_id: appointments.warehouseId,
        warehouse_name: warehouses.name,
        date: appointments.date,
        start_time: appointments.startTime,
        end_time: appointments.endTime,
        door: appointments.door,
        container: appointments.container,
        carrier: appointments.carrier,
        load_number: appointments.loadNumber,
        loading: appointments.loading,
        load_type: appointments.loadType,
        po: appointments.po,
        notes: appointments.notes,
        status: appointments.status,
        container_size: appointments.containerSize,
        pallets: appointments.pallets,
        charges: appointments.charges,
        version: appointments.version,
        created_at: appointments.createdAt,
        updated_at: appointments.updatedAt,
      })
      .from(appointments)
      .innerJoin(customers, eq(appointments.customerId, customers.id))
      .leftJoin(warehouses, eq(appointments.warehouseId, warehouses.id))
      .where(whereClause)
      .orderBy(
        ...(query.sort_by === 'customer'
          ? [query.sort_dir === 'desc' ? desc(customers.name) : asc(customers.name), asc(appointments.id)]
          : query.sort_by === 'status'
            ? [query.sort_dir === 'desc' ? desc(appointments.status) : asc(appointments.status), asc(appointments.id)]
            : query.sort_by === 'container'
              ? [query.sort_dir === 'desc' ? desc(appointments.container) : asc(appointments.container), asc(appointments.id)]
              : query.sort_dir === 'desc' && query.sort_by === 'date'
                ? [desc(appointments.date), desc(appointments.startTime)]
                : [asc(appointments.date), asc(appointments.startTime)]),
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

  app.get('/inbounds/export', { preHandler: requireStaffPermissions('inbounds.export') }, async (request, reply) => {
    const rl = await ctx.rateLimiter.consume(
      `export:inbounds:${request.auth!.userId ?? request.auth!.apiKeyId ?? request.ip}`,
      10,
      60,
    );
    if (!rl.allowed) throw Errors.tooManyRequests();

    const raw = request.query as Record<string, string | undefined>;
    const allowedWh = getAllowedWarehouseIds(request.auth!);
    const view = normalizeInboundListView(raw.view);
    if (shouldForceAsyncExport(raw.date_from, raw.date_to, view)) {
      throw Errors.conflict(
        'Export range is too large or unbounded for synchronous download. Queue an async export via POST /exports/inbounds.',
      );
    }
    const whereClause = buildInboundConditions(raw, allowedWh, ctx.config.APP_TIMEZONE);

    const [{ total } = { total: 0 }] = await ctx.db
      .select({ total: count() })
      .from(appointments)
      .innerJoin(customers, eq(appointments.customerId, customers.id))
      .where(whereClause);
    if (total > SYNC_EXPORT_MAX_ROWS) {
      throw Errors.conflict(
        `Export matches ${total} rows (limit ${SYNC_EXPORT_MAX_ROWS}). Queue an async export via POST /exports/inbounds.`,
      );
    }

    const rows = await ctx.db
      .select({
        date: appointments.date,
        startTime: appointments.startTime,
        endTime: appointments.endTime,
        customerName: customers.name,
        po: appointments.po,
        carrier: appointments.carrier,
        container: appointments.container,
        containerSize: appointments.containerSize,
        loadNumber: appointments.loadNumber,
        loading: appointments.loading,
        loadType: appointments.loadType,
        door: appointments.door,
        pallets: appointments.pallets,
        notes: appointments.notes,
      })
      .from(appointments)
      .innerJoin(customers, eq(appointments.customerId, customers.id))
      .where(whereClause)
      .orderBy(asc(appointments.date), asc(appointments.startTime));

    const header = formatCsvRow(
      [
        'Date',
        'Start Time',
        'End Time',
        'Customer',
        'PO #',
        'Carrier',
        'Container Number',
        'Container Size',
        'Load #',
        'Loading',
        'Load Type',
        'Door Number',
        'Number of Pallets',
        'Notes',
      ],
      { neutralize: false },
    );

    const lines = rows.map((r) =>
      formatCsvRow(
        [
          r.date,
          r.startTime,
          r.endTime,
          r.customerName,
          r.po ?? '',
          r.carrier,
          r.container,
          r.containerSize ?? '',
          r.loadNumber ?? '',
          LOADING_LABELS[r.loading as LoadingType] ?? r.loading,
          LOAD_TYPE_LABELS[r.loadType as LoadType] ?? r.loadType,
          r.door ?? '',
          r.pallets,
          r.notes ?? '',
        ],
        { neutralize: true },
      ),
    );

    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="inbounds.csv"')
      .header('X-Content-Type-Options', 'nosniff')
      .send(header + lines.join(''));
  });

  app.get('/inbounds/:id', { preHandler: requireStaffPermissions('inbounds.view') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'inbound ID');
    const [row] = await ctx.db
      .select({
        id: appointments.id,
        customer_id: appointments.customerId,
        customer_name: customers.name,
        warehouse_id: appointments.warehouseId,
        warehouse_name: warehouses.name,
        date: appointments.date,
        start_time: appointments.startTime,
        end_time: appointments.endTime,
        door: appointments.door,
        container: appointments.container,
        carrier: appointments.carrier,
        load_number: appointments.loadNumber,
        loading: appointments.loading,
        load_type: appointments.loadType,
        po: appointments.po,
        notes: appointments.notes,
        status: appointments.status,
        container_size: appointments.containerSize,
        pallets: appointments.pallets,
        charges: appointments.charges,
        version: appointments.version,
        created_at: appointments.createdAt,
        updated_at: appointments.updatedAt,
      })
      .from(appointments)
      .innerJoin(customers, eq(appointments.customerId, customers.id))
      .leftJoin(warehouses, eq(appointments.warehouseId, warehouses.id))
      .where(eq(appointments.id, id))
      .limit(1);

    if (!row) throw Errors.notFound('Inbound appointment not found.');
    assertWarehouseReadable(request.auth!, row.warehouse_id);
    return row;
  });

  app.post('/inbounds', { preHandler: requireStaffPermissions('inbounds.create') }, async (request, reply) => {
    const body = createInboundSchema.parse(request.body);
    const warehouseId = resolveWarehouseForWrite(request.auth!, body.warehouse_id, false);

    const [cust] = await ctx.db
      .select()
      .from(customers)
      .where(and(eq(customers.id, body.customer_id), eq(customers.status, 'active')))
      .limit(1);
    if (!cust) throw Errors.badRequest('Selected customer does not exist or is inactive.');

    if (warehouseId !== null) {
      const [wh] = await ctx.db
        .select()
        .from(warehouses)
        .where(and(eq(warehouses.id, warehouseId), eq(warehouses.status, 'active')))
        .limit(1);
      if (!wh) throw Errors.badRequest('Selected warehouse does not exist or is inactive.');
    }

    const [created] = await ctx.db
      .insert(appointments)
      .values({
        customerId: body.customer_id,
        warehouseId,
        date: body.date,
        startTime: body.start_time,
        endTime: body.end_time,
        door: body.door || null,
        container: body.container,
        carrier: body.carrier,
        loadNumber: body.load_number || null,
        loading: body.loading,
        loadType: body.load_type,
        po: body.po || null,
        notes: body.notes || null,
        containerSize: body.container_size || null,
        status: 'Open',
        pallets: 0,
        charges: '0.00',
      })
      .returning();

    return reply.status(201).send(created);
  });

  app.patch('/inbounds/:id', { preHandler: requireStaffPermissions('inbounds.edit') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'inbound ID');
    const body = updateInboundSchema.parse(request.body);

    const [existing] = await ctx.db.select().from(appointments).where(eq(appointments.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Inbound appointment not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);

    if (body.customer_id !== undefined && body.customer_id !== existing.customerId) {
      const [cust] = await ctx.db
        .select({ id: customers.id })
        .from(customers)
        .where(and(eq(customers.id, body.customer_id), eq(customers.status, 'active')))
        .limit(1);
      if (!cust) throw Errors.badRequest('Selected customer does not exist or is inactive.');
    }

    const nextWarehouseId =
      body.warehouse_id !== undefined
        ? resolveWarehouseForWrite(request.auth!, body.warehouse_id, false)
        : existing.warehouseId;

    if (nextWarehouseId !== null && nextWarehouseId !== existing.warehouseId) {
      const [wh] = await ctx.db
        .select({ id: warehouses.id })
        .from(warehouses)
        .where(and(eq(warehouses.id, nextWarehouseId), eq(warehouses.status, 'active')))
        .limit(1);
      if (!wh) throw Errors.badRequest('Selected warehouse does not exist or is inactive.');
    }

    const nextStart = (body.start_time ?? existing.startTime).slice(0, 5);
    const nextEnd = (body.end_time ?? existing.endTime).slice(0, 5);
    if (nextEnd <= nextStart) {
      throw Errors.badRequest('End time must be after start time.');
    }

    // Audited post-close pallet & post-cancel charge correction rules (Section 7.2)
    let nextPallets = existing.pallets;
    let nextCharges = existing.charges;
    let correctionAudit = false;

    if (body.pallets !== undefined && body.pallets !== existing.pallets) {
      if (existing.status !== 'Closed' || !request.auth!.permissions.has('inbounds.close')) {
        throw Errors.forbidden(
          'Pallets can only be corrected on Closed inbounds with inbounds.close permission.',
        );
      }
      nextPallets = body.pallets;
      correctionAudit = true;
    }

    if (body.charges !== undefined && body.charges.toFixed(2) !== existing.charges) {
      if (existing.status !== 'Canceled' || !request.auth!.permissions.has('inbounds.cancel')) {
        throw Errors.forbidden(
          'Charges can only be corrected on Canceled inbounds with inbounds.cancel permission.',
        );
      }
      nextCharges = body.charges.toFixed(2);
      correctionAudit = true;
    }

    const updatedRows = await ctx.db
      .update(appointments)
      .set({
        customerId: body.customer_id ?? existing.customerId,
        warehouseId: nextWarehouseId,
        date: body.date ?? existing.date,
        startTime: nextStart,
        endTime: nextEnd,
        door: body.door !== undefined ? body.door || null : existing.door,
        container: body.container ?? existing.container,
        carrier: body.carrier ?? existing.carrier,
        loadNumber: body.load_number !== undefined ? body.load_number || null : existing.loadNumber,
        loading: body.loading ?? existing.loading,
        loadType: body.load_type ?? existing.loadType,
        po: body.po !== undefined ? body.po || null : existing.po,
        notes: body.notes !== undefined ? body.notes || null : existing.notes,
        containerSize:
          body.container_size !== undefined ? body.container_size || null : existing.containerSize,
        pallets: nextPallets,
        charges: nextCharges,
        version: existing.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(appointments.id, id), eq(appointments.version, body.version)))
      .returning();

    if (updatedRows.length === 0) {
      throw Errors.conflict('This inbound appointment was modified by another user. Please refresh and retry.');
    }

    if (correctionAudit) {
      await writeAuditLog(ctx.db, {
        actorUserId: request.auth!.userId,
        actorEmail: request.auth!.email,
        action: 'inbound.post_status_corrected',
        targetType: 'inbound',
        targetId: id,
        requestId: request.id,
        ipAddress: request.ip,
        beforeState: { pallets: existing.pallets, charges: existing.charges },
        afterState: { pallets: nextPallets, charges: nextCharges },
      });
    }

    return updatedRows[0];
  });

  app.post('/inbounds/:id/close', { preHandler: requireStaffPermissions('inbounds.close') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'inbound ID');
    const body = closeInboundSchema.parse(request.body);
    const [existing] = await ctx.db.select().from(appointments).where(eq(appointments.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Inbound appointment not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);
    if (existing.status !== 'Open') {
      throw Errors.conflict('Only Open inbound appointments can be closed.');
    }

    const versionCond =
      body.version !== undefined
        ? and(eq(appointments.id, id), eq(appointments.status, 'Open'), eq(appointments.version, body.version))
        : and(eq(appointments.id, id), eq(appointments.status, 'Open'));

    const updated = await ctx.db
      .update(appointments)
      .set({
        status: 'Closed',
        pallets: body.pallets,
        notes: body.notes !== undefined ? body.notes || null : existing.notes,
        version: existing.version + 1,
        updatedAt: new Date(),
      })
      .where(versionCond)
      .returning();

    if (updated.length === 0) {
      throw Errors.conflict('Inbound appointment version or status conflict.');
    }
    return updated[0];
  });

  app.post('/inbounds/:id/cancel', { preHandler: requireStaffPermissions('inbounds.cancel') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'inbound ID');
    const body = cancelInboundSchema.parse(request.body);
    const [existing] = await ctx.db.select().from(appointments).where(eq(appointments.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Inbound appointment not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);
    if (existing.status !== 'Open') {
      throw Errors.conflict('Only Open inbound appointments can be canceled.');
    }

    const versionCond =
      body.version !== undefined
        ? and(eq(appointments.id, id), eq(appointments.status, 'Open'), eq(appointments.version, body.version))
        : and(eq(appointments.id, id), eq(appointments.status, 'Open'));

    const updated = await ctx.db
      .update(appointments)
      .set({
        status: 'Canceled',
        charges: body.charges.toFixed(2),
        notes: body.notes !== undefined ? body.notes || null : existing.notes,
        version: existing.version + 1,
        updatedAt: new Date(),
      })
      .where(versionCond)
      .returning();

    if (updated.length === 0) {
      throw Errors.conflict('Inbound appointment version or status conflict.');
    }
    return updated[0];
  });

  app.delete('/inbounds/:id', { preHandler: requireStaffPermissions('inbounds.delete') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'inbound ID');
    const [existing] = await ctx.db.select().from(appointments).where(eq(appointments.id, id)).limit(1);
    if (!existing) throw Errors.notFound('Inbound appointment not found.');
    assertWarehouseReadable(request.auth!, existing.warehouseId);

    await ctx.db.delete(appointments).where(eq(appointments.id, id));
    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'inbound.deleted',
      targetType: 'inbound',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
      beforeState: { container: existing.container, status: existing.status, date: existing.date },
    });
    return { ok: true };
  });
}
