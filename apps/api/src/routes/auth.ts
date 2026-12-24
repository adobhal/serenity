import type { FastifyInstance, FastifyReply } from 'fastify';
import { and, eq, gt, isNull } from 'drizzle-orm';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  getLandingPath,
  googleLoginSchema,
  loginRequestSchema,
  resetPasswordSchema,
  tokenPasswordConsumeSchema,
} from '@whrep/contracts';
import { customers, passwordTokens, users } from '@whrep/db';
import type { AppContext } from '../context.js';
import { writeAuditLog } from '../lib/audit.js';
import { Errors } from '../lib/errors.js';
import {
  generateSecureToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../lib/password.js';
import { getSessionCookieName } from '../lib/sessions.js';
import { requireSignedIn } from '../middleware/auth.js';

export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour
export const INVITE_TOKEN_TTL_MS = 72 * 60 * 60 * 1000; // 72 hours

export async function issuePasswordToken(
  ctx: AppContext,
  user: { id: number; email: string; firstName: string; userType: string },
  purpose: 'invite' | 'reset',
): Promise<{ rawToken: string; expiresAt: Date }> {
  const rawToken = generateSecureToken(32);
  const tokenHash = sha256Hex(rawToken);
  const ttlMs = purpose === 'invite' ? INVITE_TOKEN_TTL_MS : RESET_TOKEN_TTL_MS;
  const expiresAt = new Date(Date.now() + ttlMs);

  await ctx.db.insert(passwordTokens).values({
    userId: user.id,
    tokenHash,
    purpose,
    expiresAt,
  });

  const baseUrl =
    user.userType === 'customer' ? ctx.config.PORTAL_APP_URL : ctx.config.STAFF_APP_URL;
  const tokenQuery = encodeURIComponent(rawToken);
  const path =
    purpose === 'invite'
      ? `/accept-invite?t=${tokenQuery}`
      : `/reset-password/complete?t=${tokenQuery}`;
  const link = `${baseUrl}${path}`;

  await ctx.emailSender.send({
    to: user.email,
    subject:
      purpose === 'invite'
        ? 'You are invited to Warehouse Republic Operations Platform'
        : 'Reset your Warehouse Republic password',
    text:
      purpose === 'invite'
        ? `Hello ${user.firstName},\n\nAccept your invitation and set your password (expires in 72 hours):\n${link}\n`
        : `Hello ${user.firstName},\n\nReset your password using this single-use link (expires in 1 hour):\n${link}\n`,
  });

  return { rawToken, expiresAt };
}

function setSessionCookie(reply: FastifyReply, sessionId: string, secure: boolean): void {
  const name = getSessionCookieName(secure);
  reply.setCookie(name, sessionId, {
    path: '/',
    httpOnly: true,
    secure,
    sameSite: 'lax',
    maxAge: 12 * 60 * 60,
  });
}

function clearSessionCookie(reply: FastifyReply, secure: boolean): void {
  const name = getSessionCookieName(secure);
  reply.clearCookie(name, {
    path: '/',
    httpOnly: true,
    secure,
    sameSite: 'lax',
  });
}

export async function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/auth/csrf', async (request) => {
    return { csrf_token: request.auth?.csrfToken ?? null };
  });

  app.post('/auth/login', async (request, reply) => {
    const body = loginRequestSchema.parse(request.body);
    const email = body.email.toLowerCase();

    const rl = await ctx.rateLimiter.consume(`login:${request.ip}:${email}`, 10, 15 * 60);
    if (!rl.allowed) throw Errors.tooManyRequests();

    const [user] = await ctx.db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user || !user.isActive) {
      await writeAuditLog(ctx.db, {
        actorUserId: user?.id ?? null,
        actorEmail: email,
        action: 'auth.login.failed',
        targetType: 'user',
        targetId: user?.id ?? null,
        requestId: request.id,
        ipAddress: request.ip,
      });
      throw Errors.unauthorized('Invalid email or password.');
    }

    const check = await verifyPassword(user.passwordHash, body.password);
    if (!check.valid) {
      await writeAuditLog(ctx.db, {
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'auth.login.failed',
        targetType: 'user',
        targetId: user.id,
        requestId: request.id,
        ipAddress: request.ip,
      });
      throw Errors.unauthorized('Invalid email or password.');
    }

    const rawHeaderSurface = request.headers['x-app-surface'];
    const headerSurface =
      rawHeaderSurface === 'staff' || rawHeaderSurface === 'portal' ? rawHeaderSurface : undefined;
    if (headerSurface && body.app_surface && body.app_surface !== headerSurface) {
      throw Errors.forbidden('Requested app surface does not match this host.');
    }
    const requestedSurface = headerSurface ?? body.app_surface;
    if (requestedSurface === 'staff' && user.userType !== 'staff') {
      throw Errors.forbidden('Customer accounts must sign in through the customer portal.');
    }
    if (requestedSurface === 'portal' && user.userType !== 'customer') {
      throw Errors.forbidden('Staff accounts must sign in through the staff application.');
    }

    if (user.userType === 'customer') {
      if (!user.customerId) {
        throw Errors.forbidden('Your portal account is not linked to an active customer tenant.');
      }
      const [cust] = await ctx.db
        .select()
        .from(customers)
        .where(eq(customers.id, user.customerId))
        .limit(1);
      if (!cust || cust.status !== 'active') {
        throw Errors.forbidden('Your customer account is inactive. Please contact support.');
      }
    }

    // Rehash legacy Django pbkdf2_sha256 passwords to Argon2id on first login
    const updates: Partial<typeof users.$inferInsert> = {
      lastLoginAt: new Date(),
      updatedAt: new Date(),
    };
    if (check.needsRehash) {
      updates.passwordHash = await hashPassword(body.password);
    }
    await ctx.db.update(users).set(updates).where(eq(users.id, user.id));

    const session = await ctx.sessionStore.create(user.id, user.userType as 'staff' | 'customer');
    setSessionCookie(reply, session.sessionId, ctx.config.COOKIE_SECURE);

    await writeAuditLog(ctx.db, {
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'auth.login.succeeded',
      targetType: 'user',
      targetId: user.id,
      requestId: request.id,
      ipAddress: request.ip,
    });

    return {
      ok: true,
      csrf_token: session.csrfToken,
      user_type: user.userType,
    };
  });

  app.post('/auth/google', async (request, reply) => {
    const headerSurface = request.headers['x-app-surface'];
    if (headerSurface === 'portal') {
      throw Errors.forbidden('Google sign-in is only available on the staff application.');
    }
    const body = googleLoginSchema.parse(request.body);
    const rl = await ctx.rateLimiter.consume(`google-login:${request.ip}`, 15, 15 * 60);
    if (!rl.allowed) throw Errors.tooManyRequests();

    const identity = await ctx.googleVerifier.verify(body.id_token);
    const [user] = await ctx.db
      .select()
      .from(users)
      .where(eq(users.email, identity.email.toLowerCase()))
      .limit(1);
    if (!user || !user.isActive || user.userType !== 'staff') {
      throw Errors.forbidden('No active staff user matches this Google account.');
    }

    await ctx.db
      .update(users)
      .set({ lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, user.id));

    const session = await ctx.sessionStore.create(user.id, 'staff');
    setSessionCookie(reply, session.sessionId, ctx.config.COOKIE_SECURE);

    await writeAuditLog(ctx.db, {
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'auth.google.succeeded',
      targetType: 'user',
      targetId: user.id,
      requestId: request.id,
      ipAddress: request.ip,
    });

    return { ok: true, csrf_token: session.csrfToken, user_type: 'staff' };
  });

  app.post('/auth/logout', { preHandler: requireSignedIn() }, async (request, reply) => {
    if (request.auth?.sessionId) {
      await ctx.sessionStore.destroy(request.auth.sessionId);
    }
    clearSessionCookie(reply, ctx.config.COOKIE_SECURE);
    await writeAuditLog(ctx.db, {
      actorUserId: request.auth?.userId ?? null,
      actorEmail: request.auth?.email ?? null,
      action: 'auth.logout',
      targetType: 'user',
      targetId: request.auth?.userId ?? null,
      requestId: request.id,
      ipAddress: request.ip,
    });
    return { ok: true };
  });

  app.get('/auth/me', { preHandler: requireSignedIn() }, async (request) => {
    const auth = request.auth!;
    const permissions = Array.from(auth.permissions).sort();
    return {
      user: {
        id: auth.userId,
        first_name: auth.firstName,
        last_name: auth.lastName,
        full_name: `${auth.firstName} ${auth.lastName}`.trim(),
        email: auth.email,
        user_type: auth.userType,
      },
      profile: {
        id: auth.profileId,
        name: auth.profileName,
      },
      permissions,
      warehouse_scope: auth.warehouseScope,
      assigned_warehouses: auth.assignedWarehouses,
      tenant: auth.customerId ? { id: auth.customerId, name: auth.customerName } : null,
      landing_path: getLandingPath(auth.userType, permissions),
      csrf_token: auth.csrfToken ?? null,
    };
  });

  app.post('/auth/password/forgot', async (request) => {
    const body = forgotPasswordSchema.parse(request.body);
    const rl = await ctx.rateLimiter.consume(`forgot:${request.ip}`, 5, 15 * 60);
    if (!rl.allowed) throw Errors.tooManyRequests();

    const [user] = await ctx.db
      .select()
      .from(users)
      .where(eq(users.email, body.email.toLowerCase()))
      .limit(1);

    if (user && user.isActive) {
      await issuePasswordToken(ctx, user, 'reset');
      await writeAuditLog(ctx.db, {
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'auth.password.forgot_sent',
        targetType: 'user',
        targetId: user.id,
        requestId: request.id,
        ipAddress: request.ip,
      });
    }
    // Never reveal whether the email exists
    return { ok: true, message: 'If an active account exists for that email, a reset link was sent.' };
  });

  async function consumeTokenAndSetPassword(
    request: { body: unknown; ip: string; id: string },
    expectedPurpose: 'invite' | 'reset',
  ) {
    const rl = await ctx.rateLimiter.consume(`token-set:${request.ip}`, 10, 15 * 60);
    if (!rl.allowed) throw Errors.tooManyRequests();

    const tokenOnly = tokenPasswordConsumeSchema.safeParse(request.body);
    let token: string;
    let password: string;
    let userId: number;

    if (tokenOnly.success) {
      token = tokenOnly.data.token;
      password = tokenOnly.data.password;
      const tokenHash = sha256Hex(token);
      const [tok] = await ctx.db
        .select()
        .from(passwordTokens)
        .where(
          and(
            eq(passwordTokens.tokenHash, tokenHash),
            eq(passwordTokens.purpose, expectedPurpose),
            isNull(passwordTokens.usedAt),
            gt(passwordTokens.expiresAt, new Date()),
          ),
        )
        .limit(1);
      if (!tok) {
        throw Errors.badRequest('This link is invalid or has expired.');
      }
      userId = tok.userId;
    } else {
      const body = resetPasswordSchema.parse(request.body);
      token = body.token;
      password = body.password;
      userId = body.uid;
      const tokenHash = sha256Hex(token);
      const [tok] = await ctx.db
        .select()
        .from(passwordTokens)
        .where(
          and(
            eq(passwordTokens.userId, userId),
            eq(passwordTokens.tokenHash, tokenHash),
            eq(passwordTokens.purpose, expectedPurpose),
            isNull(passwordTokens.usedAt),
            gt(passwordTokens.expiresAt, new Date()),
          ),
        )
        .limit(1);
      if (!tok) {
        throw Errors.badRequest('This link is invalid or has expired.');
      }
    }

    const [user] = await ctx.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user || !user.isActive) {
      throw Errors.badRequest('Account is inactive or unavailable.');
    }

    const newHash = await hashPassword(password);
    const tokenHash = sha256Hex(token);
    await ctx.db.transaction(async (tx) => {
      await tx
        .update(passwordTokens)
        .set({ usedAt: new Date() })
        .where(eq(passwordTokens.tokenHash, tokenHash));
      await tx
        .update(users)
        .set({ passwordHash: newHash, updatedAt: new Date() })
        .where(eq(users.id, user.id));
    });

    await ctx.sessionStore.revokeAllForUser(user.id);
    await writeAuditLog(ctx.db, {
      actorUserId: user.id,
      actorEmail: user.email,
      action: expectedPurpose === 'invite' ? 'auth.invite.accepted' : 'auth.password.reset',
      targetType: 'user',
      targetId: user.id,
      requestId: request.id,
      ipAddress: request.ip,
    });
    return { ok: true };
  }

  app.post('/auth/password/reset', async (request) => consumeTokenAndSetPassword(request, 'reset'));
  app.post('/auth/invite/accept', async (request) => consumeTokenAndSetPassword(request, 'invite'));

  app.post('/auth/password/change', { preHandler: requireSignedIn() }, async (request) => {
    const auth = request.auth!;
    if (!auth.permissions.has('account.self') || !auth.userId) {
      throw Errors.forbidden();
    }
    const body = changePasswordSchema.parse(request.body);
    const [user] = await ctx.db.select().from(users).where(eq(users.id, auth.userId)).limit(1);
    if (!user) throw Errors.unauthorized();

    const check = await verifyPassword(user.passwordHash, body.current_password);
    if (!check.valid) {
      throw Errors.badRequest('Current password is incorrect.');
    }
    const newHash = await hashPassword(body.new_password);
    await ctx.db
      .update(users)
      .set({ passwordHash: newHash, updatedAt: new Date() })
      .where(eq(users.id, user.id));

    await writeAuditLog(ctx.db, {
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'auth.password.changed',
      targetType: 'user',
      targetId: user.id,
      requestId: request.id,
      ipAddress: request.ip,
    });
    return { ok: true };
  });
}
