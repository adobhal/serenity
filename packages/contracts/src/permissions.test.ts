import { describe, expect, it } from 'vitest';
import { PERMISSION_CATALOG, validateProfilePermissions } from './permissions.js';

describe('permission catalog integrity', () => {
  it('has unique permission codes', () => {
    const codes = PERMISSION_CATALOG.map((p) => p.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('rejects unknown permission codes on staff profiles', () => {
    const result = validateProfilePermissions('staff', ['totally.invalid', 'account.self']);
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });
});