import { Readable } from 'node:stream';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import swagger from '@fastify/swagger';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { MAX_POD_SIZE_BYTES } from '@whrep/contracts';
import type { AppContext } from './context.js';
import { AppError, Errors } from './lib/errors.js';
import { resolveAuthContext } from './middleware/auth.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerBillingRoutes } from './routes/billing.js';
import { registerCustomerRoutes } from './routes/customers.js';
import { registerFbaRoutes } from './routes/fba.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerInboundRoutes } from './routes/inbounds.js';
import { registerOutboundRoutes } from './routes/outbounds.js';
import { registerPortalRoutes } from './routes/portal.js';
import { registerProspectRoutes } from './routes/prospects.js';
import { registerWarehouseRoutes } from './routes/warehouses.js';
import { registerWmsEventRoutes } from './routes/wms-events.js';
import { registerOperationsRoutes } from './routes/operations.js';
import { registerOpenApiSchemas } from './lib/openapi-schemas.js';

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: Buffer;
  }
}

export async function buildApp(ctx: AppContext): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      ctx.config.NODE_ENV === 'test'
        ? false
        : {
            level: ctx.config.NODE_ENV === 'production' ? 'info' : 'debug',
            redact: ['req.headers.authorization', 'req.headers.cookie', 'req.body.password'],
          },
    // Single-hop default (see TRUST_PROXY); boolean satisfies Fastify types while matching nginx/LB setups.
    trustProxy: ctx.config.TRUST_PROXY !== 0,
    bodyLimit: 10 * 1024 * 1024, // Supports 500-event WMS ingestion batches
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
      },
    },
  });
  await app.register(cookie, {
    secret: ctx.config.SESSION_SECRET,
  });
  await app.register(multipart, {
    limits: {
      fileSize: MAX_POD_SIZE_BYTES + 1024,
      files: 1,
    },
  });
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Warehouse Republic Operations Platform API',
        version: '1.0.0',
      },
      servers: [{ url: '/api/v1' }],
    },
  });
  registerOpenApiSchemas(app);

  app.addHook('onResponse', async (request, reply) => {
    if (ctx.config.NODE_ENV === 'test') return;
    const ms = reply.elapsedTime;
    if (ms >= 2000) {
      request.log.warn(
        { method: request.method, url: request.url, statusCode: reply.statusCode, responseTimeMs: ms },
        'slow request',
      );
    }
  });

  app.addHook('preParsing', async (request, _reply, payload) => {
    const pathOnly = request.url.split('?')[0] ?? '';
    if (
      request.method === 'POST' &&
      /\/api\/v1\/integrations\/wms\/\d+\/events$/.test(pathOnly)
    ) {
      const chunks: Buffer[] = [];
      for await (const chunk of payload as AsyncIterable<Buffer | string>) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const raw = Buffer.concat(chunks);
      request.rawBody = raw;
      return Readable.from(raw);
    }
    return payload;
  });

  // Resolve Redis session or scoped Bearer API key on every request
  app.addHook('onRequest', async (request) => {
    request.auth = (await resolveAuthContext(
      request,
      ctx.db,
      ctx.sessionStore,
      ctx.config.COOKIE_SECURE,
      ctx.redis,
    )) ?? undefined;
  });

  // Global error handler returning Section 8.1 error shape
  app.setErrorHandler((err, request, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      });
    }
    if (err instanceof ZodError) {
      return reply.status(400).send({
        code: 'validation_error',
        message: err.issues.map((i) => `${i.path.join('.') || 'field'}: ${i.message}`).join('; '),
        details: err.issues,
      });
    }
    const pgCode = (err as { code?: string }).code;
    if (pgCode === '23505') {
      return reply.status(409).send({
        code: 'conflict',
        message: 'A record with this unique value already exists.',
      });
    }
    if (pgCode === '23503') {
      return reply.status(409).send({
        code: 'conflict',
        message: 'Operation violates a referenced record constraint.',
      });
    }
    request.log.error({ err, userId: request.auth?.userId }, 'Unhandled API error');
    return reply.status(500).send({
      code: 'internal_error',
      message: 'An unexpected server error occurred.',
    });
  });

  await app.register(
    async (v1) => {
      await registerHealthRoutes(v1, ctx);
      await registerAuthRoutes(v1, ctx);
      await registerAdminRoutes(v1, ctx);
      await registerWarehouseRoutes(v1, ctx);
      await registerCustomerRoutes(v1, ctx);
      await registerOperationsRoutes(v1, ctx);
      await registerInboundRoutes(v1, ctx);
      await registerOutboundRoutes(v1, ctx);
      await registerFbaRoutes(v1, ctx);
      await registerBillingRoutes(v1, ctx);
      await registerPortalRoutes(v1, ctx);
      await registerProspectRoutes(v1, ctx);
      await registerWmsEventRoutes(v1, ctx);
      v1.get(
        '/openapi.json',
        {
          preHandler:
            ctx.config.NODE_ENV === 'production'
              ? async (request) => {
                  if (!request.auth) throw Errors.unauthorized();
                  if (request.auth.userType !== 'staff') {
                    throw Errors.forbidden('Staff access required.');
                  }
                }
              : undefined,
        },
        async () => app.swagger(),
      );
    },
    { prefix: '/api/v1' },
  );

  return app;
}
