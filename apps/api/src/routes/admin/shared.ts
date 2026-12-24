import { and, eq } from 'drizzle-orm';
import { profilePermissions, users } from '@whrep/db';
import type { AppContext } from '../../context.js';

/**
 * Counts active staff users whose profile currently grants BOTH `users.manage` and `access.profiles.manage`.
 */
export async function countActiveAccessAdmins(
  ctx: AppContext,
  overrides?: {
    excludeUserId?: number;
    profileOverride?: { profileId: number; nextPermissions: readonly string[] };
  },
): Promise<number> {
  const activeUsers = await ctx.db
    .select({ id: users.id, profileId: users.profileId })
    .from(users)
    .where(and(eq(users.isActive, true), eq(users.userType, 'staff')));

  const allProfilePerms = await ctx.db.select().from(profilePermissions);
  const permsByProfile = new Map<number, Set<string>>();
  for (const row of allProfilePerms) {
    let set = permsByProfile.get(row.profileId);
    if (!set) {
      set = new Set<string>();
      permsByProfile.set(row.profileId, set);
    }
    set.add(row.permissionCode);
  }
  if (overrides?.profileOverride) {
    permsByProfile.set(
      overrides.profileOverride.profileId,
      new Set(overrides.profileOverride.nextPermissions),
    );
  }

  let total = 0;
  for (const u of activeUsers) {
    if (overrides?.excludeUserId && u.id === overrides.excludeUserId) continue;
    const set = permsByProfile.get(u.profileId);
    if (set?.has('users.manage') && set.has('access.profiles.manage')) {
      total += 1;
    }
  }
  return total;
}
