import { describe, expect, it } from 'vitest';
import {
  EXPORT_ASYNC_MIN_RANGE_DAYS,
  SYNC_EXPORT_MAX_ROWS,
  countDaysInclusive,
  shouldForceAsyncExport,
  shouldUseAsyncExport,
} from './export-async-policy.js';

describe('export async policy', () => {
  it('counts inclusive calendar days', () => {
    expect(countDaysInclusive('2026-01-01', '2026-01-01')).toBe(1);
    expect(countDaysInclusive('2026-01-01', '2026-01-31')).toBe(31);
    expect(countDaysInclusive('2026-01-31', '2026-01-01')).toBeNull();
    expect(countDaysInclusive(undefined, '2026-01-01')).toBeNull();
  });

  it('chooses async export for long ranges, unbounded ranges, or when forced', () => {
    expect(shouldUseAsyncExport(undefined, undefined, true)).toBe(true);
    expect(shouldUseAsyncExport(undefined, undefined, false)).toBe(true);
    expect(shouldUseAsyncExport('2026-01-01', undefined, false)).toBe(true);
    const from = '2026-01-01';
    const to = '2026-03-15';
    expect(countDaysInclusive(from, to)!).toBeGreaterThan(EXPORT_ASYNC_MIN_RANGE_DAYS);
    expect(shouldUseAsyncExport(from, to, false)).toBe(true);
    expect(shouldUseAsyncExport('2026-01-01', '2026-01-15', false)).toBe(false);
  });

  it('forces async for unbounded list views and exposes sync row cap', () => {
    expect(shouldForceAsyncExport(undefined, undefined, 'all')).toBe(true);
    expect(shouldForceAsyncExport('2026-01-01', '2026-01-31', 'today')).toBe(false);
    expect(shouldForceAsyncExport(undefined, undefined, 'today')).toBe(false);
    expect(SYNC_EXPORT_MAX_ROWS).toBeGreaterThan(1000);
  });
});