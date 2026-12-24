import { describe, expect, it } from 'vitest';
import { parseSentToBillQuery } from './billing-list-filters.js';

describe('billing list sent_to_bill filter', () => {
  it('parses only true/false and ignores other values', () => {
    expect(parseSentToBillQuery('false')).toBe('false');
    expect(parseSentToBillQuery('true')).toBe('true');
    expect(parseSentToBillQuery('')).toBeUndefined();
    expect(parseSentToBillQuery('yes')).toBeUndefined();
  });

  it('supports ops snapshot unbilled trucking/projects links', () => {
    expect(parseSentToBillQuery('false')).toBe('false');
  });
});