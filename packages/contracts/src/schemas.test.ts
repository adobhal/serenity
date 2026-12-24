import { describe, expect, it } from 'vitest';
import {
  loginRequestSchema,
  moneySchema,
  paginationQuerySchema,
  resetPasswordSchema,
} from './schemas.js';

describe('zod schemas', () => {
  it('parses pagination with defaults and caps page_size', () => {
    expect(paginationQuerySchema.parse({})).toEqual({
      page: 1,
      page_size: 50,
      sort_by: undefined,
      sort_dir: undefined,
      q: undefined,
    });
    expect(paginationQuerySchema.parse({ page: '2', page_size: '200' }).page_size).toBe(200);
    expect(() => paginationQuerySchema.parse({ page_size: 201 })).toThrow();
  });

  it('normalizes money to two decimal places', () => {
    expect(moneySchema.parse('12.345')).toBe(12.35);
    expect(moneySchema.parse(10)).toBe(10);
    expect(() => moneySchema.parse(-1)).toThrow();
    expect(() => moneySchema.parse('not-money')).toThrow();
  });

  it('validates login and password reset payloads', () => {
    expect(loginRequestSchema.parse({ email: 'a@b.com', password: 'x' }).app_surface).toBeUndefined();
    expect(
      loginRequestSchema.parse({ email: 'a@b.com', password: 'x', app_surface: 'portal' }).app_surface,
    ).toBe('portal');
    expect(() => loginRequestSchema.parse({ email: 'bad', password: 'x' })).toThrow();

    expect(
      resetPasswordSchema.parse({
        uid: '1',
        token: 'a'.repeat(16),
        password: 'ValidPassword#2026',
      }).password,
    ).toBe('ValidPassword#2026');
  });
});