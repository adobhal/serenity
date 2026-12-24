import { buildApiUrl } from './url.js';

export type { components, operations, paths } from './generated/openapi.js';

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export interface PaginationMeta {
  page: number;
  page_size: number;
  total_items: number;
  total_pages: number;
}

export interface ListResponse<T, S = Record<string, unknown>> {
  items: T[];
  pagination: PaginationMeta;
  summary: S;
}

export interface AuthMeResponse {
  user: {
    id: number;
    first_name: string;
    last_name: string;
    full_name: string;
    email: string;
    user_type: 'staff' | 'customer';
  };
  profile: {
    id: number;
    name: string;
  };
  permissions: string[];
  warehouse_scope: 'all' | 'restricted';
  assigned_warehouses: Array<{ id: number; name: string; code: string | null }>;
  tenant: { id: number; name: string } | null;
  landing_path: string;
  csrf_token: string | null;
}

let cachedCsrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  cachedCsrfToken = token;
}

export function getCsrfToken(): string | null {
  return cachedCsrfToken;
}

export { buildApiUrl } from './url.js';

async function parseError(res: Response): Promise<never> {
  let body: ApiErrorBody = { code: 'request_failed', message: res.statusText || 'Request failed' };
  try {
    body = (await res.json()) as ApiErrorBody;
  } catch {
    // non-JSON response
  }
  throw new ApiClientError(res.status, body.code, body.message, body.details);
}

export async function apiRequest<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  options?: {
    query?: Record<string, string | number | boolean | undefined | null>;
    body?: unknown;
    headers?: Record<string, string>;
  },
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options?.headers ?? {}),
  };

  let bodyPayload: BodyInit | undefined;
  if (options?.body instanceof FormData) {
    bodyPayload = options.body;
  } else if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyPayload = JSON.stringify(options.body);
  }

  if (method !== 'GET' && cachedCsrfToken) {
    headers['X-CSRF-Token'] = cachedCsrfToken;
  }

  const res = await fetch(buildApiUrl(path, options?.query), {
    method,
    credentials: 'include',
    headers,
    body: bodyPayload,
  });

  if (!res.ok) {
    await parseError(res);
  }

  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    const data = (await res.json()) as T & { csrf_token?: string | null };
    if (data && typeof data === 'object' && 'csrf_token' in data && data.csrf_token) {
      setCsrfToken(data.csrf_token);
    }
    return data;
  }
  return (await res.text()) as unknown as T;
}

export async function apiDownload(
  path: string,
  options?: {
    method?: 'GET' | 'POST';
    query?: Record<string, string | number | boolean | undefined | null>;
    body?: unknown;
    fallbackFilename?: string;
  },
): Promise<void> {
  const method = options?.method ?? 'GET';
  const headers: Record<string, string> = {};
  let bodyPayload: BodyInit | undefined;
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyPayload = JSON.stringify(options.body);
  }
  if (method !== 'GET' && cachedCsrfToken) {
    headers['X-CSRF-Token'] = cachedCsrfToken;
  }
  const res = await fetch(buildApiUrl(path, options?.query), {
    method,
    credentials: 'include',
    headers,
    body: bodyPayload,
  });
  if (!res.ok) {
    await parseError(res);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') ?? '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] ?? options?.fallbackFilename ?? 'download.csv';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const api = {
  get: <T>(path: string, query?: Record<string, string | number | boolean | undefined | null>) =>
    apiRequest<T>('GET', path, { query }),
  post: <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
    apiRequest<T>('POST', path, { body, headers }),
  patch: <T>(path: string, body?: unknown) => apiRequest<T>('PATCH', path, { body }),
  delete: <T>(path: string) => apiRequest<T>('DELETE', path),
  download: apiDownload,
};
