import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { registerBillingIntegrationRoutes } from './billing/integrations.js';
import { registerInvoiceRoutes } from './billing/invoices.js';
import { registerProjectRoutes } from './billing/projects.js';
import { registerTruckingRoutes } from './billing/trucking.js';

export async function registerBillingRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  await registerProjectRoutes(app, ctx);
  await registerTruckingRoutes(app, ctx);
  await registerInvoiceRoutes(app, ctx);
  await registerBillingIntegrationRoutes(app, ctx);
}
