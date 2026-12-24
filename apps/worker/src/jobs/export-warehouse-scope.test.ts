import { describe, expect, it } from 'vitest';
import { resolveExportWarehouseIds } from './export-warehouse-scope.js';

describe('resolveExportWarehouseIds', () => {
  it('uses allowed_warehouse_ids when present', () => {
    expect(resolveExportWarehouseIds({ allowed_warehouse_ids: [3, 9] })).toEqual({
      mode: 'list',
      ids: [3, 9],
    });
  });

  it('returns none for empty allowed list', () => {
    expect(resolveExportWarehouseIds({ allowed_warehouse_ids: [] }).mode).toBe('none');
  });

  it('uses single warehouse_id when unrestricted', () => {
    expect(resolveExportWarehouseIds({ warehouse_id: 12 })).toEqual({ mode: 'single', ids: [12] });
  });

  it('defaults to all warehouses', () => {
    expect(resolveExportWarehouseIds({})).toEqual({ mode: 'all', ids: [] });
  });
});