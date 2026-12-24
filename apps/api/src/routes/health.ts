import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { openApiRefs } from '../lib/openapi-schemas.js';

export async function registerHealthRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get(
    '/health/live',
    {
      schema: {
        response: { 200: openApiRefs.healthLive },
      },
    },
    async () => ({ status: 'ok' as const }),
  );

  app.get(
    '/health/ready',
    {
      schema: {
        response: { 200: openApiRefs.healthReady, 503: openApiRefs.healthReady },
      },
    },
    async (_req, reply) => {
    const checks: Record<string, string> = { db: 'ok', redis: 'ok' };
    let healthy = true;
    try {
      await ctx.pool.query('SELECT 1');
    } catch {
      checks.db = 'error';
      healthy = false;
    }
    if (ctx.redis) {
      try {
        const pong = await ctx.redis.ping();
        if (pong !== 'PONG') {
          checks.redis = 'error';
          healthy = false;
        }
      } catch {
        checks.redis = 'error';
        healthy = false;
      }
    }
    checks.db_pool_total = String(ctx.pool.totalCount);
    checks.db_pool_idle = String(ctx.pool.idleCount);
    checks.db_pool_waiting = String(ctx.pool.waitingCount);

    return reply.status(healthy ? 200 : 503).send({
      status: healthy ? 'ready' : 'degraded',
      checks,
    });
    },
  );
}
