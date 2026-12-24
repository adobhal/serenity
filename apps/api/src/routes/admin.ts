import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { registerAdminApiKeyRoutes } from './admin/api-keys.js';
import { registerAdminAuditAndJobRoutes } from './admin/audit-jobs.js';
import { registerAdminProfileRoutes } from './admin/profiles.js';
import { registerAdminUserRoutes } from './admin/users.js';

export async function registerAdminRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  await registerAdminUserRoutes(app, ctx);
  await registerAdminApiKeyRoutes(app, ctx);
  await registerAdminProfileRoutes(app, ctx);
  await registerAdminAuditAndJobRoutes(app, ctx);
}
