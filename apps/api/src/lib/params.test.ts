import { describe, expect, it } from 'vitest';
import { ApiError } from './errors.js';
import {
  parseOptionalDateQuery,
  parseOptionalPositiveIntQuery,
  parseOptionalTimeQuery,
  parsePositiveIntId,
  parseRequiredDateQuery,
  parseRequiredTimeQuery,
} from './params.js';

describe('request parameter parsers', () => {
  it('parses valid positive integer IDs and rejects invalid values with 400', () => {
    expect(parsePositiveIntId('42')).toBe(42);
    expect(parsePositiveIntId(' 7 ')).toBe(7);

    for (const bad of ['', '0', '-5', '1.5', 'abc', '12abc', undefined]) {
      expect(() => parsePositiveIntId(bad)).toThrow(ApiError);
      try {
        parsePositiveIntId(bad);
      } catch (err) {
        expect((err as ApiError).statusCode).toBe(400);
      }
    }
  });

  it('parses optional positive integer query values', () => {
    expect(parseOptionalPositiveIntQuery(undefined, 'warehouse_id')).toBeUndefined();
    expect(parseOptionalPositiveIntQuery('', 'warehouse_id')).toBeUndefined();
    expect(parseOptionalPositiveIntQuery('12', 'warehouse_id')).toBe(12);
    expect(() => parseOptionalPositiveIntQuery('abc', 'warehouse_id')).toThrow(ApiError);
    expect(() => parseOptionalPositiveIntQuery('0', 'warehouse_id')).toThrow(ApiError);
  });

  it('parses ISO dates and times strictly', () => {
    expect(parseOptionalDateQuery(undefined, 'date_from')).toBeUndefined();
    expect(parseOptionalDateQuery('2026-12-24', 'date_from')).toBe('2026-12-24');
    expect(() => parseOptionalDateQuery('2026-02-30', 'date_from')).toThrow(ApiError);
    expect(() => parseOptionalDateQuery('12/24/2026', 'date_from')).toThrow(ApiError);
    expect(() => parseRequiredDateQuery('', 'date')).toThrow(ApiError);

    expect(parseOptionalTimeQuery('09:30', 'start_time')).toBe('09:30');
    expect(parseOptionalTimeQuery('09:30:15', 'start_time')).toBe('09:30');
    expect(() => parseOptionalTimeQuery('25:00', 'start_time')).toThrow(ApiError);
    expect(() => parseRequiredTimeQuery('', 'start_time')).toThrow(ApiError);
  });
});
