import type { FastifyInstance } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import { createApiKeySchema, validateApiKeyPermissions } from '@whrep/contracts';
import { apiKeys } from '@whrep/db';
import type { AppContext } from '../../context.js';
import { writeAuditLog } from '../../lib/audit.js';
import { Errors } from '../../lib/errors.js';
import { parsePositiveIntId } from '../../lib/params.js';
import { generateSecureToken, sha256Hex } from '../../lib/password.js';
import { requireStaffPermissions } from '../../middleware/auth.js';

export async function registerAdminApiKeyRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // --- Scoped Machine API Keys ---
  app.get('/api-keys', { preHandler: requireStaffPermissions('api_keys.manage') }, async () => {
    const items = await ctx.db
      .select({
        id: apiKeys.id,
        name: apiKeys.name,
        prefix: apiKeys.prefix,
        permissions: apiKeys.permissions,
        expires_at: apiKeys.expiresAt,
        revoked_at: apiKeys.revokedAt,
        last_used_at: apiKeys.lastUsedAt,
        created_at: apiKeys.createdAt,
      })
      .from(apiKeys)
      .orderBy(desc(apiKeys.id));
    return { items };
  });

  app.post('/api-keys', { preHandler: requireStaffPermissions('api_keys.manage') }, async (request, reply) => {
    if (!request.auth!.userId) {
      throw Errors.forbidden('API keys must be created from an interactive staff session.');
    }
    const body = createApiKeySchema.parse(request.body);
    const keyPermCheck = validateApiKeyPermissions(
      Array.from(request.auth!.permissions),
      body.permissions,
    );
    if (!keyPermCheck.valid) throw Errors.badRequest(keyPermCheck.errors.join(' '), keyPermCheck.errors);

    const rawSecret = `whrep_live_${generateSecureToken(28)}`;
    const prefix = rawSecret.slice(0, 18);
    const keyHash = sha256Hex(rawSecret);

    const [created] = await ctx.db
      .insert(apiKeys)
      .values({
        name: body.name,
        prefix,
        keyHash,
        permissions: body.permissions,
        createdBy: request.auth!.userId,
        expiresAt: body.expires_at ? new Date(body.expires_at) : null,
      })
      .returning();

    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'api_key.created',
      targetType: 'api_key',
      targetId: created!.id,
      requestId: request.id,
      ipAddress: request.ip,
      afterState: { name: created!.name, prefix: created!.prefix, permissions: created!.permissions },
    });

    return reply.status(201).send({
      id: created!.id,
      name: created!.name,
      prefix: created!.prefix,
      permissions: created!.permissions,
      api_key: rawSecret, // Shown once only
    });
  });

  app.delete('/api-keys/:id', { preHandler: requireStaffPermissions('api_keys.manage') }, async (request) => {
    const id = parsePositiveIntId((request.params as { id: string }).id, 'API key ID');
    const [existing] = await ctx.db.select().from(apiKeys).where(eq(apiKeys.id, id)).limit(1);
    if (!existing) throw Errors.notFound('API key not found.');
    await ctx.db.update(apiKeys).set({ revokedAt: new Date() }).where(eq(apiKeys.id, id));
    await writeAuditLog(ctx.db, {
      actorUserId: request.auth!.userId,
      actorEmail: request.auth!.email,
      action: 'api_key.revoked',
      targetType: 'api_key',
      targetId: id,
      requestId: request.id,
      ipAddress: request.ip,
    });
    return { ok: true };
  });

}
