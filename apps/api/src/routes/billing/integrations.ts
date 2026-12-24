import type { FastifyInstance } from 'fastify';
import {
  createBillDraftInvoiceSchema,
  createBillItemSchema,
  extensivExportFilterSchema,
} from '@whrep/contracts';
import type { AppContext } from '../../context.js';
import { Errors } from '../../lib/errors.js';
import { requireStaffPermissions } from '../../middleware/auth.js';

export async function registerBillingIntegrationRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // ===========================
  // BILL.COM PROXY ENDPOINTS
  // ===========================
  app.get('/bill/customers', { preHandler: requireStaffPermissions('bill.catalog.read') }, async (request) => {
    const force = (request.query as { force_refresh?: string }).force_refresh === 'true';
    const items = await ctx.billClient.listCustomers(force);
    return { items };
  });

  app.get('/bill/items', { preHandler: requireStaffPermissions('bill.catalog.read') }, async (request) => {
    const force = (request.query as { force_refresh?: string }).force_refresh === 'true';
    const items = await ctx.billClient.listItems(force);
    return { items };
  });

  app.post('/bill/items', { preHandler: requireStaffPermissions('bill.catalog.manage') }, async (request, reply) => {
    const body = createBillItemSchema.parse(request.body);
    const created = await ctx.billClient.createItem(body);
    return reply.status(201).send(created);
  });

  app.get('/bill/invoices', { preHandler: requireStaffPermissions('bill.catalog.read') }, async (request) => {
    const customerId = (request.query as { customer_id?: string }).customer_id;
    if (!customerId) throw Errors.badRequest('customer_id query parameter is required.');
    const items = await ctx.billClient.listDraftInvoices(customerId);
    return { items };
  });

  app.post('/bill/invoices', { preHandler: requireStaffPermissions('invoices.push') }, async (request, reply) => {
    const body = createBillDraftInvoiceSchema.parse(request.body);
    const created = await ctx.billClient.createDraftInvoice({
      customerId: body.customer_id,
      invoiceNumber: body.invoice_number,
      invoiceDate: body.invoice_date,
      dueDate: body.due_date,
    });
    return reply.status(201).send(created);
  });

  app.get('/bill/invoices/:id', { preHandler: requireStaffPermissions('bill.catalog.read') }, async (request) => {
    const id = (request.params as { id: string }).id;
    return ctx.billClient.getInvoice(id);
  });

  // ===========================
  // EXTENSIV CHARGES EXPORT (POST + legacy GET, supports session & scoped API key)
  // ===========================
  app.post(
    '/extensiv/charges-csv',
    { preHandler: requireStaffPermissions('extensiv.export') },
    async (request, reply) => {
      const rl = await ctx.rateLimiter.consume(
        `export:extensiv:${request.auth!.userId ?? request.auth!.apiKeyId ?? request.ip}`,
        10,
        60,
      );
      if (!rl.allowed) throw Errors.tooManyRequests();
      const filters = extensivExportFilterSchema.parse(request.body ?? {});
      const csv = await ctx.extensivClient.exportChargesCsv(filters);
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="extensiv-charges.csv"')
        .header('X-Content-Type-Options', 'nosniff')
        .send(csv);
    },
  );

  app.get(
    '/extensiv/charges-csv',
    { preHandler: requireStaffPermissions('extensiv.export') },
    async (request, reply) => {
      const rl = await ctx.rateLimiter.consume(
        `export:extensiv:${request.auth!.userId ?? request.auth!.apiKeyId ?? request.ip}`,
        10,
        60,
      );
      if (!rl.allowed) throw Errors.tooManyRequests();
      const raw = request.query as Record<string, string | string[] | undefined>;
      const toArr = (v: string | string[] | undefined) =>
        v === undefined ? undefined : Array.isArray(v) ? v : v.split(',').filter(Boolean);
      const filters = extensivExportFilterSchema.parse({
        warehouses: toArr(raw.warehouses),
        transaction_type: typeof raw.transaction_type === 'string' ? raw.transaction_type : undefined,
        statuses: toArr(raw.statuses),
        category: typeof raw.category === 'string' ? raw.category : undefined,
        charge_ids: toArr(raw.charge_ids),
        created_from: typeof raw.created_from === 'string' ? raw.created_from : undefined,
        created_to: typeof raw.created_to === 'string' ? raw.created_to : undefined,
        confirmed_from: typeof raw.confirmed_from === 'string' ? raw.confirmed_from : undefined,
        confirmed_to: typeof raw.confirmed_to === 'string' ? raw.confirmed_to : undefined,
        invoice_number: typeof raw.invoice_number === 'string' ? raw.invoice_number : undefined,
        event_id: typeof raw.event_id === 'string' ? raw.event_id : undefined,
        transaction_id: typeof raw.transaction_id === 'string' ? raw.transaction_id : undefined,
        customer_name: typeof raw.customer_name === 'string' ? raw.customer_name : undefined,
        customer_id: typeof raw.customer_id === 'string' ? raw.customer_id : undefined,
      });
      const csv = await ctx.extensivClient.exportChargesCsv(filters);
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="extensiv-charges.csv"')
        .header('X-Content-Type-Options', 'nosniff')
        .send(csv);
    },
  );
}
