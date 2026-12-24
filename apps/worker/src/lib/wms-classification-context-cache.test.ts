import { describe, expect, it } from 'vitest';
import {
  billingClassificationRules,
  billingCodes,
  customers,
  warehouses,
  type Database,
} from '@whrep/db';
import {
  clearWmsClassificationContextCache,
  loadWmsClassificationContext,
} from './wms-classification-context-cache.js';

describe('wms classification context cache', () => {
  it('reuses cached masters within TTL', async () => {
    clearWmsClassificationContextCache();
    let selectCalls = 0;
    const db = {
      select() {
        selectCalls += 1;
        return {
          from(table: unknown) {
            const chain = {
              where() {
                return chain;
              },
              then(resolve: (rows: unknown[]) => unknown) {
                if (table === warehouses) {
                  return Promise.resolve(resolve([{ id: 1, code: 'LAX', extensivWarehouseId: null, externalMappings: {} }]));
                }
                if (table === customers) {
                  return Promise.resolve(resolve([]));
                }
                if (table === billingClassificationRules) {
                  return Promise.resolve(resolve([]));
                }
                if (table === billingCodes) {
                  return Promise.resolve(resolve([]));
                }
                return Promise.resolve(resolve([]));
              },
            };
            return chain;
          },
        };
      },
    } as unknown as Database;

    await loadWmsClassificationContext(db);
    const queriesAfterWarm = selectCalls;
    expect(queriesAfterWarm).toBeGreaterThan(0);
    await loadWmsClassificationContext(db);
    expect(selectCalls).toBe(queriesAfterWarm);
  });
});