import type { FastifyInstance } from 'fastify';
import { count, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { createProspectSchema, paginationQuerySchema } from '@whrep/contracts';
import { prospectSubmissions, users } from '@whrep/db';
import type { AppContext } from '../context.js';
import { Errors } from '../lib/errors.js';
import { parsePositiveIntId } from '../lib/params.js';
import { requireStaffPermissions } from '../middleware/auth.js';

export async function registerProspectRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/prospects', { preHandler: requireStaffPermissions('prospects.view') }, async (request) => {
    const query = paginationQuerySchema.parse(request.query);
    const offset = (query.page - 1) * query.page_size;

    const whereClause = query.q
      ? or(
          ilike(prospectSubmissions.businessType, `%${query.q}%`),
          ilike(users.firstName, `%${query.q}%`),
          ilike(users.lastName, `%${query.q}%`),
          sql`${prospectSubmissions.payload}::text ILIKE ${`%${query.q}%`}`,
        )
      : undefined;

    const [{ total } = { total: 0 }] = await ctx.db
      .select({ total: count() })
      .from(prospectSubmissions)
      .leftJoin(users, eq(prospectSubmissions.submittedBy, users.id))
      .where(whereClause);
    const items = await ctx.db
      .select({
        id: prospectSubmissions.id,
        business_type: prospectSubmissions.businessType,
        submitted_by: prospectSubmissions.submittedBy,
        submitted_by_name: sql<string>`COALESCE(${users.firstName} || ' ' || ${users.lastName}, 'Unknown')`,
        payload: prospectSubmissions.payload,
        created_at: prospectSubmissions.createdAt,
      })
      .from(prospectSubmissions)
      .leftJoin(users, eq(prospectSubmissions.submittedBy, users.id))
      .where(whereClause)
      .orderBy(desc(prospectSubmissions.createdAt))
      .limit(query.page_size)
      .offset(offset);

    return {
      items,
      pagination: {
        page: query.page,
        page_size: query.page_size,
        total_items: total,
        total_pages: Math.ceil(total / query.page_size),
      },
      summary: {},
    };
  });

  app.get('/prospects/:id', { preHandler: requireStaffPermissions('prospects.view') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'prospect ID');
    const [row] = await ctx.db
      .select({
        id: prospectSubmissions.id,
        business_type: prospectSubmissions.businessType,
        submitted_by: prospectSubmissions.submittedBy,
        submitted_by_name: sql<string>`COALESCE(${users.firstName} || ' ' || ${users.lastName}, 'Unknown')`,
        payload: prospectSubmissions.payload,
        created_at: prospectSubmissions.createdAt,
      })
      .from(prospectSubmissions)
      .leftJoin(users, eq(prospectSubmissions.submittedBy, users.id))
      .where(eq(prospectSubmissions.id, id))
      .limit(1);
    if (!row) throw Errors.notFound('Prospect submission not found.');
    return row;
  });

  app.post('/prospects', { preHandler: requireStaffPermissions('prospects.submit') }, async (request, reply) => {
    const body = createProspectSchema.parse(request.body);
    const [created] = await ctx.db
      .insert(prospectSubmissions)
      .values({
        businessType: body.business_type,
        submittedBy: request.auth!.userId,
        payload: body as unknown as Record<string, unknown>,
      })
      .returning();

    const recipients = ctx.config.PROSPECT_NOTIFY_EMAILS.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    let emailSent = true;
    if (recipients.length > 0) {
      try {
        await ctx.emailSender.send({
          to: recipients,
          subject: `New Prospect Evaluation (#${created!.id} - ${body.business_type})`,
          text: `Submitted by: ${request.auth!.firstName} ${request.auth!.lastName} (${request.auth!.email})\n\n${JSON.stringify(body, null, 2)}`,
        });
      } catch (err) {
        emailSent = false;
        request.log.error({ err, prospectId: created!.id }, 'Failed to send prospect notification email');
      }
    }

    return reply.status(201).send({ ...created, email_sent: emailSent });
  });
}
