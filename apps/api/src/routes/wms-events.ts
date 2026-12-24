import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, count, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  createBillingCategorySchema,
  createBillingCodeSchema,
  createBillingRuleSchema,
  createWmsConnectionSchema,
  updateWmsConnectionSchema,
  paginationQuerySchema,
  wmsEventBatchIngestSchema,
  type WmsEventEnvelope,
} from '@whrep/contracts';
import {
  billingCategories,
  billingClassificationRules,
  billingCodes,
  wmsConnections,
  wmsEvents,
} from '@whrep/db';
import type { AppContext } from '../context.js';
import { writeAuditLog } from '../lib/audit.js';
import { decryptWebhookSecret, encryptWebhookSecret } from '../lib/webhook-encryption.js';
import { Errors } from '../lib/errors.js';
import { parseOptionalPositiveIntQuery, parsePositiveIntId } from '../lib/params.js';
import { timingSafeEqualStr } from '../lib/password.js';
import { getAllowedWarehouseIds, requireStaffPermissions } from '../middleware/auth.js';

const reprocessWmsEventsSchema = z.object({
  event_ids: z.array(z.number().int().positive()).max(500).optional(),
  status: z.enum(['received', 'unclassified', 'dead_letter', 'classified']).optional(),
});

export async function registerWmsEventRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  /**
   * High-throughput non-blocking WMS event ingestion endpoint (Section 7.15).
   * Accepts single or batched envelopes (up to 500 events/request), validates auth via
   * scoped Bearer API key OR per-connection HMAC-SHA256 webhook signature, enforces stream
   * backpressure, enqueues onto the durable EventStream, and returns 202 Accepted immediately.
   */
  app.post('/integrations/wms/:connectionId/events', async (request, reply) => {
    const connectionId = parsePositiveIntId(
      (request.params as { connectionId: string }).connectionId,
      'WMS connection ID',
    );
    const [conn] = await ctx.db
      .select()
      .from(wmsConnections)
      .where(and(eq(wmsConnections.id, connectionId), eq(wmsConnections.status, 'active')))
      .limit(1);
    if (!conn) throw Errors.notFound('Active WMS connection not found.');

    // Authenticate via scoped API key OR HMAC webhook signature
    const hasApiKeyPermission =
      request.auth?.authType === 'api_key' &&
      (request.auth.permissions.has('integrations.wms.manage') ||
        request.auth.permissions.has('integrations.wms.ingest'));

    if (!hasApiKeyPermission) {
      const sigHeader = request.headers['x-webhook-signature'];
      const tsHeader = request.headers['x-webhook-timestamp'];
      if (
        typeof sigHeader !== 'string' ||
        typeof tsHeader !== 'string' ||
        !conn.webhookSecretCiphertext
      ) {
        throw Errors.unauthorized('Valid Bearer API key or HMAC webhook signature required.');
      }
      const tsMs = Number(tsHeader);
      if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
        throw Errors.unauthorized('Webhook timestamp outside allowed 5-minute replay window.');
      }
      const signingSecret = decryptWebhookSecret(conn.webhookSecretCiphertext, ctx.config);
      const rawPayload = request.rawBody?.length
        ? request.rawBody.toString('utf8')
        : JSON.stringify(request.body ?? {});
      const expected = crypto
        .createHmac('sha256', signingSecret)
        .update(`${tsHeader}.${rawPayload}`)
        .digest('hex');
      if (!timingSafeEqualStr(sigHeader, expected)) {
        throw Errors.unauthorized('Invalid webhook signature.');
      }
    }

    const rl = await ctx.rateLimiter.consume(`wms-ingest:${connectionId}`, 1200, 60);
    if (!rl.allowed) throw Errors.tooManyRequests('WMS ingestion rate limit exceeded.');

    const backlog = await ctx.eventStream.getBacklogLength(ctx.config.EVENT_STREAM_GROUP);
    if (backlog >= ctx.config.EVENT_STREAM_MAX_LAG) {
      return reply
        .status(503)
        .header('Retry-After', '10')
        .send({ code: 'backpressure', message: 'Event stream backlog threshold reached. Retry shortly.' });
    }

    const { events } = wmsEventBatchIngestSchema.parse(request.body);
    const published = await ctx.eventStream.publishBatch(connectionId, events);

    return reply.status(202).send({
      accepted: true,
      wms_connection_id: connectionId,
      accepted_count: published.acceptedCount,
    });
  });

  // --- WMS Connections ---
  app.get(
    '/wms-connections',
    { preHandler: requireStaffPermissions('integrations.wms.manage') },
    async () => {
      const items = await ctx.db
        .select({
          id: wmsConnections.id,
          name: wmsConnections.name,
          provider_type: wmsConnections.providerType,
          status: wmsConnections.status,
          config: wmsConnections.config,
          created_at: wmsConnections.createdAt,
        })
        .from(wmsConnections)
        .orderBy(wmsConnections.id);
      return { items };
    },
  );

  app.post(
    '/wms-connections',
    { preHandler: requireStaffPermissions('integrations.wms.manage') },
    async (request, reply) => {
      const body = createWmsConnectionSchema.parse(request.body);
      const [created] = await ctx.db
        .insert(wmsConnections)
        .values({
          name: body.name,
          providerType: body.provider_type,
          webhookSecretCiphertext: body.webhook_secret?.trim()
            ? encryptWebhookSecret(body.webhook_secret.trim(), ctx.config)
            : null,
          status: body.status,
          config: body.config,
        })
        .returning();
      await writeAuditLog(ctx.db, {
        actorUserId: request.auth!.userId,
        actorEmail: request.auth!.email,
        action: 'wms_connection.created',
        targetType: 'wms_connection',
        targetId: created!.id,
        requestId: request.id,
        ipAddress: request.ip,
      });
      const { webhookSecretCiphertext: _webhookSecret, ...safeCreated } = created!;
      return reply.status(201).send(safeCreated);
    },
  );

  app.patch(
    '/wms-connections/:id',
    { preHandler: requireStaffPermissions('integrations.wms.manage') },
    async (request) => {
      const id = parsePositiveIntId((request.params as { id: string }).id, 'WMS connection ID');
      const body = updateWmsConnectionSchema.parse(request.body);
      const [existing] = await ctx.db.select().from(wmsConnections).where(eq(wmsConnections.id, id)).limit(1);
      if (!existing) throw Errors.notFound('WMS connection not found.');

      const patch: Partial<typeof wmsConnections.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (body.name !== undefined) patch.name = body.name;
      if (body.status !== undefined) patch.status = body.status;
      if (body.config !== undefined) patch.config = body.config;
      if (body.webhook_secret !== undefined) {
        const trimmed = body.webhook_secret.trim();
        patch.webhookSecretCiphertext = trimmed
          ? encryptWebhookSecret(trimmed, ctx.config)
          : null;
      }

      const [updated] = await ctx.db
        .update(wmsConnections)
        .set(patch)
        .where(eq(wmsConnections.id, id))
        .returning();

      await writeAuditLog(ctx.db, {
        actorUserId: request.auth!.userId,
        actorEmail: request.auth!.email,
        action: body.webhook_secret !== undefined ? 'wms_connection.webhook_rotated' : 'wms_connection.updated',
        targetType: 'wms_connection',
        targetId: id,
        requestId: request.id,
        ipAddress: request.ip,
      });

      const { webhookSecretCiphertext: _webhookSecret, ...safeUpdated } = updated!;
      return safeUpdated;
    },
  );

  // --- Billing Categories, Codes & Classification Rules ---
  app.get(
    '/billing-categories',
    { preHandler: requireStaffPermissions('billing.codes.view') },
    async () => {
      const items = await ctx.db
        .select({
          id: billingCategories.id,
          name: billingCategories.name,
          code: billingCategories.code,
          description: billingCategories.description,
          is_active: billingCategories.isActive,
          created_at: billingCategories.createdAt,
        })
        .from(billingCategories)
        .orderBy(billingCategories.code);
      return { items };
    },
  );

  app.post(
    '/billing-categories',
    { preHandler: requireStaffPermissions('billing.codes.manage') },
    async (request, reply) => {
      const body = createBillingCategorySchema.parse(request.body);
      const [created] = await ctx.db
        .insert(billingCategories)
        .values({
          name: body.name,
          code: body.code.toUpperCase(),
          description: body.description || null,
          isActive: body.is_active,
        })
        .returning();
      return reply.status(201).send(created);
    },
  );

  app.get(
    '/billing-codes',
    { preHandler: requireStaffPermissions('billing.codes.view') },
    async () => {
      const items = await ctx.db
        .select({
          id: billingCodes.id,
          category_id: billingCodes.categoryId,
          category_name: billingCategories.name,
          code: billingCodes.code,
          name: billingCodes.name,
          bill_item_id: billingCodes.billItemId,
          unit_of_measure: billingCodes.unitOfMeasure,
          default_rate: billingCodes.defaultRate,
          is_active: billingCodes.isActive,
        })
        .from(billingCodes)
        .innerJoin(billingCategories, eq(billingCodes.categoryId, billingCategories.id))
        .orderBy(billingCodes.code);
      return { items };
    },
  );

  app.post(
    '/billing-codes',
    { preHandler: requireStaffPermissions('billing.codes.manage') },
    async (request, reply) => {
      const body = createBillingCodeSchema.parse(request.body);
      const [cat] = await ctx.db
        .select({ id: billingCategories.id })
        .from(billingCategories)
        .where(eq(billingCategories.id, body.category_id))
        .limit(1);
      if (!cat) throw Errors.badRequest('Selected billing category does not exist.');
      const [created] = await ctx.db
        .insert(billingCodes)
        .values({
          categoryId: body.category_id,
          code: body.code.toUpperCase(),
          name: body.name,
          billItemId: body.bill_item_id || null,
          unitOfMeasure: body.unit_of_measure,
          defaultRate: body.default_rate.toFixed(2),
          isActive: body.is_active,
        })
        .returning();
      return reply.status(201).send(created);
    },
  );

  app.get(
    '/billing-rules',
    { preHandler: requireStaffPermissions('billing.codes.view') },
    async () => {
      const items = await ctx.db
        .select({
          id: billingClassificationRules.id,
          name: billingClassificationRules.name,
          priority: billingClassificationRules.priority,
          wms_connection_id: billingClassificationRules.wmsConnectionId,
          event_type: billingClassificationRules.eventType,
          warehouse_id: billingClassificationRules.warehouseId,
          customer_id: billingClassificationRules.customerId,
          match_conditions: billingClassificationRules.matchConditions,
          billing_category_id: billingClassificationRules.billingCategoryId,
          billing_category_name: billingCategories.name,
          billing_code_id: billingClassificationRules.billingCodeId,
          billing_code: billingCodes.code,
          billing_code_name: billingCodes.name,
          quantity_field: billingClassificationRules.quantityField,
          rate_override: billingClassificationRules.rateOverride,
          is_active: billingClassificationRules.isActive,
          created_at: billingClassificationRules.createdAt,
        })
        .from(billingClassificationRules)
        .innerJoin(
          billingCategories,
          eq(billingClassificationRules.billingCategoryId, billingCategories.id),
        )
        .innerJoin(billingCodes, eq(billingClassificationRules.billingCodeId, billingCodes.id))
        .orderBy(billingClassificationRules.priority, billingClassificationRules.id);
      return { items };
    },
  );

  app.post(
    '/billing-rules',
    { preHandler: requireStaffPermissions('billing.codes.manage') },
    async (request, reply) => {
      const body = createBillingRuleSchema.parse(request.body);
      const [code] = await ctx.db
        .select({ id: billingCodes.id, categoryId: billingCodes.categoryId })
        .from(billingCodes)
        .where(eq(billingCodes.id, body.billing_code_id))
        .limit(1);
      if (!code) {
        throw Errors.badRequest('Selected billing code does not exist.');
      }
      if (code.categoryId !== body.billing_category_id) {
        throw Errors.badRequest('Selected billing code does not belong to the chosen billing category.');
      }
      const [created] = await ctx.db
        .insert(billingClassificationRules)
        .values({
          name: body.name,
          priority: body.priority,
          wmsConnectionId: body.wms_connection_id ?? null,
          eventType: body.event_type,
          warehouseId: body.warehouse_id ?? null,
          customerId: body.customer_id ?? null,
          matchConditions: body.match_conditions,
          billingCategoryId: body.billing_category_id,
          billingCodeId: body.billing_code_id,
          quantityField: body.quantity_field,
          rateOverride: body.rate_override != null ? body.rate_override.toFixed(2) : null,
          isActive: body.is_active,
        })
        .returning();
      return reply.status(201).send(created);
    },
  );

  // --- Inspect & Reprocess WMS Events ---
  app.get(
    '/wms-events',
    { preHandler: requireStaffPermissions('billing.events.view') },
    async (request) => {
      const raw = request.query as Record<string, string | undefined>;
      const query = paginationQuerySchema.parse(raw);
      const offset = (query.page - 1) * query.page_size;
      const allowedWh = getAllowedWarehouseIds(request.auth!);

      const conditions = [];
      if (allowedWh !== null) {
        conditions.push(allowedWh.length ? inArray(wmsEvents.warehouseId, allowedWh) : sql`FALSE`);
      }
      if (raw.status) conditions.push(eq(wmsEvents.processingStatus, raw.status));
      if (raw.event_type) conditions.push(eq(wmsEvents.eventType, raw.event_type));
      const connId = parseOptionalPositiveIntQuery(raw.wms_connection_id, 'wms_connection_id');
      if (connId !== undefined) {
        conditions.push(eq(wmsEvents.wmsConnectionId, connId));
      }
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

      const [{ total } = { total: 0 }] = await ctx.db
        .select({ total: count() })
        .from(wmsEvents)
        .where(whereClause);

      const rows = await ctx.db
        .select({
          id: wmsEvents.id,
          wms_connection_id: wmsEvents.wmsConnectionId,
          external_event_id: wmsEvents.externalEventId,
          event_type: wmsEvents.eventType,
          warehouse_id: wmsEvents.warehouseId,
          customer_id: wmsEvents.customerId,
          warehouse_external_id: wmsEvents.warehouseExternalId,
          customer_external_id: wmsEvents.customerExternalId,
          occurred_at: wmsEvents.occurredAt,
          received_at: wmsEvents.receivedAt,
          schema_version: wmsEvents.schemaVersion,
          processing_status: wmsEvents.processingStatus,
          billing_category_id: wmsEvents.billingCategoryId,
          billing_code_id: wmsEvents.billingCodeId,
          matched_rule_id: wmsEvents.matchedRuleId,
          error_message: wmsEvents.errorMessage,
          processed_at: wmsEvents.processedAt,
        })
        .from(wmsEvents)
        .where(whereClause)
        .orderBy(desc(wmsEvents.occurredAt), desc(wmsEvents.id))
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
          stream_backlog: await ctx.eventStream.getBacklogLength(ctx.config.EVENT_STREAM_GROUP),
        },
      };
    },
  );

  app.post(
    '/wms-events/reprocess',
    { preHandler: requireStaffPermissions('billing.events.reprocess') },
    async (request) => {
      const body = reprocessWmsEventsSchema.parse(request.body ?? {});
      const allowedWh = getAllowedWarehouseIds(request.auth!);
      const targetStatuses = body.status ? [body.status] : ['unclassified', 'dead_letter'];

      const conditions = [ne(wmsEvents.processingStatus, 'billed')];
      if (allowedWh !== null) {
        conditions.push(allowedWh.length ? inArray(wmsEvents.warehouseId, allowedWh) : sql`FALSE`);
      }
      if (body.event_ids && body.event_ids.length > 0) {
        conditions.push(inArray(wmsEvents.id, body.event_ids));
      } else {
        conditions.push(inArray(wmsEvents.processingStatus, targetStatuses));
      }

      const rows = await ctx.db
        .update(wmsEvents)
        .set({ processingStatus: 'received', errorMessage: null })
        .where(and(...conditions))
        .returning({
          id: wmsEvents.id,
          wmsConnectionId: wmsEvents.wmsConnectionId,
          externalEventId: wmsEvents.externalEventId,
          eventType: wmsEvents.eventType,
          warehouseExternalId: wmsEvents.warehouseExternalId,
          customerExternalId: wmsEvents.customerExternalId,
          schemaVersion: wmsEvents.schemaVersion,
          occurredAt: wmsEvents.occurredAt,
          payload: wmsEvents.payload,
        });

      const byConnection = new Map<number, WmsEventEnvelope[]>();
      for (const row of rows) {
        const list = byConnection.get(row.wmsConnectionId) ?? [];
        list.push({
          external_event_id: row.externalEventId,
          event_type: row.eventType,
          occurred_at: row.occurredAt.toISOString(),
          warehouse_external_id: row.warehouseExternalId ?? undefined,
          customer_external_id: row.customerExternalId ?? undefined,
          schema_version: row.schemaVersion || '1.0',
          payload: (row.payload as Record<string, unknown>) ?? {},
        });
        byConnection.set(row.wmsConnectionId, list);
      }

      for (const [connId, batch] of byConnection.entries()) {
        for (let i = 0; i < batch.length; i += 500) {
          await ctx.eventStream.publishBatch(connId, batch.slice(i, i + 500));
        }
      }

      await writeAuditLog(ctx.db, {
        actorUserId: request.auth!.userId,
        actorEmail: request.auth!.email,
        action: 'wms_events.reprocessed',
        targetType: 'wms_event',
        targetId: rows[0]?.id ?? null,
        requestId: request.id,
        ipAddress: request.ip,
        afterState: { queued_for_reprocess: rows.length, status: body.status ?? null },
      });

      return { queued_for_reprocess: rows.length };
    },
  );
}
