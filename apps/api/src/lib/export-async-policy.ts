export const EXPORT_ASYNC_MIN_RANGE_DAYS = 62;
/** Maximum rows returned by synchronous CSV export endpoints. */
export const SYNC_EXPORT_MAX_ROWS = 15_000;

export function countDaysInclusive(from?: string, to?: string): number | null {
  if (!from || !to) return null;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  return Math.floor((b - a) / 86_400_000) + 1;
}

export function shouldUseAsyncExport(
  dateFrom?: string,
  dateTo?: string,
  forceAsync?: boolean,
): boolean {
  if (forceAsync) return true;
  if (!dateFrom || !dateTo) return true;
  const days = countDaysInclusive(dateFrom, dateTo);
  return days !== null && days > EXPORT_ASYNC_MIN_RANGE_DAYS;
}

/** Unbounded list exports (no date range) must use the async job pipeline. */
export function shouldForceAsyncExport(
  dateFrom?: string,
  dateTo?: string,
  listView?: string,
): boolean {
  const days = countDaysInclusive(dateFrom, dateTo);
  if (days !== null && days > EXPORT_ASYNC_MIN_RANGE_DAYS) return true;
  const view = listView?.trim().toLowerCase();
  if (view === 'today') return false;
  if (view && (!dateFrom || !dateTo)) return true;
  return false;
}