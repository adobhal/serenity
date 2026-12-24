import { eq, inArray } from 'drizzle-orm';
import type { WarehouseScope } from '@whrep/contracts';
import type { Database } from '@whrep/db';
import { userWarehouses, users, warehouses } from '@whrep/db';
import type { AssignedWarehouse } from '../middleware/auth.js';

export async function loadStaffWarehouseScope(
  db: Database,
  userId: number | null,
): Promise<{ warehouseScope: WarehouseScope; assignedWarehouses: AssignedWarehouse[] }> {
  if (!userId) {
    return { warehouseScope: 'restricted', assignedWarehouses: [] };
  }

  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user || user.userType !== 'staff' || !user.isActive) {
    return { warehouseScope: 'restricted', assignedWarehouses: [] };
  }

  if (user.warehouseScope !== 'restricted') {
    return { warehouseScope: 'all', assignedWarehouses: [] };
  }

  const links = await db
    .select({ warehouseId: userWarehouses.warehouseId })
    .from(userWarehouses)
    .where(eq(userWarehouses.userId, user.id));

  if (links.length === 0) {
    return { warehouseScope: 'restricted', assignedWarehouses: [] };
  }

  const whRows = await db
    .select({ id: warehouses.id, name: warehouses.name, code: warehouses.code })
    .from(warehouses)
    .where(inArray(warehouses.id, links.map((l) => l.warehouseId)));

  return { warehouseScope: 'restricted', assignedWarehouses: whRows };
}