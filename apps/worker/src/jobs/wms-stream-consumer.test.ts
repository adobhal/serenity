import { describe, expect, it } from 'vitest';
import {
  billableCharges,
  billingClassificationRules,
  billingCodes,
  customers,
  warehouses,
  wmsEvents,
  type Database,
} from '@whrep/db';
import type { StreamEventMessage } from '@whrep/events';
import { processWmsEventBatch } from './wms-stream-consumer.js';

function createConsumerMockDb() {
  const insertedEvents: Array<Record<string, unknown>> = [];
  const insertedCharges: Array<Record<string, unknown>> = [];
  let nextEventId = 100;

  const db = {
    select() {
      return {
        from(table: unknown) {
          const resolveRows = () => {
            if (table === warehouses) {
              return [{ id: 1, code: 'LAX1', extensivWarehouseId: '101', externalMappings: {} }];
            }
            if (table === customers) {
              return [
                {
                  id: 10,
                  name: 'Apex Athletics LLC',
                  threePlId: 'APXA',
                  billCustomerId: '0cu01APEX',
                  externalMappings: {},
                },
              ];
            }
            if (table === billingClassificationRules) {
              return [
                {
                  id: 5,
                  priority: 10,
                  wmsConnectionId: 1,
                  eventType: 'inbound.received',
                  warehouseId: null,
                  customerId: null,
                  matchConditions: { load_type: 'palletized' },
                  billingCategoryId: 2,
                  billingCodeId: 3,
                  quantityField: 'pallets',
                  rateOverride: null,
                  isActive: true,
                },
              ];
            }
            if (table === billingCodes) {
              return [{ id: 3, code: 'RCV-PALLET', name: 'Palletized Receiving', defaultRate: '18.00' }];
            }
            return [];
          };
          const rows = resolveRows();
          const result = Promise.resolve(rows) as Promise<unknown[]> & {
            where: () => Promise<unknown[]>;
          };
          result.where = () => Promise.resolve(rows);
          return result;
        },
      };
    },
    insert(table: unknown) {
      return {
        values(val: Record<string, unknown> | Array<Record<string, unknown>>) {
          const rows = Array.isArray(val) ? val : [val];
          return {
            onConflictDoNothing() {
              if (table === wmsEvents) {
                insertedEvents.push(...rows);
                return {
                  returning() {
                    return Promise.resolve(
                      rows.map((row) => {
                        nextEventId += 1;
                        return {
                          id: nextEventId,
                          wmsConnectionId: row.wmsConnectionId,
                          externalEventId: row.externalEventId,
                        };
                      }),
                    );
                  },
                };
              }
              if (table === billableCharges) {
                insertedCharges.push(...rows);
              }
              return Promise.resolve([]);
            },
            onConflictDoUpdate() {
              if (table === wmsEvents) {
                insertedEvents.push(...rows);
                return {
                  returning() {
                    return Promise.resolve(
                      rows.map((row) => {
                        nextEventId += 1;
                        return {
                          id: nextEventId,
                          wmsConnectionId: row.wmsConnectionId,
                          externalEventId: row.externalEventId,
                          occurredAt: row.occurredAt,
                        };
                      }),
                    );
                  },
                };
              }
              return Promise.resolve([]);
            },
          };
        },
      };
    },
    async transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn(db);
    },
  };

  return { db: db as unknown as Database, insertedEvents, insertedCharges };
}

describe('processWmsEventBatch', () => {
  it('returns zeroes immediately for an empty batch', async () => {
    const { db } = createConsumerMockDb();
    await expect(processWmsEventBatch(db, [])).resolves.toEqual({
      processed: 0,
      classified: 0,
      unclassified: 0,
      deadLetter: 0,
    });
  });

  it('classifies matching WMS events into billable charges and marks unmatched events unclassified', async () => {
    const { db, insertedEvents, insertedCharges } = createConsumerMockDb();
    const messages: StreamEventMessage[] = [
      {
        streamId: '1-0',
        wmsConnectionId: 1,
        envelope: {
          external_event_id: 'evt-1',
          event_type: 'inbound.received',
          warehouse_external_id: '101',
          customer_external_id: 'APXA',
          occurred_at: '2026-12-24T12:00:00.000Z',
          schema_version: '1.0',
          payload: { load_type: 'palletized', pallets: 10 },
        },
      },
      {
        streamId: '2-0',
        wmsConnectionId: 1,
        envelope: {
          external_event_id: 'evt-2',
          event_type: 'unknown.event',
          warehouse_external_id: '101',
          customer_external_id: 'APXA',
          occurred_at: '2026-12-24T12:05:00.000Z',
          schema_version: '1.0',
          payload: {},
        },
      },
    ];

    const summary = await processWmsEventBatch(db, messages);
    expect(summary).toEqual({
      processed: 2,
      classified: 1,
      unclassified: 1,
      deadLetter: 0,
    });
    expect(insertedEvents).toHaveLength(2);
    expect(insertedCharges).toHaveLength(1);
    expect(insertedCharges[0]).toMatchObject({
      billingCodeId: 3,
      warehouseId: 1,
      customerId: 10,
      quantity: '10.000',
      unitPrice: '18.00',
      total: '180.00',
    });
  });

  it('dead-letters matched events that are missing a resolved warehouse or Bill.com customer ID', async () => {
    const { db, insertedEvents, insertedCharges } = createConsumerMockDb();
    const summary = await processWmsEventBatch(db, [
      {
        streamId: '3-0',
        wmsConnectionId: 1,
        envelope: {
          external_event_id: 'evt-missing-wh',
          event_type: 'inbound.received',
          warehouse_external_id: 'UNKNOWN-WH',
          customer_external_id: 'APXA',
          occurred_at: '2026-12-24T12:10:00.000Z',
          schema_version: '1.0',
          payload: { load_type: 'palletized', pallets: 5 },
        },
      },
    ]);
    expect(summary).toEqual({
      processed: 1,
      classified: 0,
      unclassified: 0,
      deadLetter: 1,
    });
    expect(insertedEvents).toHaveLength(1);
    expect(insertedEvents[0]).toMatchObject({
      processingStatus: 'dead_letter',
      billingCategoryId: null,
      billingCodeId: null,
      matchedRuleId: null,
    });
    expect(insertedCharges).toHaveLength(0);
  });
});