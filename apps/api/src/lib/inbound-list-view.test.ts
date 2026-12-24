import { describe, expect, it } from 'vitest';
import { inboundViewUsesTodayOpenFilter, normalizeInboundListView } from './inbound-list-view.js';

describe('inbound list view', () => {
  it('defaults to today (open appointments on current business date)', () => {
    expect(normalizeInboundListView(undefined)).toBe('today');
    expect(inboundViewUsesTodayOpenFilter('today')).toBe(true);
  });

  it('treats unknown views as all', () => {
    expect(normalizeInboundListView('weird')).toBe('all');
    expect(inboundViewUsesTodayOpenFilter('all')).toBe(false);
  });

  it('matches ops snapshot link ?view=today', () => {
    expect(normalizeInboundListView('today')).toBe('today');
    expect(inboundViewUsesTodayOpenFilter(normalizeInboundListView('today'))).toBe(true);
  });
});