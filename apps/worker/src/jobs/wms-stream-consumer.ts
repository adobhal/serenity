import { ne, sql } from 'drizzle-orm';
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

const WMS_CONFLICT_TARGET = [
  wmsEvents.wmsConnectionId,
  wmsEvents.externalEventId,
  wmsEvents.occurredAt,
];

function eventDedupeKey(wmsConnectionId: number, externalEventId: string, occurredAt: Date): string {
  return `${wmsConnectionId}:${externalEventId}:${occurredAt.toISOString()}`;
}

/**
 * High-throughput batched WMS event-stream consumer (Section 7.15).
 * Reads event batches from EventStreamAdapter, resolves dynamic warehouse_id & customer_id,
 * persists/reprocesses raw events idempotently (updating non-billed rows on reprocess),
 * runs prioritized billing classification rules, dead-letters matched events missing billing
 * targets, and writes coded billable_charges for invoicing.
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
  const plannedByKey = new Map<string, InsertableEvent>();
  const chargePlansByKey = new Map<
    string,
    {
      dedupeKey: string;
      match: ClassificationMatch;
      warehouseId: number;
      customer: { id: number; name: string; billCustomerId: string };
      occurredAt: Date;
      wmsConnectionId: number;
      eventType: string;
      externalEventId: string;
    }
  >();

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
    const dedupeKey = eventDedupeKey(msg.wmsConnectionId, env.external_event_id, occurredAt);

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

      const missingBillingTarget = Boolean(match && (!warehouseId || !cust?.billCustomerId));
      const status = missingBillingTarget
        ? 'dead_letter'
        : match
          ? 'classified'
          : 'unclassified';
      const missingError = missingBillingTarget
        ? 'Matched billing rule but missing resolved warehouse or customer Bill.com ID.'
        : null;

      if (missingBillingTarget) deadLetter += 1;
      else if (match) classified += 1;
      else unclassified += 1;

      plannedByKey.set(dedupeKey, {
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
        billingCategoryId: match && !missingBillingTarget ? match.billingCategoryId : null,
        billingCodeId: match && !missingBillingTarget ? match.billingCodeId : null,
        matchedRuleId: match && !missingBillingTarget ? match.ruleId : null,
        errorMessage: missingError,
        processedAt: new Date(),
      });

      if (match && !missingBillingTarget && warehouseId && cust?.billCustomerId) {
        chargePlansByKey.set(dedupeKey, {
          dedupeKey,
          match,
          warehouseId,
          customer: { id: cust.id, name: cust.name, billCustomerId: cust.billCustomerId },
          occurredAt,
          wmsConnectionId: msg.wmsConnectionId,
          eventType: env.event_type,
          externalEventId: env.external_event_id,
        });
      } else {
        chargePlansByKey.delete(dedupeKey);
      }
    } catch (err) {
      deadLetter += 1;
      chargePlansByKey.delete(dedupeKey);
      plannedByKey.set(dedupeKey, {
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
        billingCategoryId: null,
        billingCodeId: null,
        matchedRuleId: null,
        errorMessage: err instanceof Error ? err.message : String(err),
        processedAt: new Date(),
      });
    }
  }

  const upsertRows = [...plannedByKey.values()];
  const insertedIdByKey = new Map<string, number>();

  await db.transaction(async (tx) => {
    for (let i = 0; i < upsertRows.length; i += EVENT_INSERT_CHUNK) {
      const chunk = upsertRows.slice(i, i + EVENT_INSERT_CHUNK);
      const upserted = await tx
        .insert(wmsEvents)
        .values(chunk)
        .onConflictDoUpdate({
          target: WMS_CONFLICT_TARGET,
          set: {
            warehouseId: sql`excluded.warehouse_id`,
            customerId: sql`excluded.customer_id`,
            processingStatus: sql`excluded.processing_status`,
            billingCategoryId: sql`excluded.billing_category_id`,
            billingCodeId: sql`excluded.billing_code_id`,
            matchedRuleId: sql`excluded.matched_rule_id`,
            errorMessage: sql`excluded.error_message`,
            processedAt: sql`excluded.processed_at`,
          },
          where: ne(wmsEvents.processingStatus, 'billed'),
        })
        .returning({
          id: wmsEvents.id,
          wmsConnectionId: wmsEvents.wmsConnectionId,
          externalEventId: wmsEvents.externalEventId,
          occurredAt: wmsEvents.occurredAt,
        });
      for (const row of upserted) {
        const occ = row.occurredAt instanceof Date ? row.occurredAt : new Date(row.occurredAt);
        insertedIdByKey.set(eventDedupeKey(row.wmsConnectionId, row.externalEventId, occ), row.id);
      }
    }

    const chargeValues: (typeof billableCharges.$inferInsert)[] = [];
    for (const plan of chargePlansByKey.values()) {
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
        await tx.insert(billableCharges).values(slice).onConflictDoNothing();
      }
    }
  });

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
  reclaimIntervalMs?: number;
  reclaimMinIdleMs?: number;
  onBatchError?: (err: unknown) => void;
}): Promise<void> {
  await options.stream.ensureConsumerGroup(options.group);
  const reclaimIntervalMs = options.reclaimIntervalMs ?? 30_000;
  const reclaimMinIdleMs = options.reclaimMinIdleMs ?? 60_000;
  let lastReclaimAt = 0;

  while (!options.signal.aborted) {
    try {
      const now = Date.now();
      if (options.stream.reclaimPending && now - lastReclaimAt >= reclaimIntervalMs) {
        lastReclaimAt = now;
        const reclaimed = await options.stream.reclaimPending({
          group: options.group,
          consumer: options.consumerName,
          minIdleMs: reclaimMinIdleMs,
          count: options.batchSize,
        });
        if (reclaimed.length > 0) {
          await processWmsEventBatch(options.db, reclaimed);
          await options.stream.acknowledge(
            options.group,
            reclaimed.map((m) => m.streamId),
          );
        }
      }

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