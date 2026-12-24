/** Pure warehouse-scope resolver shared between async-export worker and unit tests. */
export function resolveExportWarehouseIds(filters: Record<string, unknown>): {
  mode: 'all' | 'single' | 'list' | 'none';
  ids: number[];
} {
  const hasExplicitWarehouse =
    filters.warehouse_id !== undefined && filters.warehouse_id !== null && filters.warehouse_id !== '';
  const requestedId = hasExplicitWarehouse ? Number(filters.warehouse_id) : null;
  if (hasExplicitWarehouse && !Number.isFinite(requestedId)) {
    return { mode: 'none', ids: [] };
  }

  const allowed = filters.allowed_warehouse_ids;
  if (Array.isArray(allowed)) {
    const ids = allowed.map((v) => Number(v)).filter((n) => Number.isFinite(n));
    if (ids.length === 0) return { mode: 'none', ids: [] };
    if (requestedId !== null) {
      return ids.includes(requestedId)
        ? { mode: 'single', ids: [requestedId] }
        : { mode: 'none', ids: [] };
    }
    return { mode: 'list', ids };
  }

  if (requestedId !== null) {
    return { mode: 'single', ids: [requestedId] };
  }

  if (filters.export_unrestricted === true) {
    return { mode: 'all', ids: [] };
  }

  return { mode: 'none', ids: [] };
}