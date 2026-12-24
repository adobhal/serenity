import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, api, apiRequest, getCsrfToken, setCsrfToken } from './index.js';

describe('@whrep/api-client HTTP layer', () => {
  beforeEach(() => {
    setCsrfToken(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setCsrfToken(null);
  });

  it('sends credentials and attaches CSRF on mutating requests', async () => {
    setCsrfToken('csrf-abc');
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await apiRequest('POST', '/auth/logout');

    expect(fetchMock).toHaveBeenCalledOnce();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.credentials).toBe('include');
    expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-abc');
    expect(getCsrfToken()).toBe('csrf-abc');
  });

  it('stores csrf_token from JSON responses', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ csrf_token: 'from-response' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const data = await apiRequest<{ csrf_token: string }>('GET', '/auth/me');
    expect(data.csrf_token).toBe('from-response');
    expect(getCsrfToken()).toBe('from-response');
  });

  it('exposes convenience verbs on api', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await api.get('/health/live', { ping: 1 });
    expect(fetchMock.mock.calls[0][0]).toContain('/api/v1/health/live?ping=1');
  });

  it('throws ApiClientError with API message bodies', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ code: 'forbidden', message: 'Nope' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiRequest('GET', '/users')).rejects.toEqual(
      expect.objectContaining<Partial<ApiClientError>>({
        name: 'ApiClientError',
        status: 403,
        code: 'forbidden',
        message: 'Nope',
      }),
    );
  });
});