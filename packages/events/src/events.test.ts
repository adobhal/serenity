import { describe, expect, it, vi } from 'vitest';
import {
  InMemoryEventStreamAdapter,
  RedisEventStreamAdapter,
  classifyWmsEvent,
  sortClassificationRules,
} from './index.js';

describe('@whrep/events', () => {
  it('publishes, reads, and acknowledges WMS event batches', async () => {
    const stream = new InMemoryEventStreamAdapter();
    const res = await stream.publishBatch(1, [
      {
        external_event_id: 'evt-1',
        event_type: 'order.picked',
        occurred_at: '2026-12-23T18:00:00.000Z',
        schema_version: '1.0',
        quantity: 4,
        payload: { channel: 'B2C', cartons: 4 },
      },
    ]);
    expect(res.acceptedCount).toBe(1);
    expect(await stream.getBacklogLength()).toBe(1);

    const batch = await stream.readBatch({ group: 'g1', consumer: 'c1', count: 10 });
    expect(batch).toHaveLength(1);
    const reclaimed = await stream.reclaimPending({ group: 'g1', consumer: 'c2', minIdleMs: 0, count: 10 });
    expect(reclaimed).toHaveLength(1);
    await stream.acknowledge('g1', [batch[0]!.streamId]);
    expect(await stream.getBacklogLength()).toBe(0);
  });

  it('computes Redis backlog from consumer group pending + lag instead of total XLEN', async () => {
    const fakeRedis = {
      xinfo: vi.fn().mockResolvedValue([
        ['name', 'other-group', 'pending', 99, 'lag', 100],
        ['name', 'whrep-billing-classifiers', 'pending', 3, 'lag', 5],
      ]),
      xlen: vi.fn().mockResolvedValue(999_999),
    };
    const adapter = new RedisEventStreamAdapter(fakeRedis as never, 'whrep:wms:events');
    expect(await adapter.getBacklogLength('whrep-billing-classifiers')).toBe(8);
    expect(fakeRedis.xlen).not.toHaveBeenCalled();
  });

  it('classifies WMS events by rule priority and payload conditions', () => {
    const rules = [
      {
        id: 1,
        priority: 20,
        wmsConnectionId: null,
        eventType: 'order.picked',
        warehouseId: null,
        customerId: null,
        matchConditions: {},
        billingCategoryId: 10,
        billingCodeId: 100,
        quantityField: 'cartons',
        rateOverride: null,
      },
      {
        id: 2,
        priority: 10,
        wmsConnectionId: 1,
        eventType: 'order.picked',
        warehouseId: 5,
        customerId: 9,
        matchConditions: { 'meta.rush': true },
        billingCategoryId: 10,
        billingCodeId: 101,
        quantityField: 'cartons',
        rateOverride: '4.50',
      },
    ];

    const sortedRules = sortClassificationRules(rules);
    const rushMatch = classifyWmsEvent(
      {
        wmsConnectionId: 1,
        eventType: 'order.picked',
        warehouseId: 5,
        customerId: 9,
        payload: { cartons: 3, meta: { rush: true } },
      },
      sortedRules,
    );
    expect(rushMatch?.billingCodeId).toBe(101);
    expect(rushMatch?.quantity).toBe(3);
    expect(rushMatch?.rateOverride).toBe('4.50');

    const fallbackMatch = classifyWmsEvent(
      {
        wmsConnectionId: 1,
        eventType: 'order.picked',
        warehouseId: 5,
        customerId: 9,
        payload: { cartons: 2, meta: { rush: false } },
      },
      sortedRules,
    );
    expect(fallbackMatch?.billingCodeId).toBe(100);
    expect(fallbackMatch?.quantity).toBe(2);
  });
});
