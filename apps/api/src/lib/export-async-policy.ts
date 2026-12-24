export const EXPORT_ASYNC_MIN_RANGE_DAYS = 62;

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