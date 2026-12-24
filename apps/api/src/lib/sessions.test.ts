import { describe, expect, it } from 'vitest';
import { getSessionCookieName, resolveSessionIdFromCookies } from './sessions.js';

describe('session cookies (dev surface isolation)', () => {
  it('uses distinct cookie names per surface when not secure', () => {
    expect(getSessionCookieName(false, 'staff')).toBe('whrep_staff_sid');
    expect(getSessionCookieName(false, 'portal')).toBe('whrep_portal_sid');
    expect(getSessionCookieName(false, undefined)).toBe('whrep_sid');
  });

  it('uses __Host cookie in production', () => {
    expect(getSessionCookieName(true, 'staff')).toBe('__Host-whrep_sid');
  });

  it('resolves session id from surface-specific dev cookies', () => {
    expect(
      resolveSessionIdFromCookies({ whrep_portal_sid: 'abc' }, false, 'portal'),
    ).toBe('abc');
    expect(
      resolveSessionIdFromCookies({ whrep_staff_sid: 'def' }, false, 'staff'),
    ).toBe('def');
  });
});