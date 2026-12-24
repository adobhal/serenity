import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';

export async function registerHealthRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/health/live', async () => ({ status: 'ok' }));

  app.get('/health/ready', async (_req, reply) => {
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
    return reply.status(healthy ? 200 : 503).send({
      status: healthy ? 'ready' : 'degraded',
      checks,
    });
  });
}
