import path from 'node:path';
import { fileURLToPath } from 'node:url';
import argon2 from 'argon2';
import { eq } from 'drizzle-orm';
import { PERMISSION_CATALOG, SEED_PROFILES } from '@whrep/contracts';
import { createDb } from './client.js';
import {
  billingCategories,
  permissions,
  profilePermissions,
  profiles,
  users,
  warehouses,
} from './schema.js';

const DEFAULT_BILLING_CATEGORIES = [
  { code: 'RECEIVING', name: 'Receiving', description: 'Inbound unloading, palletizing, and dock receiving' },
  { code: 'STORAGE', name: 'Storage', description: 'Pallet, bin, and shelf storage fees' },
  { code: 'PICK_PACK', name: 'Pick & Pack', description: 'Order fulfillment picking, packing, and carton handling' },
  { code: 'VAS', name: 'Value-Added Services', description: 'Kitting, labeling, prep, and special projects' },
  { code: 'RETURNS', name: 'Returns & Removals', description: 'FBA removals, reverse logistics, and inspection' },
  { code: 'FREIGHT', name: 'Freight & Accessorials', description: 'Trucking, drayage, detention, and accessorial charges' },
];

export async function runSeed(databaseUrl: string): Promise<void> {
  const { db, pool } = createDb(databaseUrl);
  try {
    // 1. Seed permission catalog
    for (const perm of PERMISSION_CATALOG) {
      await db
        .insert(permissions)
        .values({
          code: perm.code,
          groupName: perm.group,
          description: perm.description,
          userType: perm.userType,
        })
        .onConflictDoUpdate({
          target: permissions.code,
          set: {
            groupName: perm.group,
            description: perm.description,
            userType: perm.userType,
          },
        });
    }

    // 2. Seed profiles and their permissions
    const profileIdsByName = new Map<string, number>();
    for (const spec of SEED_PROFILES) {
      const existing = await db.select().from(profiles).where(eq(profiles.name, spec.name)).limit(1);
      let profileId: number;
      if (existing[0]) {
        profileId = existing[0].id;
      } else {
        const [inserted] = await db
          .insert(profiles)
          .values({
            name: spec.name,
            userType: spec.userType,
            isSystem: spec.isSystem,
          })
          .returning({ id: profiles.id });
        profileId = inserted!.id;
      }
      profileIdsByName.set(spec.name, profileId);

      for (const permCode of spec.permissions) {
        await db
          .insert(profilePermissions)
          .values({ profileId, permissionCode: permCode })
          .onConflictDoNothing();
      }
    }

    // 3. Seed default billing categories for WMS event classification
    for (const cat of DEFAULT_BILLING_CATEGORIES) {
      await db.insert(billingCategories).values(cat).onConflictDoNothing();
    }

    // 4. Optional dynamic warehouses from SEED_WAREHOUSES env var (comma-separated, never hardcoded)
    const envWarehouses = (process.env.SEED_WAREHOUSES ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const whName of envWarehouses) {
      await db
        .insert(warehouses)
        .values({
          name: whName,
          status: 'active',
        })
        .onConflictDoNothing();
    }

    // 5. Seed initial Operations Admin if configured or in local dev
    const adminEmail = (process.env.SEED_ADMIN_EMAIL ?? 'admin@warehouserepublic.com').toLowerCase();
    const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? 'ChangeMeAdmin#2026';
    const existingAdmin = await db.select().from(users).where(eq(users.email, adminEmail)).limit(1);
    if (!existingAdmin[0]) {
      const opsAdminProfileId = profileIdsByName.get('Operations Admin');
      if (!opsAdminProfileId) {
        throw new Error('Operations Admin profile missing after seed.');
      }
      const passwordHash = await argon2.hash(adminPassword, { type: argon2.argon2id });
      await db.insert(users).values({
        firstName: 'Operations',
        lastName: 'Admin',
        email: adminEmail,
        passwordHash,
        userType: 'staff',
        profileId: opsAdminProfileId,
        customerId: null,
        warehouseScope: 'all',
        isActive: true,
      });
      console.log(`[db:seed] Created initial Operations Admin: ${adminEmail}`);
    }

    console.log('[db:seed] Permissions, seed profiles, and billing categories synchronized.');
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_URL ?? 'postgres://whrep:whrep@localhost:5432/whrep';
  runSeed(url)
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[db:seed] Failed:', err);
      process.exit(1);
    });
}
