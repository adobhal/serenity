import type { FastifyInstance } from 'fastify';
import { and, asc, count, desc, eq, gte, ilike, lte, or, sql } from 'drizzle-orm';
import { paginationQuerySchema } from '@whrep/contracts';
import {
  appointments,
  fbaRemovalReceipts,
  fbaRemovalSkus,
  fbaRemovals,
  outbounds,
  warehouses,
} from '@whrep/db';
import type { AppContext } from '../context.js';
import { Errors } from '../lib/errors.js';
import { parseOptionalDateQuery, parsePositiveIntId } from '../lib/params.js';
import { requirePortalPermissions } from '../middleware/auth.js';

export async function registerPortalRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // --- Portal Inbounds (strictly tenant-scoped, charges HIDDEN) ---
  app.get(
    '/portal/inbounds',
    { preHandler: requirePortalPermissions('portal.inbounds.view') },
    async (request) => {
      const tenantId = request.auth!.customerId!;
      const raw = request.query as Record<string, string | undefined>;
      const query = paginationQuerySchema.parse(raw);
      const offset = (query.page - 1) * query.page_size;

      const conditions = [eq(appointments.customerId, tenantId)];
      if (raw.status && ['Open', 'Closed', 'Canceled'].includes(raw.status)) {
        conditions.push(eq(appointments.status, raw.status));
      }
      const dateFrom = parseOptionalDateQuery(raw.date_from, 'date_from');
      const dateTo = parseOptionalDateQuery(raw.date_to, 'date_to');
      if (dateFrom) conditions.push(gte(appointments.date, dateFrom));
      if (dateTo) conditions.push(lte(appointments.date, dateTo));
      if (query.q) {
        const pattern = `%${query.q}%`;
        conditions.push(
          or(
            ilike(appointments.container, pattern),
            ilike(appointments.po, pattern),
            ilike(appointments.carrier, pattern),
          )!,
        );
      }
      const whereClause = and(...conditions);

      const [{ total } = { total: 0 }] = await ctx.db
        .select({ total: count() })
        .from(appointments)
        .where(whereClause);

      const items = await ctx.db
        .select({
          id: appointments.id,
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
          // charges intentionally omitted from customer portal
        })
        .from(appointments)
        .leftJoin(warehouses, eq(appointments.warehouseId, warehouses.id))
        .where(whereClause)
        .orderBy(asc(appointments.date), asc(appointments.startTime))
        .limit(query.page_size)
        .offset(offset);

      return {
        items,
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

  app.get(
    '/portal/inbounds/:id',
    { preHandler: requirePortalPermissions('portal.inbounds.view') },
    async (request) => {
      const tenantId = request.auth!.customerId!;
      const id = parsePositiveIntId((request.params as { id: string }).id, 'record ID');
      const [row] = await ctx.db
        .select({
          id: appointments.id,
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
        })
        .from(appointments)
        .leftJoin(warehouses, eq(appointments.warehouseId, warehouses.id))
        .where(and(eq(appointments.id, id), eq(appointments.customerId, tenantId)))
        .limit(1);
      if (!row) throw Errors.notFound('Inbound appointment not found.');
      return row;
    },
  );

  // --- Portal Outbounds & POD Download ---
  app.get(
    '/portal/outbounds',
    { preHandler: requirePortalPermissions('portal.outbounds.view') },
    async (request) => {
      const tenantId = request.auth!.customerId!;
      const raw = request.query as Record<string, string | undefined>;
      const query = paginationQuerySchema.parse(raw);
      const offset = (query.page - 1) * query.page_size;

      const conditions = [eq(outbounds.customerId, tenantId)];
      if (raw.status && ['Pending', 'Shipped', 'Canceled'].includes(raw.status)) {
        conditions.push(eq(outbounds.status, raw.status));
      }
      if (query.q) {
        const pattern = `%${query.q}%`;
        conditions.push(
          or(ilike(outbounds.fbaId, pattern), ilike(outbounds.arn, pattern), ilike(outbounds.carrier, pattern))!,
        );
      }
      const whereClause = and(...conditions);

      const [{ total } = { total: 0 }] = await ctx.db
        .select({ total: count() })
        .from(outbounds)
        .where(whereClause);

      const items = await ctx.db
        .select({
          id: outbounds.id,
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
        })
        .from(outbounds)
        .leftJoin(warehouses, eq(outbounds.warehouseId, warehouses.id))
        .where(whereClause)
        .orderBy(desc(outbounds.pickUpDate), desc(outbounds.id))
        .limit(query.page_size)
        .offset(offset);

      return {
        items,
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

  app.get(
    '/portal/outbounds/:id',
    { preHandler: requirePortalPermissions('portal.outbounds.view') },
    async (request) => {
      const tenantId = request.auth!.customerId!;
      const id = parsePositiveIntId((request.params as { id: string }).id, 'record ID');
      const [row] = await ctx.db
        .select({
          id: outbounds.id,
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
        })
        .from(outbounds)
        .leftJoin(warehouses, eq(outbounds.warehouseId, warehouses.id))
        .where(and(eq(outbounds.id, id), eq(outbounds.customerId, tenantId)))
        .limit(1);
      if (!row) throw Errors.notFound('Outbound shipment not found.');
      return row;
    },
  );

  app.get(
    '/portal/outbounds/:id/delivery',
    { preHandler: requirePortalPermissions('portal.outbounds.download') },
    async (request, reply) => {
      const tenantId = request.auth!.customerId!;
      const id = parsePositiveIntId((request.params as { id: string }).id, 'record ID');
      const [row] = await ctx.db
        .select()
        .from(outbounds)
        .where(and(eq(outbounds.id, id), eq(outbounds.customerId, tenantId)))
        .limit(1);
      if (!row || !row.deliveryStorageKey) {
        throw Errors.notFound('Proof of delivery not found.');
      }
      const obj = await ctx.podStorage.getObject(row.deliveryStorageKey);
      if (!obj) throw Errors.notFound('Proof-of-delivery object not found.');

      const filename = (row.deliveryOriginalName || 'proof-of-delivery.pdf').replace(/"/g, '');
      return reply
        .header('Content-Type', row.deliveryContentType || obj.contentType)
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .header('X-Content-Type-Options', 'nosniff')
        .send(obj.body);
    },
  );

  // --- Portal FBA Removals ---
  app.get(
    '/portal/fba-removals',
    { preHandler: requirePortalPermissions('portal.fba.view') },
    async (request) => {
      const tenantId = request.auth!.customerId!;
      const raw = request.query as Record<string, string | undefined>;
      const query = paginationQuerySchema.parse(raw);
      const offset = (query.page - 1) * query.page_size;

      const conditions = [eq(fbaRemovals.customerId, tenantId)];
      if (raw.status && ['Open', 'Complete', 'Canceled'].includes(raw.status)) {
        conditions.push(eq(fbaRemovals.status, raw.status));
      }
      if (query.q) {
        const pattern = `%${query.q}%`;
        conditions.push(or(ilike(fbaRemovals.reference, pattern), ilike(warehouses.name, pattern))!);
      }
      const whereClause = and(...conditions);

      const [{ total } = { total: 0 }] = await ctx.db
        .select({ total: count() })
        .from(fbaRemovals)
        .innerJoin(warehouses, eq(fbaRemovals.warehouseId, warehouses.id))
        .where(whereClause);

      const items = await ctx.db
        .select({
          id: fbaRemovals.id,
          warehouse_name: warehouses.name,
          reference: fbaRemovals.reference,
          status: fbaRemovals.status,
          created_at: fbaRemovals.createdAt,
          updated_at: fbaRemovals.updatedAt,
        })
        .from(fbaRemovals)
        .innerJoin(warehouses, eq(fbaRemovals.warehouseId, warehouses.id))
        .where(whereClause)
        .orderBy(desc(fbaRemovals.createdAt), desc(fbaRemovals.id))
        .limit(query.page_size)
        .offset(offset);

      return {
        items,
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

  app.get(
    '/portal/fba-removals/:id',
    { preHandler: requirePortalPermissions('portal.fba.view') },
    async (request) => {
      const tenantId = request.auth!.customerId!;
      const id = parsePositiveIntId((request.params as { id: string }).id, 'record ID');
      const [rem] = await ctx.db
        .select({
          id: fbaRemovals.id,
          warehouse_name: warehouses.name,
          reference: fbaRemovals.reference,
          status: fbaRemovals.status,
          created_at: fbaRemovals.createdAt,
          updated_at: fbaRemovals.updatedAt,
        })
        .from(fbaRemovals)
        .innerJoin(warehouses, eq(fbaRemovals.warehouseId, warehouses.id))
        .where(and(eq(fbaRemovals.id, id), eq(fbaRemovals.customerId, tenantId)))
        .limit(1);
      if (!rem) throw Errors.notFound('FBA removal not found.');

      const [skus, receipts] = await Promise.all([
        ctx.db.select().from(fbaRemovalSkus).where(eq(fbaRemovalSkus.removalId, id)),
        ctx.db.select().from(fbaRemovalReceipts).where(eq(fbaRemovalReceipts.removalId, id)),
      ]);
      const receivedBySku = new Map<number, number>();
      for (const r of receipts) {
        receivedBySku.set(r.skuId, (receivedBySku.get(r.skuId) ?? 0) + r.receivedQty + r.damagedQty);
      }

      return {
        ...rem,
        skus: skus.map((s) => {
          const totalReceived = receivedBySku.get(s.id) ?? 0;
          return {
            id: s.id,
            sku: s.sku,
            quantity: s.quantity,
            box_size: s.boxSize,
            box_weight_lb: Number(s.boxWeightLb),
            qty_per_box: s.qtyPerBox,
            boxes: s.boxes,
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
        })),
      };
    },
  );
}
