import { describe, expect, it } from 'vitest';
import { buildApiUrl } from './url.js';

describe('buildApiUrl', () => {
  it('prefixes /api/v1 and normalizes paths', () => {
    expect(buildApiUrl('/auth/me')).toBe('/api/v1/auth/me');
    expect(buildApiUrl('inbounds')).toBe('/api/v1/inbounds');
  });

  it('omits empty query values', () => {
    expect(buildApiUrl('/inbounds', { view: 'today', warehouse_id: undefined, q: '' })).toBe(
      '/api/v1/inbounds?view=today',
    );
  });

  it('encodes query parameters', () => {
    expect(buildApiUrl('/outbounds', { status: 'Pending', q: 'a b' })).toBe(
      '/api/v1/outbounds?status=Pending&q=a+b',
    );
  });
});