import type { FastifyInstance } from 'fastify';
import { and, count, desc, eq, ilike, inArray, sql } from 'drizzle-orm';
import { paginationQuerySchema } from '@whrep/contracts';
import { auditLogs, jobRuns } from '@whrep/db';
import type { AppContext } from '../../context.js';
import { writeAuditLog } from '../../lib/audit.js';
import { Errors } from '../../lib/errors.js';
import { enqueueAsyncExportJob, shouldUseAsyncExport, type AsyncExportJobName } from '../../lib/export-jobs.js';
import {
  assertExportJobAccess,
  assertSafeExportStorageKey,
  exportPermissionForJobName,
  safeExportFilename,
  sanitizeJobRunForAuth,
  scopeExportFiltersForAuth,
  scopeExtensivExportFiltersForAuth,
} from '../../lib/export-scope.js';
import { parseOptionalDateQuery, parsePositiveIntId } from '../../lib/params.js';
import { getScheduledQueue } from '../../lib/scheduled-queue.js';
import {
  requireAnyStaffPermission,
  requireStaffPermissions,
  verifyCsrfIfSession,
} from '../../middleware/auth.js';

const EXPORT_JOB_PERMISSION_ENTRIES: Array<{ jobName: AsyncExportJobName; permission: string }> = [
  { jobName: 'async_export_inbounds', permission: 'inbounds.export' },
  { jobName: 'async_export_outbounds', permission: 'outbounds.export' },
  { jobName: 'async_export_extensiv', permission: 'extensiv.export' },
];

export async function registerAdminAuditAndJobRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // --- Audit Logs & Backup Job Status ---
  app.get('/audit-logs', { preHandler: requireStaffPermissions('audit.view') }, async (request) => {
    const raw = request.query as Record<string, string | undefined>;
    const query = paginationQuerySchema.parse(raw);
    const offset = (query.page - 1) * query.page_size;

    const dateFrom = parseOptionalDateQuery(raw.date_from, 'date_from');
    const dateTo = parseOptionalDateQuery(raw.date_to, 'date_to');
    const tz = ctx.config.APP_TIMEZONE;
    const conditions = [];
    if (raw.action) conditions.push(ilike(auditLogs.action, `%${raw.action}%`));
    if (raw.actor) conditions.push(ilike(auditLogs.actorEmail, `%${raw.actor}%`));
    if (raw.target_type) conditions.push(eq(auditLogs.targetType, raw.target_type));
    if (raw.target_id) conditions.push(eq(auditLogs.targetId, raw.target_id));
    if (dateFrom) {
      conditions.push(sql`(${auditLogs.createdAt} AT TIME ZONE ${tz})::date >= ${dateFrom}::date`);
    }
    if (dateTo) {
      conditions.push(sql`(${auditLogs.createdAt} AT TIME ZONE ${tz})::date <= ${dateTo}::date`);
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const [{ total } = { total: 0 }] = await ctx.db
      .select({ total: count() })
      .from(auditLogs)
      .where(whereClause);

    const items = await ctx.db
      .select()
      .from(auditLogs)
      .where(whereClause)
      .orderBy(desc(auditLogs.createdAt))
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

  app.get('/jobs/backup/latest', { preHandler: requireStaffPermissions('audit.view') }, async () => {
    const [latest] = await ctx.db
      .select()
      .from(jobRuns)
      .where(eq(jobRuns.jobName, 'nightly_dropbox_backup'))
      .orderBy(desc(jobRuns.startedAt))
      .limit(1);
    return { latest: latest ?? null };
  });

  app.get(
    '/jobs/runs',
    {
      preHandler: requireAnyStaffPermission(
        'audit.view',
        'inbounds.export',
        'outbounds.export',
        'extensiv.export',
      ),
    },
    async (request) => {
      if (!request.auth) throw Errors.unauthorized();
      const raw = request.query as Record<string, string | undefined>;
      const query = paginationQuerySchema.parse(raw);
      const offset = (query.page - 1) * query.page_size;
      const conditions = [];
      if (raw.job_name?.trim()) conditions.push(eq(jobRuns.jobName, raw.job_name.trim()));

      if (!request.auth.permissions.has('audit.view')) {
        const permittedExportJobs = EXPORT_JOB_PERMISSION_ENTRIES
          .filter((entry) => request.auth!.permissions.has(entry.permission))
          .map((entry) => entry.jobName);
        if (permittedExportJobs.length === 0) {
          return {
            items: [],
            pagination: { page: query.page, page_size: query.page_size, total_items: 0, total_pages: 0 },
          };
        }
        conditions.push(inArray(jobRuns.jobName, permittedExportJobs));
        if (request.auth.authType === 'session') {
          conditions.push(
            sql`(${jobRuns.details}->>'requested_by')::int = ${request.auth.userId} AND (${jobRuns.details}->>'requested_by_api_key') IS NULL`,
          );
        } else {
          conditions.push(
            sql`(${jobRuns.details}->>'requested_by_api_key')::int = ${request.auth.apiKeyId}`,
          );
        }
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
      const [{ total } = { total: 0 }] = await ctx.db
        .select({ total: count() })
        .from(jobRuns)
        .where(whereClause);

      const items = await ctx.db
        .select()
        .from(jobRuns)
        .where(whereClause)
        .orderBy(desc(jobRuns.startedAt))
        .limit(query.page_size)
        .offset(offset);

      return {
        items: items.map((run) => sanitizeJobRunForAuth(request.auth!, run)),
        pagination: {
          page: query.page,
          page_size: query.page_size,
          total_items: total,
          total_pages: Math.ceil(total / query.page_size),
        },
      };
    },
  );

  app.get(
    '/jobs/runs/:id',
    {
      preHandler: requireAnyStaffPermission(
        'audit.view',
        'inbounds.export',
        'outbounds.export',
        'extensiv.export',
      ),
    },
    async (request) => {
      if (!request.auth) throw Errors.unauthorized();
      const id = parsePositiveIntId((request.params as { id: string }).id, 'job run ID');
      const [run] = await ctx.db.select().from(jobRuns).where(eq(jobRuns.id, id)).limit(1);
      if (!run) throw Errors.notFound('Job run not found.');
      if (!request.auth.permissions.has('audit.view')) {
        if (!exportPermissionForJobName(run.jobName)) {
          throw Errors.forbidden();
        }
        assertExportJobAccess(request.auth, run.jobName, run.details);
      }
      return { run: sanitizeJobRunForAuth(request.auth, run) };
    },
  );

  app.get('/jobs/runs/:id/download', async (request, reply) => {
    if (!request.auth) throw Errors.unauthorized();
    if (request.auth.userType !== 'staff') throw Errors.forbidden('Staff access required.');
    const id = parsePositiveIntId((request.params as { id: string }).id, 'job run ID');
    const [run] = await ctx.db.select().from(jobRuns).where(eq(jobRuns.id, id)).limit(1);
    if (!run) throw Errors.notFound('Job run not found.');
    if (run.status !== 'succeeded') throw Errors.badRequest('Export is not ready for download.');
    const storageKey = (run.details as { storage_key?: string }).storage_key;
    if (!storageKey) throw Errors.notFound('Export file not found for this job.');
    const exportPerm = exportPermissionForJobName(run.jobName);
    if (!exportPerm) {
      throw Errors.forbidden('This job run is not available for download.');
    }
    assertExportJobAccess(request.auth, run.jobName, run.details);

    assertSafeExportStorageKey(storageKey);
    const obj = await ctx.podStorage.getObject(storageKey);
    if (!obj) throw Errors.notFound('Export file missing in object storage.');
    const filename = safeExportFilename(
      String((run.details as { filename?: string }).filename ?? `export-${id}.csv`),
    );
    return reply
      .header('Content-Type', obj.contentType || 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .header('X-Content-Type-Options', 'nosniff')
      .send(obj.body);
  });

  app.post(
    '/jobs/backup/trigger',
    { preHandler: requireStaffPermissions('jobs.backup.trigger') },
    async (request, reply) => {
    if (!ctx.redis) throw Errors.badGateway('Job queue is unavailable.');
    const queue = getScheduledQueue(ctx.redis);
    await queue.add('nightly_dropbox_backup', { manual: true, requestedBy: request.auth!.userId });
    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'job.backup.triggered',
      targetType: 'job_run',
      targetId: null,
      requestId: request.id,
      ipAddress: request.ip,
    });
    return reply.status(202).send({ ok: true, message: 'Nightly backup job queued.' });
    },
  );

  app.get('/integrations/health', { preHandler: requireStaffPermissions('audit.view') }, async () => {
    let bill: { ok: boolean; message: string; customer_count?: number } = {
      ok: false,
      message: 'Bill.com credentials not configured.',
    };
    try {
      const customers = await ctx.billClient.listCustomers(false);
      bill = { ok: true, message: 'Bill.com catalog reachable.', customer_count: customers.length };
    } catch {
      bill = {
        ok: false,
        message: 'Bill.com health check failed. See server logs for details.',
      };
    }

    const extensivProbe = await ctx.extensivClient.pingHealth();
    const extensiv = {
      ok: extensivProbe.ok,
      message: extensivProbe.ok
        ? extensivProbe.message
        : 'Extensiv health check failed. See server logs for details.',
    };
    return {
      bill_com: bill,
      extensiv,
      checked_at: new Date().toISOString(),
    };
  });

  app.post('/exports/:kind', async (request, reply) => {
    if (!request.auth) throw Errors.unauthorized();
    verifyCsrfIfSession(request);
    if (request.auth.userType !== 'staff') {
      throw Errors.forbidden('Staff access required.');
    }
    const kind = (request.params as { kind: string }).kind;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const rawFilters = (body.filters ?? body) as Record<string, unknown>;
    const forceAsync = body.async === true || body.async === '1';

    const jobMap: Record<string, { jobName: AsyncExportJobName; permission: string; filename: string }> = {
      inbounds: { jobName: 'async_export_inbounds', permission: 'inbounds.export', filename: 'inbounds-report.csv' },
      outbounds: { jobName: 'async_export_outbounds', permission: 'outbounds.export', filename: 'outbounds-report.csv' },
      extensiv: { jobName: 'async_export_extensiv', permission: 'extensiv.export', filename: 'extensiv-charges.csv' },
    };
    const spec = jobMap[kind];
    if (!spec) throw Errors.notFound('Unknown export type.');
    if (!request.auth.permissions.has(spec.permission)) throw Errors.forbidden();

    const rl = await ctx.rateLimiter.consume(
      `export-async:${request.auth.userId ?? request.auth.apiKeyId ?? request.ip}`,
      5,
      60,
    );
    if (!rl.allowed) throw Errors.tooManyRequests();

    const dateFrom = typeof rawFilters.date_from === 'string' ? rawFilters.date_from : undefined;
    const dateTo = typeof rawFilters.date_to === 'string' ? rawFilters.date_to : undefined;
    const useAsync =
      kind === 'extensiv' || shouldUseAsyncExport(dateFrom, dateTo, forceAsync);
    if (!useAsync) {
      throw Errors.badRequest(
        'Date range is within synchronous export limits. Use the direct CSV download or pass async=true.',
      );
    }
    if (!ctx.redis) throw Errors.badGateway('Export job queue is unavailable.');

    const filters =
      kind === 'extensiv'
        ? await scopeExtensivExportFiltersForAuth(ctx.db, request.auth, rawFilters)
        : scopeExportFiltersForAuth(request.auth, rawFilters);

    const result = await enqueueAsyncExportJob(ctx.db, ctx.redis, {
      jobName: spec.jobName,
      requestedByUserId: request.auth.authType === 'session' ? request.auth.userId : null,
      requestedByApiKeyId: request.auth.authType === 'api_key' ? request.auth.apiKeyId : null,
      filters,
      filename: spec.filename,
    });

    return reply.status(202).send(result);
  });
}
