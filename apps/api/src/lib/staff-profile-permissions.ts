import { eq } from 'drizzle-orm';
import type { Database } from '@whrep/db';
import { profilePermissions, users } from '@whrep/db';

/** Live staff profile permission codes for API-key creator validation. */
export async function loadStaffProfilePermissionCodes(
  db: Database,
  userId: number | null,
): Promise<Set<string> | null> {
  if (!userId) return null;

  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user || user.userType !== 'staff' || !user.isActive) return null;

  const permRows = await db
    .select({ code: profilePermissions.permissionCode })
    .from(profilePermissions)
    .where(eq(profilePermissions.profileId, user.profileId));

  return new Set(permRows.map((p) => p.code));
}