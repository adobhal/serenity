import { describe, expect, it } from 'vitest';
import { resolveExportWarehouseIds } from './export-warehouse-scope.js';

describe('resolveExportWarehouseIds', () => {
  it('uses allowed_warehouse_ids when present without explicit warehouse_id', () => {
    expect(resolveExportWarehouseIds({ allowed_warehouse_ids: [3, 9] })).toEqual({
      mode: 'list',
      ids: [3, 9],
    });
  });

  it('narrows to single warehouse_id when it is within allowed_warehouse_ids', () => {
    expect(resolveExportWarehouseIds({ allowed_warehouse_ids: [3, 9], warehouse_id: 9 })).toEqual({
      mode: 'single',
      ids: [9],
    });
  });

  it('returns none when explicit warehouse_id is outside allowed_warehouse_ids', () => {
    expect(resolveExportWarehouseIds({ allowed_warehouse_ids: [3, 9], warehouse_id: 42 })).toEqual({
      mode: 'none',
      ids: [],
    });
  });

  it('returns none for empty allowed list or invalid warehouse_id', () => {
    expect(resolveExportWarehouseIds({ allowed_warehouse_ids: [] }).mode).toBe('none');
    expect(resolveExportWarehouseIds({ warehouse_id: 'not-a-number' }).mode).toBe('none');
  });

  it('uses single warehouse_id when unrestricted', () => {
    expect(resolveExportWarehouseIds({ warehouse_id: 12 })).toEqual({ mode: 'single', ids: [12] });
  });

  it('defaults to none without trusted unrestricted flag', () => {
    expect(resolveExportWarehouseIds({})).toEqual({ mode: 'none', ids: [] });
  });

  it('allows all warehouses only with export_unrestricted', () => {
    expect(resolveExportWarehouseIds({ export_unrestricted: true })).toEqual({
      mode: 'all',
      ids: [],
    });
  });
});