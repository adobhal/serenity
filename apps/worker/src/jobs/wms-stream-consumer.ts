import type { Database } from '@whrep/db';
import { billableCharges, wmsEvents } from '@whrep/db';
import {
  classifyWmsEvent,
  type ClassificationMatch,
  type EventStreamAdapter,
  type StreamEventMessage,
} from '@whrep/events';
import { loadWmsClassificationContext } from '../lib/wms-classification-context-cache.js';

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

  const { codeById, whByExternal, custByExternal, sortedRules } =
    await loadWmsClassificationContext(db);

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