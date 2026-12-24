import type { FastifyRequest } from 'fastify';

export type AppSessionSurface = 'staff' | 'portal';

export function resolveAppSessionSurface(
  request: Pick<FastifyRequest, 'headers'>,
): AppSessionSurface | undefined {
  const raw = request.headers['x-app-surface'];
  return raw === 'staff' || raw === 'portal' ? raw : undefined;
}