import type { FastifyInstance } from 'fastify';
import {
  createBillDraftInvoiceSchema,
  createBillItemSchema,
  extensivExportFilterSchema,
} from '@whrep/contracts';
import type { AppContext } from '../../context.js';
import { Errors } from '../../lib/errors.js';
import { scopeExtensivExportFiltersForAuth } from '../../lib/export-scope.js';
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
      const parsed = extensivExportFilterSchema.parse(request.body ?? {});
      const scoped = await scopeExtensivExportFiltersForAuth(
        ctx.db,
        request.auth!,
        parsed as Record<string, unknown>,
      );
      const filters = extensivExportFilterSchema.parse(scoped);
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
      const toArr = (v: string | string[] | undefined) => {
        if (v === undefined) return undefined;
        const arr = (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean);
        return arr.length > 0 ? arr : undefined;
      };
      const toStr = (v: string | string[] | undefined) =>
        typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
      const parsed = extensivExportFilterSchema.parse({
        warehouses: toArr(raw.warehouses),
        transaction_type: toStr(raw.transaction_type),
        statuses: toArr(raw.statuses),
        category: toStr(raw.category),
        charge_ids: toArr(raw.charge_ids),
        created_from: toStr(raw.created_from),
        created_to: toStr(raw.created_to),
        confirmed_from: toStr(raw.confirmed_from),
        confirmed_to: toStr(raw.confirmed_to),
        invoice_number: toStr(raw.invoice_number),
        event_id: toStr(raw.event_id),
        transaction_id: toStr(raw.transaction_id),
        customer_name: toStr(raw.customer_name),
        customer_id: toStr(raw.customer_id),
      });
      const scoped = await scopeExtensivExportFiltersForAuth(
        ctx.db,
        request.auth!,
        parsed as Record<string, unknown>,
      );
      const filters = extensivExportFilterSchema.parse(scoped);
      const csv = await ctx.extensivClient.exportChargesCsv(filters);
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="extensiv-charges.csv"')
        .header('X-Content-Type-Options', 'nosniff')
        .send(csv);
    },
  );
}
