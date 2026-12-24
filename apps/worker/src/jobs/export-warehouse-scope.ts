/** Pure helpers shared with tests — mirrors async-export warehouse filter behavior. */
export function resolveExportWarehouseIds(filters: Record<string, unknown>): {
  mode: 'all' | 'single' | 'list' | 'none';
  ids: number[];
} {
  const allowed = filters.allowed_warehouse_ids;
  if (Array.isArray(allowed)) {
    const ids = allowed.map((v) => Number(v)).filter((n) => Number.isFinite(n));
    if (ids.length === 0) return { mode: 'none', ids: [] };
    return { mode: 'list', ids };
  }
  if (filters.warehouse_id !== undefined && filters.warehouse_id !== null && filters.warehouse_id !== '') {
    const id = Number(filters.warehouse_id);
    if (!Number.isFinite(id)) return { mode: 'none', ids: [] };
    return { mode: 'single', ids: [id] };
  }
  return { mode: 'all', ids: [] };
}