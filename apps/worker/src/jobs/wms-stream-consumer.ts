import { eq } from 'drizzle-orm';
import type { Database } from '@whrep/db';
import {
  billableCharges,
  billingClassificationRules,
  billingCodes,
  customers,
  warehouses,
  wmsEvents,
} from '@whrep/db';
import {
  classifyWmsEvent,
  sortClassificationRules,
  type ClassificationMatch,
  type EventStreamAdapter,
  type StreamEventMessage,
} from '@whrep/events';

const EVENT_INSERT_CHUNK = 75;

/**
 * High-throughput batched WMS event-stream consumer (Section 7.15).
 * Reads event batches from EventStreamAdapter, resolves dynamic warehouse_id & customer_id,
 * persists immutable raw events idempotently (ON CONFLICT DO NOTHING), runs prioritized
 * billing classification rules, and writes coded billable_charges for invoicing.
 */
export async function processWmsEventBatch(
  db: Database,
  messages: readonly StreamEventMessage[],
): Promise<{ processed: number; classified: number; unclassified: number; deadLetter: number }> {
  if (messages.length === 0) {
    return { processed: 0, classified: 0, unclassified: 0, deadLetter: 0 };
  }

  const [allWarehouses, allCustomers, activeRules, allCodes] = await Promise.all([
    db.select().from(warehouses),
    db.select().from(customers),
    db
      .select()
      .from(billingClassificationRules)
      .where(eq(billingClassificationRules.isActive, true)),
    db.select().from(billingCodes),
  ]);

  const codeById = new Map(allCodes.map((c) => [c.id, c]));
  const whByExternal = new Map<string, number>();
  for (const w of allWarehouses) {
    if (w.extensivWarehouseId) whByExternal.set(w.extensivWarehouseId, w.id);
    if (w.code) whByExternal.set(w.code, w.id);
    for (const val of Object.values(w.externalMappings ?? {})) {
      if (val) whByExternal.set(val, w.id);
    }
  }
  const custByExternal = new Map<string, { id: number; name: string; billCustomerId: string | null }>();
  for (const c of allCustomers) {
    if (c.threePlId) {
      custByExternal.set(c.threePlId, { id: c.id, name: c.name, billCustomerId: c.billCustomerId });
    }
    for (const val of Object.values(c.externalMappings ?? {})) {
      if (val) custByExternal.set(val, { id: c.id, name: c.name, billCustomerId: c.billCustomerId });
    }
  }

  const ruleInputs = activeRules.map((r) => ({
    id: r.id,
    priority: r.priority,
    wmsConnectionId: r.wmsConnectionId,
    eventType: r.eventType,
    warehouseId: r.warehouseId,
    customerId: r.customerId,
    matchConditions: r.matchConditions,
    billingCategoryId: r.billingCategoryId,
    billingCodeId: r.billingCodeId,
    quantityField: r.quantityField,
    rateOverride: r.rateOverride,
  }));
  const sortedRules = sortClassificationRules(ruleInputs);

  type InsertableEvent = typeof wmsEvents.$inferInsert;
  const planned: InsertableEvent[] = [];
  const chargePlans: Array<{
    dedupeKey: string;
    match: ClassificationMatch;
    warehouseId: number;
    customer: { id: number; name: string; billCustomerId: string };
    occurredAt: Date;
    wmsConnectionId: number;
    eventType: string;
    externalEventId: string;
  }> = [];
  const deadLetters: InsertableEvent[] = [];

  let classified = 0;
  let unclassified = 0;

  for (const msg of messages) {
    const env = msg.envelope;
    const occurredAt = new Date(env.occurred_at);
    const warehouseId = env.warehouse_external_id
      ? whByExternal.get(env.warehouse_external_id) ?? null
      : null;
    const cust = env.customer_external_id
      ? custByExternal.get(env.customer_external_id) ?? null
      : null;
    const dedupeKey = `${msg.wmsConnectionId}:${env.external_event_id}`;

    try {
      const match = classifyWmsEvent(
        {
          wmsConnectionId: msg.wmsConnectionId,
          eventType: env.event_type,
          warehouseId,
          customerId: cust?.id ?? null,
          quantity: env.quantity,
          payload: env.payload,
        },
        sortedRules,
      );

      const status = match ? 'classified' : 'unclassified';
      if (match) classified += 1;
      else unclassified += 1;

      planned.push({
        wmsConnectionId: msg.wmsConnectionId,
        externalEventId: env.external_event_id,
        eventType: env.event_type,
        warehouseId,
        customerId: cust?.id ?? null,
        warehouseExternalId: env.warehouse_external_id ?? null,
        customerExternalId: env.customer_external_id ?? null,
        occurredAt,
        receivedAt: new Date(msg.receivedAt),
        schemaVersion: env.schema_version,
        payload: env.payload,
        processingStatus: status,
        billingCategoryId: match?.billingCategoryId ?? null,
        billingCodeId: match?.billingCodeId ?? null,
        matchedRuleId: match?.ruleId ?? null,
        processedAt: new Date(),
      });

      if (match && warehouseId && cust?.billCustomerId) {
        chargePlans.push({
          dedupeKey,
          match,
          warehouseId,
          customer: { id: cust.id, name: cust.name, billCustomerId: cust.billCustomerId },
          occurredAt,
          wmsConnectionId: msg.wmsConnectionId,
          eventType: env.event_type,
          externalEventId: env.external_event_id,
        });
      }
    } catch (err) {
      deadLetters.push({
        wmsConnectionId: msg.wmsConnectionId,
        externalEventId: env.external_event_id,
        eventType: env.event_type,
        warehouseId,
        customerId: cust?.id ?? null,
        warehouseExternalId: env.warehouse_external_id ?? null,
        customerExternalId: env.customer_external_id ?? null,
        occurredAt,
        receivedAt: new Date(msg.receivedAt),
        schemaVersion: env.schema_version,
        payload: env.payload,
        processingStatus: 'dead_letter',
        errorMessage: err instanceof Error ? err.message : String(err),
        processedAt: new Date(),
      });
    }
  }

  const insertedIdByKey = new Map<string, number>();

  const insertChunks = [...planned, ...deadLetters];
  for (let i = 0; i < insertChunks.length; i += EVENT_INSERT_CHUNK) {
    const chunk = insertChunks.slice(i, i + EVENT_INSERT_CHUNK);
    const inserted = await db
      .insert(wmsEvents)
      .values(chunk)
      .onConflictDoNothing()
      .returning({
        id: wmsEvents.id,
        wmsConnectionId: wmsEvents.wmsConnectionId,
        externalEventId: wmsEvents.externalEventId,
      });
    for (const row of inserted) {
      insertedIdByKey.set(`${row.wmsConnectionId}:${row.externalEventId}`, row.id);
    }
  }

  const chargeValues: (typeof billableCharges.$inferInsert)[] = [];
  for (const plan of chargePlans) {
    const sourceEventId = insertedIdByKey.get(plan.dedupeKey);
    if (!sourceEventId) continue;
    const bCode = codeById.get(plan.match.billingCodeId);
    const unitPrice = Number(plan.match.rateOverride ?? bCode?.defaultRate ?? 0);
    const total = (plan.match.quantity * unitPrice).toFixed(2);
    chargeValues.push({
      sourceEventId,
      sourceEventOccurredAt: plan.occurredAt,
      wmsConnectionId: plan.wmsConnectionId,
      billingCategoryId: plan.match.billingCategoryId,
      billingCodeId: plan.match.billingCodeId,
      warehouseId: plan.warehouseId,
      customerId: plan.customer.id,
      billCustomerId: plan.customer.billCustomerId,
      billCustomerName: plan.customer.name,
      description: `${bCode?.name ?? plan.eventType} (${plan.externalEventId})`,
      quantity: plan.match.quantity.toFixed(3),
      unitPrice: unitPrice.toFixed(2),
      total,
      occurredAt: plan.occurredAt,
    });
  }

  for (let i = 0; i < chargeValues.length; i += EVENT_INSERT_CHUNK) {
    const slice = chargeValues.slice(i, i + EVENT_INSERT_CHUNK);
    if (slice.length > 0) {
      await db.insert(billableCharges).values(slice).onConflictDoNothing();
    }
  }

  return {
    processed: messages.length,
    classified,
    unclassified,
    deadLetter: deadLetters.length,
  };
}

export async function runWmsEventConsumerLoop(options: {
  db: Database;
  stream: EventStreamAdapter;
  group: string;
  consumerName: string;
  batchSize: number;
  signal: AbortSignal;
  onBatchError?: (err: unknown) => void;
}): Promise<void> {
  await options.stream.ensureConsumerGroup(options.group);
  while (!options.signal.aborted) {
    try {
      const batch = await options.stream.readBatch({
        group: options.group,
        consumer: options.consumerName,
        count: options.batchSize,
        blockMs: 2000,
      });
      if (batch.length === 0) continue;
      await processWmsEventBatch(options.db, batch);
      await options.stream.acknowledge(
        options.group,
        batch.map((m) => m.streamId),
      );
    } catch (err) {
      options.onBatchError?.(err);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}