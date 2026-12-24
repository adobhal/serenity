import { describe, expect, it } from 'vitest';
import { resolveAppShellGate } from './shell-gate.js';
import { customerMe, staffMe } from './test/fixtures.js';

describe('resolveAppShellGate', () => {
  it('blocks loading, anonymous, and wrong-surface sessions', () => {
    expect(resolveAppShellGate(true, null, 'staff')).toBe('loading');
    expect(resolveAppShellGate(false, null, 'staff')).toBe('unauthenticated');
    expect(resolveAppShellGate(false, customerMe(), 'staff')).toBe('wrong_surface');
    expect(resolveAppShellGate(false, staffMe(), 'customer')).toBe('wrong_surface');
  });

  it('allows matching staff and customer sessions', () => {
    expect(resolveAppShellGate(false, staffMe(), 'staff')).toBe('ready');
    expect(resolveAppShellGate(false, customerMe(), 'customer')).toBe('ready');
  });
});