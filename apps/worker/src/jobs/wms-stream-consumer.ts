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
  type EventStreamAdapter,
  type StreamEventMessage,
} from '@whrep/events';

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

  let classified = 0;
  let unclassified = 0;
  let deadLetter = 0;

  for (const msg of messages) {
    const env = msg.envelope;
    const occurredAt = new Date(env.occurred_at);
    const warehouseId = env.warehouse_external_id
      ? whByExternal.get(env.warehouse_external_id) ?? null
      : null;
    const cust = env.customer_external_id
      ? custByExternal.get(env.customer_external_id) ?? null
      : null;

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
        ruleInputs,
      );

      const status = match ? 'classified' : 'unclassified';
      const inserted = await db
        .insert(wmsEvents)
        .values({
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
        })
        .onConflictDoNothing()
        .returning({ id: wmsEvents.id });

      if (match && inserted[0] && warehouseId && cust?.billCustomerId) {
        const bCode = codeById.get(match.billingCodeId);
        const unitPrice = Number(match.rateOverride ?? bCode?.defaultRate ?? 0);
        const total = (match.quantity * unitPrice).toFixed(2);
        await db
          .insert(billableCharges)
          .values({
            sourceEventId: inserted[0].id,
            sourceEventOccurredAt: occurredAt,
            wmsConnectionId: msg.wmsConnectionId,
            billingCategoryId: match.billingCategoryId,
            billingCodeId: match.billingCodeId,
            warehouseId,
            customerId: cust.id,
            billCustomerId: cust.billCustomerId,
            billCustomerName: cust.name,
            description: `${bCode?.name ?? env.event_type} (${env.external_event_id})`,
            quantity: match.quantity.toFixed(3),
            unitPrice: unitPrice.toFixed(2),
            total,
            occurredAt,
          })
          .onConflictDoNothing();
      }

      if (match) classified += 1;
      else unclassified += 1;
    } catch (err) {
      deadLetter += 1;
      await db
        .insert(wmsEvents)
        .values({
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
        })
        .onConflictDoNothing();
    }
  }

  return {
    processed: messages.length,
    classified,
    unclassified,
    deadLetter,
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
