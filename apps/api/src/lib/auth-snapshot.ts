import { eq } from 'drizzle-orm';
import type { WarehouseScope } from '@whrep/contracts';
import type { Database } from '@whrep/db';
import { customers, profilePermissions, profiles, users } from '@whrep/db';
import type { AssignedWarehouse } from '../middleware/auth.js';
import { loadStaffWarehouseScope } from './staff-warehouse-scope.js';

export interface SessionAuthSnapshot {
  userUpdatedAtMs: number;
  email: string;
  firstName: string;
  lastName: string;
  userType: 'staff' | 'customer';
  profileId: number;
  profileName: string;
  permissions: string[];
  warehouseScope: WarehouseScope;
  assignedWarehouses: AssignedWarehouse[];
  customerId: number | null;
  customerName: string | null;
}

export async function buildSessionAuthSnapshot(
  db: Database,
  userId: number,
): Promise<SessionAuthSnapshot | null> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user || !user.isActive) return null;

  const [profile] = await db
    .select()
    .from(profiles)
    .where(eq(profiles.id, user.profileId))
    .limit(1);
  if (!profile) return null;

  const permRows = await db
    .select({ code: profilePermissions.permissionCode })
    .from(profilePermissions)
    .where(eq(profilePermissions.profileId, user.profileId));

  let customerName: string | null = null;
  if (user.userType === 'customer') {
    if (!user.customerId) return null;
    const [cust] = await db
      .select()
      .from(customers)
      .where(eq(customers.id, user.customerId))
      .limit(1);
    if (!cust || cust.status !== 'active') return null;
    customerName = cust.name;
  }

  const { warehouseScope, assignedWarehouses } =
    user.userType === 'staff'
      ? await loadStaffWarehouseScope(db, user.id)
      : { warehouseScope: 'all' as WarehouseScope, assignedWarehouses: [] as AssignedWarehouse[] };

  return {
    userUpdatedAtMs: user.updatedAt.getTime(),
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    userType: user.userType as 'staff' | 'customer',
    profileId: profile.id,
    profileName: profile.name,
    permissions: permRows.map((p) => p.code),
    warehouseScope:
      user.userType === 'staff' ? warehouseScope : (user.warehouseScope as WarehouseScope),
    assignedWarehouses,
    customerId: user.customerId,
    customerName,
  };
}