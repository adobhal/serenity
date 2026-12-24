import { describe, expect, it } from 'vitest';
import { AppError, Errors } from './errors.js';

describe('AppError helpers', () => {
  it('maps factory helpers to status codes', () => {
    expect(Errors.unauthorized().statusCode).toBe(401);
    expect(Errors.forbidden('nope').message).toBe('nope');
    expect(Errors.notFound().statusCode).toBe(404);
    expect(Errors.badRequest('bad').code).toBe('validation_error');
    expect(Errors.tooManyRequests().statusCode).toBe(429);
  });

  it('preserves instance type for handlers', () => {
    const err = new AppError(418, 'teapot', "I'm a teapot");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('AppError');
  });

  it('covers remaining HTTP factory helpers', () => {
    expect(Errors.conflict('dup').statusCode).toBe(409);
    expect(Errors.badGateway('up').statusCode).toBe(502);
    expect(Errors.gatewayTimeout().statusCode).toBe(504);
  });
});