import type { WmsEventEnvelope } from '@whrep/contracts';
import type { Redis } from 'ioredis';

export interface StreamEventMessage {
  streamId: string;
  wmsConnectionId: number;
  receivedAt: string;
  envelope: WmsEventEnvelope;
}

export interface PublishBatchResult {
  acceptedCount: number;
  streamIds: string[];
}

export interface EventStreamAdapter {
  publishBatch(
    wmsConnectionId: number,
    envelopes: readonly WmsEventEnvelope[],
  ): Promise<PublishBatchResult>;
  getBacklogLength(group?: string): Promise<number>;
  ensureConsumerGroup(group: string): Promise<void>;
  readBatch(options: {
    group: string;
    consumer: string;
    count: number;
    blockMs?: number;
  }): Promise<StreamEventMessage[]>;
  reclaimPending?(options: {
    group: string;
    consumer: string;
    minIdleMs: number;
    count: number;
  }): Promise<StreamEventMessage[]>;
  acknowledge(group: string, streamIds: readonly string[]): Promise<void>;
}

function parseStreamEntries(entries: [string, string[]][]): StreamEventMessage[] {
  const messages: StreamEventMessage[] = [];
  for (const [streamId, fields] of entries) {
    const map = new Map<string, string>();
    for (let i = 0; i < fields.length; i += 2) {
      const key = fields[i];
      const val = fields[i + 1];
      if (key !== undefined && val !== undefined) {
        map.set(key, val);
      }
    }
    const envelopeStr = map.get('envelope');
    if (!envelopeStr) continue;
    messages.push({
      streamId,
      wmsConnectionId: Number(map.get('wmsConnectionId') ?? 0),
      receivedAt: map.get('receivedAt') ?? new Date().toISOString(),
      envelope: JSON.parse(envelopeStr) as WmsEventEnvelope,
    });
  }
  return messages;
}

/**
 * Redis Streams implementation of EventStreamAdapter.
 * Designed so Kafka / Redpanda / AWS SQS / NATS JetStream adapters can replace this
 * without touching API ingestion or billing classification domain code.
 */
export class RedisEventStreamAdapter implements EventStreamAdapter {
  constructor(
    private readonly redis: Redis,
    private readonly streamKey: string,
    private readonly maxLenApproximate = 1_000_000,
    private readonly defaultGroup = 'whrep-billing-classifiers',
  ) {}

  async publishBatch(
    wmsConnectionId: number,
    envelopes: readonly WmsEventEnvelope[],
  ): Promise<PublishBatchResult> {
    if (envelopes.length === 0) {
      return { acceptedCount: 0, streamIds: [] };
    }
    const receivedAt = new Date().toISOString();
    const pipeline = this.redis.pipeline();
    for (const envelope of envelopes) {
      pipeline.xadd(
        this.streamKey,
        'MAXLEN',
        '~',
        String(this.maxLenApproximate),
        '*',
        'wmsConnectionId',
        String(wmsConnectionId),
        'receivedAt',
        receivedAt,
        'envelope',
        JSON.stringify(envelope),
      );
    }
    const results = await pipeline.exec();
    const streamIds: string[] = [];
    for (const res of results ?? []) {
      const [err, id] = res;
      if (err) throw err;
      streamIds.push(String(id));
    }
    return { acceptedCount: streamIds.length, streamIds };
  }

  /**
   * Returns unprocessed consumer-group backlog (pending + lag) rather than raw XLEN,
   * because XACK does not remove entries from the stream.
   */
  async getBacklogLength(group = this.defaultGroup): Promise<number> {
    try {
      const groups = (await this.redis.xinfo('GROUPS', this.streamKey)) as unknown[][];
      for (const entry of groups) {
        const kv = new Map<string, unknown>();
        for (let i = 0; i < entry.length; i += 2) {
          kv.set(String(entry[i]), entry[i + 1]);
        }
        if (kv.get('name') === group) {
          const pending = Number(kv.get('pending') ?? 0);
          const lagRaw = kv.get('lag');
          const lag = lagRaw === null || lagRaw === undefined ? 0 : Number(lagRaw);
          return (Number.isFinite(pending) ? pending : 0) + (Number.isFinite(lag) ? lag : 0);
        }
      }
      // Consumer group not yet initialized; fall back to stream length
      return await this.redis.xlen(this.streamKey);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('no such key') || msg.includes('ERR no such key')) {
        return 0;
      }
      throw err;
    }
  }

  async ensureConsumerGroup(group: string): Promise<void> {
    try {
      await this.redis.xgroup('CREATE', this.streamKey, group, '0', 'MKSTREAM');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('BUSYGROUP')) {
        throw err;
      }
    }
  }

  async readBatch(options: {
    group: string;
    consumer: string;
    count: number;
    blockMs?: number;
  }): Promise<StreamEventMessage[]> {
    const raw = (await this.redis.xreadgroup(
      'GROUP',
      options.group,
      options.consumer,
      'COUNT',
      String(options.count),
      'BLOCK',
      String(options.blockMs ?? 1000),
      'STREAMS',
      this.streamKey,
      '>',
    )) as [string, [string, string[]][]][] | null;

    if (!raw || raw.length === 0) return [];
    const messages: StreamEventMessage[] = [];
    for (const [, entries] of raw) {
      messages.push(...parseStreamEntries(entries));
    }
    return messages;
  }

  async reclaimPending(options: {
    group: string;
    consumer: string;
    minIdleMs: number;
    count: number;
  }): Promise<StreamEventMessage[]> {
    const raw = (await this.redis.call(
      'XAUTOCLAIM',
      this.streamKey,
      options.group,
      options.consumer,
      String(options.minIdleMs),
      '0-0',
      'COUNT',
      String(options.count),
    )) as [string, [string, string[]][], ...unknown[]] | null;

    if (!raw || !Array.isArray(raw[1]) || raw[1].length === 0) return [];
    return parseStreamEntries(raw[1]);
  }

  async acknowledge(group: string, streamIds: readonly string[]): Promise<void> {
    if (streamIds.length === 0) return;
    await this.redis.xack(this.streamKey, group, ...streamIds);
  }
}

