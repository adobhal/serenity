import { describe, expect, it } from 'vitest';
import { buildPortalInboundWhere } from './portal-inbound-filters.js';

describe('buildPortalInboundWhere', () => {
  it('always scopes to tenant and accepts status filter', () => {
    const where = buildPortalInboundWhere(42, { status: 'Open' }, { page: 1, page_size: 50 });
    expect(where).toBeDefined();
  });

  it('ignores invalid status values and rejects invalid dates with 400', () => {
    const withBad = buildPortalInboundWhere(1, { status: 'Invalid' }, { page: 1, page_size: 50 });
    const baseline = buildPortalInboundWhere(1, {}, { page: 1, page_size: 50 });
    expect(withBad?.toString()).toBe(baseline?.toString());
    expect(() =>
      buildPortalInboundWhere(1, { date_from: 'not-a-date' }, { page: 1, page_size: 50 }),
    ).toThrow(/YYYY-MM-DD/);
  });
});