/**
 * In-memory EventStreamAdapter for fast deterministic unit & integration tests.
 */
export class InMemoryEventStreamAdapter implements EventStreamAdapter {
  private seq = 0;
  private readonly queue: StreamEventMessage[] = [];
  private readonly acked = new Set<string>();

  async publishBatch(
    wmsConnectionId: number,
    envelopes: readonly WmsEventEnvelope[],
  ): Promise<PublishBatchResult> {
    const receivedAt = new Date().toISOString();
    const streamIds: string[] = [];
    for (const envelope of envelopes) {
      const streamId = `${Date.now()}-${++this.seq}`;
      this.queue.push({ streamId, wmsConnectionId, receivedAt, envelope });
      streamIds.push(streamId);
    }
    return { acceptedCount: streamIds.length, streamIds };
  }

  async getBacklogLength(): Promise<number> {
    return this.queue.filter((m) => !this.acked.has(m.streamId)).length;
  }

  async ensureConsumerGroup(_group: string): Promise<void> {
    // No-op in memory
  }

  async readBatch(options: {
    group: string;
    consumer: string;
    count: number;
  }): Promise<StreamEventMessage[]> {
    return this.queue.filter((m) => !this.acked.has(m.streamId)).slice(0, options.count);
  }

  async reclaimPending(options: {
    group: string;
    consumer: string;
    minIdleMs: number;
    count: number;
  }): Promise<StreamEventMessage[]> {
    return this.queue.filter((m) => !this.acked.has(m.streamId)).slice(0, options.count);
  }

  async acknowledge(_group: string, streamIds: readonly string[]): Promise<void> {
    for (const id of streamIds) {
      this.acked.add(id);
    }
  }
}

export interface ClassificationRuleInput {
  id: number;
  priority: number;
  wmsConnectionId: number | null;
  eventType: string;
  warehouseId: number | null;
  customerId: number | null;
  matchConditions: Record<string, unknown>;
  billingCategoryId: number;
  billingCodeId: number;
  quantityField: string;
  rateOverride: string | null;
}

export function sortClassificationRules(
  rules: readonly ClassificationRuleInput[],
): ClassificationRuleInput[] {
  return [...rules].sort((a, b) => a.priority - b.priority || a.id - b.id);
}

export interface ClassificationMatch {
  ruleId: number;
  billingCategoryId: number;
  billingCodeId: number;
  quantity: number;
  rateOverride: string | null;
}

function getNestedValue(obj: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc && typeof acc === 'object' && key in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[key];
    }
    return undefined;
  }, obj);
}

/**
 * Pure declarative WMS event classifier used by batched stream workers.
 * `rules` must be sorted by ascending priority (1 = highest), then id.
 */
export function classifyWmsEvent(
  event: {
    wmsConnectionId: number;
    eventType: string;
    warehouseId: number | null;
    customerId: number | null;
    quantity?: number;
    payload: Record<string, unknown>;
  },
  rules: readonly ClassificationRuleInput[],
): ClassificationMatch | null {
  for (const rule of rules) {
    if (rule.wmsConnectionId !== null && rule.wmsConnectionId !== event.wmsConnectionId) continue;
    if (rule.eventType !== '*' && rule.eventType !== event.eventType) continue;
    if (rule.warehouseId !== null && rule.warehouseId !== event.warehouseId) continue;
    if (rule.customerId !== null && rule.customerId !== event.customerId) continue;

    let allConditionsMatch = true;
    for (const [fieldPath, expected] of Object.entries(rule.matchConditions)) {
      const actual = getNestedValue(event.payload, fieldPath);
      if (Array.isArray(expected)) {
        if (!expected.includes(actual)) {
          allConditionsMatch = false;
          break;
        }
      } else if (actual !== expected) {
        allConditionsMatch = false;
        break;
      }
    }
    if (!allConditionsMatch) continue;

    const rawQty =
      rule.quantityField === 'quantity' && event.quantity !== undefined
        ? event.quantity
        : getNestedValue(event.payload, rule.quantityField);
    const parsedQty = Number(rawQty ?? 1);
    const quantity = Number.isFinite(parsedQty) && parsedQty >= 0 ? parsedQty : 1;

    return {
      ruleId: rule.id,
      billingCategoryId: rule.billingCategoryId,
      billingCodeId: rule.billingCodeId,
      quantity,
      rateOverride: rule.rateOverride,
    };
  }
  return null;
}
