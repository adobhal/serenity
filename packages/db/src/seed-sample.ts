/**
 * Idempotent local/staging sample data seeder.
 * Runs base `runSeed()` first, then populates realistic warehouses, customers,
 * users across all 5 RBAC profiles & warehouse scopes, operations records,
 * billing workflows, WMS event classification, prospects, audit logs, and job runs.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import argon2 from 'argon2';
import { and, eq } from 'drizzle-orm';
import { createDb } from './client.js';
import {
  appointments,
  auditLogs,
  billableCharges,
  billingCategories,
  billingClassificationRules,
  billingCodes,
  customers,
  fbaRemovalReceipts,
  fbaRemovals,
  fbaRemovalSkus,
  invoices,
  jobRuns,
  outbounds,
  profiles,
  projectItems,
  projects,
  prospectSubmissions,
  trucking,
  users,
  userWarehouses,
  warehouses,
  wmsConnections,
  wmsEvents,
} from './schema.js';
import { runSeed } from './seed.js';

export const SAMPLE_USER_PASSWORD = process.env.SEED_SAMPLE_PASSWORD ?? 'DemoPass#2026';

function offsetDate(daysFromToday: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysFromToday);
  return d.toISOString().slice(0, 10);
}

function offsetTimestamp(hoursAgo: number): Date {
  return new Date(Date.now() - hoursAgo * 3_600_000);
}

export async function runSampleSeed(databaseUrl: string): Promise<void> {
  await runSeed(databaseUrl);

  const { db, pool } = createDb(databaseUrl);
  try {
    // Ensure current and next-month WMS event partitions exist
    await pool.query(`SELECT ensure_wms_events_partition(CURRENT_DATE)`);
    await pool.query(`SELECT ensure_wms_events_partition((CURRENT_DATE + INTERVAL '1 month')::DATE)`);

    // 1. Dynamic Warehouses
    const warehouseSpecs = [
      {
        name: 'Los Angeles - Vernon',
        code: 'LAX1',
        address: '4520 Soto St, Vernon, CA 90058',
        timezone: 'America/Los_Angeles',
        extensivWarehouseId: '101',
        status: 'active',
      },
      {
        name: 'New Jersey - Edison',
        code: 'EWR1',
        address: '120 Raritan Center Pkwy, Edison, NJ 08837',
        timezone: 'America/New_York',
        extensivWarehouseId: '202',
        status: 'active',
      },
      {
        name: 'Dallas - Irving',
        code: 'DFW1',
        address: '8400 Esters Blvd, Irving, TX 75063',
        timezone: 'America/Chicago',
        extensivWarehouseId: '303',
        status: 'active',
      },
    ];

    const whByCode = new Map<string, number>();
    for (const wh of warehouseSpecs) {
      await db.insert(warehouses).values(wh).onConflictDoNothing();
      const [row] = await db.select().from(warehouses).where(eq(warehouses.code, wh.code)).limit(1);
      if (row) whByCode.set(wh.code, row.id);
    }
    const laxId = whByCode.get('LAX1')!;
    const ewrId = whByCode.get('EWR1')!;
    const dfwId = whByCode.get('DFW1')!;

    // 2. Customers
    const customerSpecs = [
      {
        name: 'Apex Athletics LLC',
        operationsEmail: 'ops@apexathletics.example.com',
        billingEmail: 'ap@apexathletics.example.com',
        managerEmail: 'supplychain@apexathletics.example.com',
        threePlId: 'APXA',
        billCustomerId: '0cu01APEXATHLETICS01',
        status: 'active',
      },
      {
        name: 'Lumina Home Goods Inc.',
        operationsEmail: 'warehouse@luminahome.example.com',
        billingEmail: 'finance@luminahome.example.com',
        managerEmail: 'director@luminahome.example.com',
        threePlId: 'LUMH',
        billCustomerId: '0cu01LUMINAHOME0002',
        status: 'active',
      },
      {
        name: 'Summit Outdoor Gear',
        operationsEmail: 'logistics@summitgear.example.com',
        billingEmail: 'billing@summitgear.example.com',
        managerEmail: 'opslead@summitgear.example.com',
        threePlId: 'SMTO',
        billCustomerId: '0cu01SUMMITOUTDR003',
        status: 'active',
      },
      {
        name: 'Kestrel Electronics',
        operationsEmail: 'fulfillment@kestrelelec.example.com',
        billingEmail: 'accounting@kestrelelec.example.com',
        managerEmail: null,
        threePlId: 'KSTL',
        billCustomerId: '0cu01KESTRELELEC004',
        status: 'active',
      },
      {
        name: 'Legacy Imports Co.',
        operationsEmail: 'archive@legacyimports.example.com',
        billingEmail: null,
        managerEmail: null,
        threePlId: 'LGCI',
        billCustomerId: null,
        status: 'inactive',
      },
    ];

    const custByName = new Map<string, { id: number; billCustomerId: string | null }>();
    for (const c of customerSpecs) {
      await db.insert(customers).values(c).onConflictDoNothing();
      const [row] = await db.select().from(customers).where(eq(customers.name, c.name)).limit(1);
      if (row) custByName.set(c.name, { id: row.id, billCustomerId: row.billCustomerId });
    }
    const apex = custByName.get('Apex Athletics LLC')!;
    const lumina = custByName.get('Lumina Home Goods Inc.')!;
    const summit = custByName.get('Summit Outdoor Gear')!;
    const kestrel = custByName.get('Kestrel Electronics')!;

    // 3. Profiles lookup
    const allProfiles = await db.select().from(profiles);
    const profileByName = new Map(allProfiles.map((p) => [p.name, p.id]));

    // 4. Users across every profile, user type, warehouse scope, and active/inactive state
    const sampleHash = await argon2.hash(SAMPLE_USER_PASSWORD, { type: argon2.argon2id });

    const userSpecs: Array<{
      firstName: string;
      lastName: string;
      email: string;
      userType: 'staff' | 'customer';
      profileName: string;
      customerId: number | null;
      warehouseScope: 'all' | 'restricted';
      warehouseIds?: number[];
      isActive: boolean;
    }> = [
      {
        firstName: 'Marcus',
        lastName: 'Vance',
        email: 'operator@warehouserepublic.com',
        userType: 'staff',
        profileName: 'Warehouse Operator',
        customerId: null,
        warehouseScope: 'all',
        isActive: true,
      },
      {
        firstName: 'Elena',
        lastName: 'Rostova',
        email: 'lax.operator@warehouserepublic.com',
        userType: 'staff',
        profileName: 'Warehouse Operator',
        customerId: null,
        warehouseScope: 'restricted',
        warehouseIds: [laxId],
        isActive: true,
      },
      {
        firstName: 'Devon',
        lastName: 'Brooks',
        email: 'east.operator@warehouserepublic.com',
        userType: 'staff',
        profileName: 'Warehouse Operator',
        customerId: null,
        warehouseScope: 'restricted',
        warehouseIds: [ewrId, dfwId],
        isActive: true,
      },
      {
        firstName: 'Priya',
        lastName: 'Patel',
        email: 'billing@warehouserepublic.com',
        userType: 'staff',
        profileName: 'Billing Specialist',
        customerId: null,
        warehouseScope: 'all',
        isActive: true,
      },
      {
        firstName: 'Jordan',
        lastName: 'Ellis',
        email: 'viewer@warehouserepublic.com',
        userType: 'staff',
        profileName: 'Read-only Staff',
        customerId: null,
        warehouseScope: 'all',
        isActive: true,
      },
      {
        firstName: 'Taylor',
        lastName: 'Morgan',
        email: 'former.staff@warehouserepublic.com',
        userType: 'staff',
        profileName: 'Read-only Staff',
        customerId: null,
        warehouseScope: 'all',
        isActive: false,
      },
      {
        firstName: 'Alex',
        lastName: 'Rivera',
        email: 'portal.apex@example.com',
        userType: 'customer',
        profileName: 'Customer Viewer',
        customerId: apex.id,
        warehouseScope: 'all',
        isActive: true,
      },
      {
        firstName: 'Sofia',
        lastName: 'Chen',
        email: 'portal.lumina@example.com',
        userType: 'customer',
        profileName: 'Customer Viewer',
        customerId: lumina.id,
        warehouseScope: 'all',
        isActive: true,
      },
      {
        firstName: 'Liam',
        lastName: 'OConnor',
        email: 'portal.summit@example.com',
        userType: 'customer',
        profileName: 'Customer Viewer',
        customerId: summit.id,
        warehouseScope: 'all',
        isActive: true,
      },
    ];

    const userByEmail = new Map<string, number>();
    const [adminRow] = await db
      .select()
      .from(users)
      .where(eq(users.email, (process.env.SEED_ADMIN_EMAIL ?? 'admin@warehouserepublic.com').toLowerCase()))
      .limit(1);
    if (adminRow) userByEmail.set('admin', adminRow.id);

    for (const u of userSpecs) {
      const profileId = profileByName.get(u.profileName);
      if (!profileId) throw new Error(`Missing profile: ${u.profileName}`);

      const existing = await db.select().from(users).where(eq(users.email, u.email)).limit(1);
      let userId: number;
      if (existing[0]) {
        userId = existing[0].id;
      } else {
        const [inserted] = await db
          .insert(users)
          .values({
            firstName: u.firstName,
            lastName: u.lastName,
            email: u.email,
            passwordHash: sampleHash,
            userType: u.userType,
            profileId,
            customerId: u.customerId,
            warehouseScope: u.warehouseScope,
            isActive: u.isActive,
          })
          .returning({ id: users.id });
        userId = inserted!.id;
      }
      userByEmail.set(u.email, userId);

      if (u.warehouseScope === 'restricted' && u.warehouseIds) {
        for (const wid of u.warehouseIds) {
          await db
            .insert(userWarehouses)
            .values({ userId, warehouseId: wid })
            .onConflictDoNothing();
        }
      }
    }

    const adminId = userByEmail.get('admin')!;
    const marcusId = userByEmail.get('operator@warehouserepublic.com')!;
    const elenaId = userByEmail.get('lax.operator@warehouserepublic.com')!;
    const priyaId = userByEmail.get('billing@warehouserepublic.com')!;

    // 5. Inbound Appointments (idempotent via container number)
    const inboundSpecs = [
      {
        customerId: apex.id,
        warehouseId: laxId,
        date: offsetDate(0),
        startTime: '08:00:00',
        endTime: '10:00:00',
        door: 'Door 4',
        container: 'MSCU-482910-1',
        carrier: 'Maersk Drayage West',
        loadNumber: 'LD-LAX-9001',
        loading: 'live_unload',
        loadType: 'floor_loaded',
        po: 'PO-APX-2026-410',
        notes: 'High-priority Q1 apparel replenishment; segregate damaged cartons.',
        status: 'Open',
        containerSize: '40ft',
        pallets: 26,
        charges: '680.00',
      },
      {
        // Intentional overlap on Door 4 at LAX1 today to demonstrate dock overlap warning
        customerId: lumina.id,
        warehouseId: laxId,
        date: offsetDate(0),
        startTime: '09:30:00',
        endTime: '11:30:00',
        door: 'Door 4',
        container: 'CMAU-771204-8',
        carrier: 'Pacific Coast Intermodal',
        loadNumber: 'LD-LAX-9002',
        loading: 'drop_off',
        loadType: 'palletized',
        po: 'PO-LUM-2026-118',
        notes: 'Fragile ceramic lamps — top-load prohibited.',
        status: 'Open',
        containerSize: '40ft',
        pallets: 20,
        charges: '450.00',
      },
      {
        customerId: summit.id,
        warehouseId: ewrId,
        date: offsetDate(0),
        startTime: '13:00:00',
        endTime: '15:00:00',
        door: 'Door 2',
        container: 'HLXU-305992-4',
        carrier: 'Atlantic Port Drayage',
        loadNumber: 'LD-EWR-4410',
        loading: 'live_unload',
        loadType: 'palletized',
        po: 'PO-SMT-2026-88',
        notes: 'Winter tent batch; shrink-wrap verification requested.',
        status: 'Open',
        containerSize: '53ft',
        pallets: 30,
        charges: '520.00',
      },
      {
        customerId: kestrel.id,
        warehouseId: dfwId,
        date: offsetDate(1),
        startTime: '10:00:00',
        endTime: '11:30:00',
        door: 'Door 7',
        container: 'LTL-DFW-88210',
        carrier: 'Old Dominion Freight',
        loadNumber: 'LD-DFW-2104',
        loading: 'live_unload',
        loadType: 'palletized',
        po: 'PO-KST-2026-052',
        notes: 'Serial-number scan on receipt.',
        status: 'Open',
        containerSize: 'LTL',
        pallets: 6,
        charges: '195.00',
      },
      {
        customerId: apex.id,
        warehouseId: ewrId,
        date: offsetDate(2),
        startTime: '08:30:00',
        endTime: '10:30:00',
        door: 'Door 1',
        container: 'OOLU-619843-2',
        carrier: 'Jersey Freight Lines',
        loadNumber: 'LD-EWR-4418',
        loading: 'drop_off',
        loadType: 'floor_loaded',
        po: 'PO-APX-2026-415',
        notes: 'Mixed footwear sizes.',
        status: 'Open',
        containerSize: '20ft',
        pallets: 14,
        charges: '410.00',
      },
      {
        customerId: lumina.id,
        warehouseId: laxId,
        date: offsetDate(-2),
        startTime: '07:00:00',
        endTime: '09:30:00',
        door: 'Door 5',
        container: 'MSKU-908114-5',
        carrier: 'Harbor Express LLC',
        loadNumber: 'LD-LAX-8970',
        loading: 'live_unload',
        loadType: 'floor_loaded',
        po: 'PO-LUM-2026-109',
        notes: 'Unloaded cleanly; 0 OS&D.',
        status: 'Closed',
        containerSize: '40ft',
        pallets: 24,
        charges: '640.00',
      },
      {
        customerId: summit.id,
        warehouseId: dfwId,
        date: offsetDate(-5),
        startTime: '11:00:00',
        endTime: '13:00:00',
        door: 'Door 3',
        container: 'TGHU-554012-9',
        carrier: 'Lone Star Logistics',
        loadNumber: 'LD-DFW-2088',
        loading: 'live_unload',
        loadType: 'palletized',
        po: 'PO-SMT-2026-79',
        notes: 'Received 18 pallets; signed BOL archived.',
        status: 'Closed',
        containerSize: '53ft',
        pallets: 18,
        charges: '390.00',
      },
      {
        customerId: kestrel.id,
        warehouseId: laxId,
        date: offsetDate(-1),
        startTime: '14:00:00',
        endTime: '15:30:00',
        door: 'Door 6',
        container: 'CANC-441002-0',
        carrier: 'XPO Logistics',
        loadNumber: 'LD-LAX-8995',
        loading: 'live_unload',
        loadType: 'palletized',
        po: 'PO-KST-2026-049',
        notes: 'Rescheduled by carrier due to port customs hold.',
        status: 'Canceled',
        containerSize: '20ft',
        pallets: 0,
        charges: '0.00',
      },
    ];

    for (const appt of inboundSpecs) {
      const existing = await db
        .select({ id: appointments.id })
        .from(appointments)
        .where(eq(appointments.container, appt.container))
        .limit(1);
      if (!existing[0]) {
        await db.insert(appointments).values(appt);
      }
    }

    // 6. Outbound Shipments (idempotent via unique fbaId)
    const outboundSpecs = [
      {
        customerId: apex.id,
        warehouseId: laxId,
        fbaId: 'FBA18XMP0001',
        arn: 'ARN-884120901',
        pickDoneDate: offsetDate(-1),
        pickUpDate: offsetDate(0),
        carrier: 'Amazon Freight Partnered',
        pallets: 12,
        status: 'Pending',
        notes: 'Ready in staging lane B2; BOL printed.',
      },
      {
        customerId: lumina.id,
        warehouseId: laxId,
        fbaId: 'FBA18XMP0002',
        arn: 'ARN-884120944',
        pickDoneDate: offsetDate(0),
        pickUpDate: offsetDate(1),
        carrier: 'Estes Express',
        pallets: 8,
        status: 'Pending',
        notes: 'Liftgate not required; FC ONT8.',
      },
      {
        customerId: summit.id,
        warehouseId: ewrId,
        fbaId: 'FBA18XMP0003',
        arn: 'ARN-772901120',
        pickDoneDate: offsetDate(-2),
        pickUpDate: offsetDate(0),
        carrier: 'UPS Freight / TForce',
        pallets: 15,
        status: 'Pending',
        notes: 'Destination FC ABE8.',
      },
      {
        customerId: apex.id,
        warehouseId: ewrId,
        fbaId: 'FBA18XMP0004',
        arn: 'ARN-772890015',
        pickDoneDate: offsetDate(-5),
        pickUpDate: offsetDate(-4),
        carrier: 'Amazon Freight Partnered',
        pallets: 16,
        status: 'Shipped',
        notes: 'Departed on schedule; seal #448912.',
      },
      {
        customerId: lumina.id,
        warehouseId: dfwId,
        fbaId: 'FBA18XMP0005',
        arn: 'ARN-551902330',
        pickDoneDate: offsetDate(-7),
        pickUpDate: offsetDate(-6),
        carrier: 'Saia LTL Freight',
        pallets: 10,
        status: 'Shipped',
        notes: 'Delivered to FTW1.',
      },
      {
        customerId: kestrel.id,
        warehouseId: dfwId,
        fbaId: 'FBA18XMP0006',
        arn: 'ARN-551904008',
        pickDoneDate: offsetDate(-3),
        pickUpDate: offsetDate(-2),
        carrier: 'FedEx Freight Priority',
        pallets: 5,
        status: 'Shipped',
        notes: 'High-value pallet wrap applied.',
      },
      {
        customerId: summit.id,
        warehouseId: laxId,
        fbaId: 'FBA18XMP0007',
        arn: 'ARN-884110002',
        pickDoneDate: offsetDate(-4),
        pickUpDate: offsetDate(-3),
        carrier: 'ABF Freight',
        pallets: 4,
        status: 'Canceled',
        notes: 'Customer consolidated into FBA18XMP0003.',
      },
    ];

    for (const ob of outboundSpecs) {
      await db.insert(outbounds).values(ob).onConflictDoNothing();
    }

    // 7. FBA Removals, SKUs, and Receipts (idempotent via reference)
    const removalSpecs = [
      {
        customerId: apex.id,
        warehouseId: laxId,
        reference: 'REM-APX-2026-01',
        status: 'Open',
        skus: [
          {
            sku: 'APX-RUN-BLK-10',
            quantity: 120,
            boxSize: '18x18x18',
            boxWeightLb: '28.50',
            qtyPerBox: 20,
            boxes: 6,
            receipts: [
              {
                receivedDate: offsetDate(-2),
                tracking: '1Z999AA10123456784',
                amazonBarcode: 'X001APXBLK10',
                statedQty: 60,
                receivedQty: 58,
                damagedQty: 2,
                missingQty: 0,
              },
              {
                receivedDate: offsetDate(-1),
                tracking: '1Z999AA10123456791',
                amazonBarcode: 'X001APXBLK10',
                statedQty: 40,
                receivedQty: 39,
                damagedQty: 0,
                missingQty: 1,
              },
            ],
          },
          {
            sku: 'APX-HDY-GRY-L',
            quantity: 80,
            boxSize: '19x17x16',
            boxWeightLb: '24.00',
            qtyPerBox: 16,
            boxes: 5,
            receipts: [
              {
                receivedDate: offsetDate(-1),
                tracking: '1Z999AA10123456802',
                amazonBarcode: 'X001APXGRYL',
                statedQty: 48,
                receivedQty: 48,
                damagedQty: 0,
                missingQty: 0,
              },
            ],
          },
        ],
      },
      {
        customerId: lumina.id,
        warehouseId: ewrId,
        reference: 'REM-LUM-2026-04',
        status: 'Open',
        skus: [
          {
            sku: 'LUM-LAMP-WHT-01',
            quantity: 48,
            boxSize: '18x18x6',
            boxWeightLb: '19.25',
            qtyPerBox: 8,
            boxes: 6,
            receipts: [
              {
                receivedDate: offsetDate(0),
                tracking: '794644790138',
                amazonBarcode: 'X002LUMLMP01',
                statedQty: 24,
                receivedQty: 22,
                damagedQty: 2,
                missingQty: 0,
              },
            ],
          },
          {
            sku: 'LUM-VASE-CRM-02',
            quantity: 36,
            boxSize: '12x6x6',
            boxWeightLb: '14.75',
            qtyPerBox: 6,
            boxes: 6,
            receipts: [],
          },
        ],
      },
      {
        customerId: summit.id,
        warehouseId: dfwId,
        reference: 'REM-SMT-2026-09',
        status: 'Complete',
        skus: [
          {
            sku: 'SMT-PACK-45L-NVY',
            quantity: 50,
            boxSize: '18x18x18',
            boxWeightLb: '31.00',
            qtyPerBox: 10,
            boxes: 5,
            receipts: [
              {
                receivedDate: offsetDate(-6),
                tracking: '9400111899223344556677',
                amazonBarcode: 'X003SMTPK45',
                statedQty: 50,
                receivedQty: 50,
                damagedQty: 0,
                missingQty: 0,
              },
            ],
          },
        ],
      },
      {
        customerId: kestrel.id,
        warehouseId: laxId,
        reference: 'REM-KST-2026-02',
        status: 'Canceled',
        skus: [
          {
            sku: 'KST-USBC-HUB-7P',
            quantity: 100,
            boxSize: '8x8x3',
            boxWeightLb: '8.40',
            qtyPerBox: 25,
            boxes: 4,
            receipts: [],
          },
        ],
      },
    ];

    for (const rem of removalSpecs) {
      let [existingRem] = await db
        .select()
        .from(fbaRemovals)
        .where(eq(fbaRemovals.reference, rem.reference))
        .limit(1);
      if (!existingRem) {
        [existingRem] = await db
          .insert(fbaRemovals)
          .values({
            customerId: rem.customerId,
            warehouseId: rem.warehouseId,
            reference: rem.reference,
            status: rem.status,
          })
          .returning();
      }
      for (const s of rem.skus) {
        let [existingSku] = await db
          .select()
          .from(fbaRemovalSkus)
          .where(and(eq(fbaRemovalSkus.removalId, existingRem!.id), eq(fbaRemovalSkus.sku, s.sku)))
          .limit(1);
        if (!existingSku) {
          [existingSku] = await db
            .insert(fbaRemovalSkus)
            .values({
              removalId: existingRem!.id,
              sku: s.sku,
              quantity: s.quantity,
              boxSize: s.boxSize,
              boxWeightLb: s.boxWeightLb,
              qtyPerBox: s.qtyPerBox,
              boxes: s.boxes,
            })
            .returning();
        }
        for (const r of s.receipts) {
          const existingRec = await db
            .select({ id: fbaRemovalReceipts.id })
            .from(fbaRemovalReceipts)
            .where(
              and(
                eq(fbaRemovalReceipts.skuId, existingSku!.id),
                eq(fbaRemovalReceipts.tracking, r.tracking),
              ),
            )
            .limit(1);
          if (!existingRec[0]) {
            await db.insert(fbaRemovalReceipts).values({
              removalId: existingRem!.id,
              skuId: existingSku!.id,
              ...r,
            });
          }
        }
      }
    }

    // 8. Billing: Local Invoices, Projects + Items, Trucking
    const invoiceSpecs = [
      {
        key: 'draft_apex',
        billCustomerId: apex.billCustomerId!,
        billCustomerName: 'Apex Athletics LLC',
        warehouseId: laxId,
        dateFrom: offsetDate(-14),
        dateTo: offsetDate(0),
        description: 'Sample Draft Invoice — Dec Biweekly VAS & Trucking (LAX1)',
        total: '1845.00',
        pushStatus: 'none',
        pushError: null,
        invoiceInBill: null,
        invoiceNumberInBill: null,
        pushedAt: null,
        pushedBy: null,
      },
      {
        key: 'pushed_lumina',
        billCustomerId: lumina.billCustomerId!,
        billCustomerName: 'Lumina Home Goods Inc.',
        warehouseId: laxId,
        dateFrom: offsetDate(-30),
        dateTo: offsetDate(-15),
        description: 'Sample Pushed Invoice — Late Nov/Dec Kitting & Freight (LAX1)',
        total: '2410.00',
        pushStatus: 'pushed',
        pushError: null,
        invoiceInBill: '00e01SAMPLEBILL001',
        invoiceNumberInBill: 'INV-2026-1042',
        pushedAt: offsetTimestamp(48),
        pushedBy: priyaId,
      },
      {
        key: 'failed_summit',
        billCustomerId: summit.billCustomerId!,
        billCustomerName: 'Summit Outdoor Gear',
        warehouseId: ewrId,
        dateFrom: offsetDate(-14),
        dateTo: offsetDate(-1),
        description: 'Sample Failed Push Invoice — EWR1 Prep & Drayage',
        total: '960.00',
        pushStatus: 'failed',
        pushError: 'Bill.com sandbox timeout — retry via Reconcile',
        invoiceInBill: null,
        invoiceNumberInBill: null,
        pushedAt: null,
        pushedBy: priyaId,
      },
    ];

    const invByKey = new Map<string, number>();
    for (const inv of invoiceSpecs) {
      const existing = await db
        .select({ id: invoices.id })
        .from(invoices)
        .where(eq(invoices.description, inv.description))
        .limit(1);
      if (existing[0]) {
        invByKey.set(inv.key, existing[0].id);
      } else {
        const [inserted] = await db
          .insert(invoices)
          .values({
            billCustomerId: inv.billCustomerId,
            billCustomerName: inv.billCustomerName,
            warehouseId: inv.warehouseId,
            dateFrom: inv.dateFrom,
            dateTo: inv.dateTo,
            description: inv.description,
            total: inv.total,
            pushStatus: inv.pushStatus,
            pushError: inv.pushError,
            invoiceInBill: inv.invoiceInBill,
            invoiceNumberInBill: inv.invoiceNumberInBill,
            pushedAt: inv.pushedAt,
            pushedBy: inv.pushedBy,
          })
          .returning({ id: invoices.id });
        invByKey.set(inv.key, inserted!.id);
      }
    }
    const draftApexInvId = invByKey.get('draft_apex')!;
    const pushedLuminaInvId = invByKey.get('pushed_lumina')!;
    const failedSummitInvId = invByKey.get('failed_summit')!;

    // Projects + Items (idempotent via notes)
    const projectSpecs = [
      {
        billCustomerId: apex.billCustomerId!,
        billCustomerName: 'Apex Athletics LLC',
        warehouseId: laxId,
        dueDate: offsetDate(-3),
        notes: 'SAMPLE-PRJ-01: Q1 Polybagging & FNSKU relabeling',
        total: '1120.00',
        leadUserId: elenaId,
        invoiceId: draftApexInvId,
        invoiceDetail: `Local Invoice #${draftApexInvId}`,
        billedManually: false,
        items: [
          {
            billItemId: '0ii01FNSKULABEL01',
            name: 'FNSKU Barcode Labeling',
            description: 'Apply FNSKU stickers to 1,200 apparel units',
            quantity: 1200,
            unitPrice: '0.45',
            lineTotal: '540.00',
          },
          {
            billItemId: '0ii01POLYBAG00002',
            name: 'Polybag & Suffocation Warning',
            description: 'Polybagging 580 hoodie units',
            quantity: 580,
            unitPrice: '1.00',
            lineTotal: '580.00',
          },
        ],
      },
      {
        billCustomerId: lumina.billCustomerId!,
        billCustomerName: 'Lumina Home Goods Inc.',
        warehouseId: laxId,
        dueDate: offsetDate(-18),
        notes: 'SAMPLE-PRJ-02: Holiday Gift Box Kitting (2-pack)',
        total: '1650.00',
        leadUserId: marcusId,
        invoiceId: pushedLuminaInvId,
        invoiceDetail: 'INV-2026-1042',
        billedManually: false,
        items: [
          {
            billItemId: '0ii01KITTING00003',
            name: 'Custom Kitting Assembly',
            description: 'Assemble 500 2-pack ceramic gift bundles',
            quantity: 500,
            unitPrice: '2.70',
            lineTotal: '1350.00',
          },
          {
            billItemId: '0ii01BUBBLEWRAP04',
            name: 'Protective Bubble Wrap',
            description: 'Fragile double-wrap surcharge',
            quantity: 200,
            unitPrice: '1.50',
            lineTotal: '300.00',
          },
        ],
      },
      {
        billCustomerId: summit.billCustomerId!,
        billCustomerName: 'Summit Outdoor Gear',
        warehouseId: ewrId,
        dueDate: offsetDate(-2),
        notes: 'SAMPLE-PRJ-03: Pallet Re-stack & Corner Boards',
        total: '420.00',
        leadUserId: marcusId,
        invoiceId: failedSummitInvId,
        invoiceDetail: `Local Invoice #${failedSummitInvId}`,
        billedManually: false,
        items: [
          {
            billItemId: '0ii01PALLETRESTK5',
            name: 'Pallet Restacking & Stretch Wrap',
            description: '12 oversized pallets reworked to Amazon 72" height',
            quantity: 12,
            unitPrice: '35.00',
            lineTotal: '420.00',
          },
        ],
      },
      {
        billCustomerId: kestrel.billCustomerId!,
        billCustomerName: 'Kestrel Electronics',
        warehouseId: dfwId,
        dueDate: offsetDate(2),
        notes: 'SAMPLE-PRJ-04: Serial Inspection & Firmware Insert',
        total: '875.00',
        leadUserId: priyaId,
        invoiceId: null,
        invoiceDetail: null,
        billedManually: false,
        items: [
          {
            billItemId: '0ii01INSPECTION06',
            name: 'QC Serial Scan & Insert',
            description: '350 USB-C hub units inspected before FBA prep',
            quantity: 350,
            unitPrice: '2.50',
            lineTotal: '875.00',
          },
        ],
      },
    ];

    for (const p of projectSpecs) {
      const existing = await db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.notes, p.notes))
        .limit(1);
      if (!existing[0]) {
        const [inserted] = await db
          .insert(projects)
          .values({
            billCustomerId: p.billCustomerId,
            billCustomerName: p.billCustomerName,
            warehouseId: p.warehouseId,
            dueDate: p.dueDate,
            notes: p.notes,
            total: p.total,
            leadUserId: p.leadUserId,
            invoiceId: p.invoiceId,
            invoiceDetail: p.invoiceDetail,
            billedManually: p.billedManually,
          })
          .returning({ id: projects.id });
        for (const item of p.items) {
          await db.insert(projectItems).values({
            projectId: inserted!.id,
            ...item,
          });
        }
      }
    }

    // Trucking (idempotent via ticketReference)
    const truckingSpecs = [
      {
        billCustomerId: apex.billCustomerId!,
        billCustomerName: 'Apex Athletics LLC',
        warehouseId: laxId,
        proNumber: 'PRO-8891204',
        description: 'Port of Long Beach drayage — MSCU-482910-1',
        extensivTransactionId: 'EXT-TXN-50011',
        carrierOrderNumber: 'CO-LAX-7710',
        ticketReference: 'TKT-SAMPLE-001',
        cost: '540.00',
        priceQuoted: '725.00',
        priceBilled: '725.00',
        deliveryStatus: 'DELIVERED',
        invoiceId: draftApexInvId,
        invoiceDetail: `Local Invoice #${draftApexInvId}`,
        billedManually: false,
      },
      {
        billCustomerId: lumina.billCustomerId!,
        billCustomerName: 'Lumina Home Goods Inc.',
        warehouseId: laxId,
        proNumber: 'PRO-8891055',
        description: 'LTL linehaul LAX1 → ONT8',
        extensivTransactionId: 'EXT-TXN-49980',
        carrierOrderNumber: 'CO-LAX-7652',
        ticketReference: 'TKT-SAMPLE-002',
        cost: '590.00',
        priceQuoted: '760.00',
        priceBilled: '760.00',
        deliveryStatus: 'DELIVERED',
        invoiceId: pushedLuminaInvId,
        invoiceDetail: 'INV-2026-1042',
        billedManually: false,
      },
      {
        billCustomerId: summit.billCustomerId!,
        billCustomerName: 'Summit Outdoor Gear',
        warehouseId: ewrId,
        proNumber: 'PRO-7740192',
        description: 'Port Newark container shuttle',
        extensivTransactionId: 'EXT-TXN-50028',
        carrierOrderNumber: 'CO-EWR-3109',
        ticketReference: 'TKT-SAMPLE-003',
        cost: '410.00',
        priceQuoted: '540.00',
        priceBilled: '540.00',
        deliveryStatus: 'DELIVERED',
        invoiceId: failedSummitInvId,
        invoiceDetail: `Local Invoice #${failedSummitInvId}`,
        billedManually: false,
      },
      {
        billCustomerId: kestrel.billCustomerId!,
        billCustomerName: 'Kestrel Electronics',
        warehouseId: dfwId,
        proNumber: 'PRO-5521988',
        description: 'Expedited sprinter van delivery to FTW1 (unbilled)',
        extensivTransactionId: 'EXT-TXN-50041',
        carrierOrderNumber: 'CO-DFW-1190',
        ticketReference: 'TKT-SAMPLE-004',
        cost: '320.00',
        priceQuoted: '465.00',
        priceBilled: '465.00',
        deliveryStatus: 'IN TRANSIT',
        invoiceId: null,
        invoiceDetail: null,
        billedManually: false,
      },
      {
        billCustomerId: apex.billCustomerId!,
        billCustomerName: 'Apex Athletics LLC',
        warehouseId: ewrId,
        proNumber: 'PRO-7740250',
        description: 'Chassis split & detention fee (unbilled)',
        extensivTransactionId: 'EXT-TXN-50049',
        carrierOrderNumber: 'CO-EWR-3144',
        ticketReference: 'TKT-SAMPLE-005',
        cost: '185.00',
        priceQuoted: '260.00',
        priceBilled: '260.00',
        deliveryStatus: 'DELIVERED',
        invoiceId: null,
        invoiceDetail: null,
        billedManually: false,
      },
    ];

    for (const t of truckingSpecs) {
      const existing = await db
        .select({ id: trucking.id })
        .from(trucking)
        .where(eq(trucking.ticketReference, t.ticketReference))
        .limit(1);
      if (!existing[0]) {
        await db.insert(trucking).values(t);
      }
    }

    // 9. WMS Event Streaming & Billing Classification
    await db
      .insert(wmsConnections)
      .values({
        name: 'Extensiv Production (Sample)',
        providerType: 'extensiv',
        status: 'active',
        config: { orgKey: 'WHREP-DEMO', pollIntervalSec: 300 },
      })
      .onConflictDoNothing();
    const [wmsConn] = await db
      .select()
      .from(wmsConnections)
      .where(eq(wmsConnections.name, 'Extensiv Production (Sample)'))
      .limit(1);

    const allCats = await db.select().from(billingCategories);
    const catByCode = new Map(allCats.map((c) => [c.code, c.id]));

    const codeSpecs = [
      {
        categoryCode: 'RECEIVING',
        code: 'RCV-PALLET',
        name: 'Palletized Receiving',
        billItemId: '0ii01RCVPALLET01',
        unitOfMeasure: 'pallet',
        defaultRate: '18.00',
      },
      {
        categoryCode: 'STORAGE',
        code: 'STR-PALLET-DAY',
        name: 'Standard Pallet Storage (Daily)',
        billItemId: '0ii01STRPALLET02',
        unitOfMeasure: 'pallet_day',
        defaultRate: '0.85',
      },
      {
        categoryCode: 'PICK_PACK',
        code: 'PCK-CARTON',
        name: 'Full Carton Pick',
        billItemId: '0ii01PCKCARTON03',
        unitOfMeasure: 'carton',
        defaultRate: '1.75',
      },
      {
        categoryCode: 'VAS',
        code: 'VAS-LABEL',
        name: 'Compliance / FNSKU Label',
        billItemId: '0ii01FNSKULABEL01',
        unitOfMeasure: 'each',
        defaultRate: '0.45',
      },
      {
        categoryCode: 'RETURNS',
        code: 'RET-INSPECT',
        name: 'FBA Removal Inspection',
        billItemId: '0ii01RETINSPECT5',
        unitOfMeasure: 'each',
        defaultRate: '1.25',
      },
    ];

    const codeByCode = new Map<string, { id: number; categoryId: number }>();
    for (const bc of codeSpecs) {
      const categoryId = catByCode.get(bc.categoryCode)!;
      await db
        .insert(billingCodes)
        .values({
          categoryId,
          code: bc.code,
          name: bc.name,
          billItemId: bc.billItemId,
          unitOfMeasure: bc.unitOfMeasure,
          defaultRate: bc.defaultRate,
          isActive: true,
        })
        .onConflictDoNothing();
      const [row] = await db.select().from(billingCodes).where(eq(billingCodes.code, bc.code)).limit(1);
      if (row) codeByCode.set(bc.code, { id: row.id, categoryId });
    }

    const ruleSpecs = [
      {
        name: 'Inbound Pallet Receiving Rule',
        priority: 10,
        eventType: 'inbound.received',
        code: 'RCV-PALLET',
        quantityField: 'pallets',
        matchConditions: { load_type: 'palletized' },
      },
      {
        name: 'Daily Pallet Storage Snapshot',
        priority: 20,
        eventType: 'storage.pallet_day',
        code: 'STR-PALLET-DAY',
        quantityField: 'pallet_count',
        matchConditions: {},
      },
      {
        name: 'Outbound Carton Pick Rule',
        priority: 30,
        eventType: 'order.picked',
        code: 'PCK-CARTON',
        quantityField: 'cartons',
        matchConditions: {},
      },
      {
        name: 'FBA Removal Receipt Inspection',
        priority: 40,
        eventType: 'removal.inspected',
        code: 'RET-INSPECT',
        quantityField: 'units',
        matchConditions: {},
      },
    ];

    const ruleByName = new Map<string, number>();
    for (const r of ruleSpecs) {
      const existing = await db
        .select({ id: billingClassificationRules.id })
        .from(billingClassificationRules)
        .where(eq(billingClassificationRules.name, r.name))
        .limit(1);
      if (existing[0]) {
        ruleByName.set(r.name, existing[0].id);
      } else {
        const bc = codeByCode.get(r.code)!;
        const [inserted] = await db
          .insert(billingClassificationRules)
          .values({
            name: r.name,
            priority: r.priority,
            wmsConnectionId: wmsConn!.id,
            eventType: r.eventType,
            matchConditions: r.matchConditions,
            billingCategoryId: bc.categoryId,
            billingCodeId: bc.id,
            quantityField: r.quantityField,
            isActive: true,
          })
          .returning({ id: billingClassificationRules.id });
        ruleByName.set(r.name, inserted!.id);
      }
    }

    // Sample WMS Events & Billable Charges (idempotent via externalEventId)
    const rcvCode = codeByCode.get('RCV-PALLET')!;
    const pckCode = codeByCode.get('PCK-CARTON')!;
    const strCode = codeByCode.get('STR-PALLET-DAY')!;
    const eventSpecs = [
      {
        externalEventId: 'evt-sample-0001',
        eventType: 'inbound.received',
        warehouseId: laxId,
        customerId: apex.id,
        billCustomerId: apex.billCustomerId!,
        billCustomerName: 'Apex Athletics LLC',
        occurredAt: offsetTimestamp(12),
        payload: { container: 'MSCU-482910-1', load_type: 'palletized', pallets: 26 },
        processingStatus: 'classified',
        billingCategoryId: rcvCode.categoryId,
        billingCodeId: rcvCode.id,
        matchedRuleId: ruleByName.get('Inbound Pallet Receiving Rule')!,
        charge: { qty: '26.000', unit: '18.00', total: '468.00', desc: 'Inbound pallet receiving (MSCU-482910-1)' },
      },
      {
        externalEventId: 'evt-sample-0002',
        eventType: 'order.picked',
        warehouseId: laxId,
        customerId: lumina.id,
        billCustomerId: lumina.billCustomerId!,
        billCustomerName: 'Lumina Home Goods Inc.',
        occurredAt: offsetTimestamp(8),
        payload: { order_id: 'ORD-99210', cartons: 140 },
        processingStatus: 'classified',
        billingCategoryId: pckCode.categoryId,
        billingCodeId: pckCode.id,
        matchedRuleId: ruleByName.get('Outbound Carton Pick Rule')!,
        charge: { qty: '140.000', unit: '1.75', total: '245.00', desc: 'Outbound carton pick (ORD-99210)' },
      },
      {
        externalEventId: 'evt-sample-0003',
        eventType: 'storage.pallet_day',
        warehouseId: ewrId,
        customerId: summit.id,
        billCustomerId: summit.billCustomerId!,
        billCustomerName: 'Summit Outdoor Gear',
        occurredAt: offsetTimestamp(4),
        payload: { snapshot_date: offsetDate(0), pallet_count: 180 },
        processingStatus: 'classified',
        billingCategoryId: strCode.categoryId,
        billingCodeId: strCode.id,
        matchedRuleId: ruleByName.get('Daily Pallet Storage Snapshot')!,
        charge: { qty: '180.000', unit: '0.85', total: '153.00', desc: 'Daily pallet storage snapshot (EWR1)' },
      },
      {
        externalEventId: 'evt-sample-0004',
        eventType: 'custom.special_handling',
        warehouseId: dfwId,
        customerId: kestrel.id,
        billCustomerId: kestrel.billCustomerId!,
        billCustomerName: 'Kestrel Electronics',
        occurredAt: offsetTimestamp(2),
        payload: { reference: 'SH-401', note: 'No matching rule yet' },
        processingStatus: 'unclassified',
        billingCategoryId: null,
        billingCodeId: null,
        matchedRuleId: null,
        charge: null,
      },
    ];

    for (const ev of eventSpecs) {
      const existing = await db
        .select({ id: wmsEvents.id })
        .from(wmsEvents)
        .where(
          and(
            eq(wmsEvents.wmsConnectionId, wmsConn!.id),
            eq(wmsEvents.externalEventId, ev.externalEventId),
          ),
        )
        .limit(1);
      if (!existing[0]) {
        const [insertedEv] = await db
          .insert(wmsEvents)
          .values({
            wmsConnectionId: wmsConn!.id,
            externalEventId: ev.externalEventId,
            eventType: ev.eventType,
            warehouseId: ev.warehouseId,
            customerId: ev.customerId,
            occurredAt: ev.occurredAt,
            payload: ev.payload,
            processingStatus: ev.processingStatus,
            billingCategoryId: ev.billingCategoryId,
            billingCodeId: ev.billingCodeId,
            matchedRuleId: ev.matchedRuleId,
            processedAt: ev.processingStatus === 'classified' ? offsetTimestamp(1) : null,
          })
          .returning({ id: wmsEvents.id });

        if (ev.charge && ev.billingCategoryId && ev.billingCodeId) {
          await db
            .insert(billableCharges)
            .values({
              sourceEventId: insertedEv!.id,
              sourceEventOccurredAt: ev.occurredAt,
              wmsConnectionId: wmsConn!.id,
              billingCategoryId: ev.billingCategoryId,
              billingCodeId: ev.billingCodeId,
              warehouseId: ev.warehouseId,
              customerId: ev.customerId,
              billCustomerId: ev.billCustomerId,
              billCustomerName: ev.billCustomerName,
              description: ev.charge.desc,
              quantity: ev.charge.qty,
              unitPrice: ev.charge.unit,
              total: ev.charge.total,
              occurredAt: ev.occurredAt,
            })
            .onConflictDoNothing();
        }
      }
    }

    // 10. Prospect Evaluations (idempotent via count check on sample marker)
    const existingProspects = await db.select({ id: prospectSubmissions.id }).from(prospectSubmissions).limit(1);
    if (existingProspects.length === 0) {
      await db.insert(prospectSubmissions).values([
        {
          businessType: 'B2C',
          submittedBy: marcusId,
          payload: {
            business_type: 'B2C',
            company_name: 'Solstice Skincare Co.',
            contract_period: '24 months',
            required_start_date: offsetDate(30),
            seasonality: 'Q4 holiday spike (~2.5x volume)',
            annual_inventory_counts: 'Quarterly cycle counts + 1 annual wall-to-wall',
            hazardous_or_compliance: 'Climate-controlled storage preferred (55–75°F)',
            other_product_notes: 'Lot-number and expiration tracking required',
            pallets_per_month: 85,
            stackable_or_rack: 'rack_required',
            total_skus: 145,
            monthly_inbound_amount: 4,
            monthly_inbound_units: '40ft containers',
            special_receiving_requirements: 'Lot verification on arrival',
            outbound_orders_per_month: 6500,
            skus_per_order: 2.3,
            retail_each_size: '6x4x3 in (avg 0.8 lb)',
            monthly_returns: 180,
          },
        },
        {
          businessType: 'B2B',
          submittedBy: priyaId,
          payload: {
            business_type: 'B2B',
            company_name: 'Ironworks Fitness Wholesale',
            contract_period: '36 months',
            required_start_date: offsetDate(45),
            seasonality: 'Jan–Mar peak',
            annual_inventory_counts: 'Semi-annual',
            hazardous_or_compliance: 'Heavy cartons (>45 lb team-lift labels)',
            other_product_notes: 'EDI 856 ASN support for major sporting goods retailers',
            pallets_per_month: 220,
            stackable_or_rack: 'both',
            total_skus: 64,
            monthly_inbound_amount: 10,
            monthly_inbound_units: '40ft HC containers',
            special_receiving_requirements: 'Floor-loaded clamp/hand unload',
            outbound_orders_per_month: 320,
            skus_per_order: 5.5,
            wholesale_carton_size: '22x16x14 in (42 lb)',
            monthly_returns: 12,
          },
        },
        {
          businessType: 'FBA',
          submittedBy: elenaId,
          payload: {
            business_type: 'FBA',
            company_name: 'BrightPath Pet Supplies',
            contract_period: '12 months',
            required_start_date: offsetDate(14),
            seasonality: 'Steady year-round',
            annual_inventory_counts: 'Annual',
            hazardous_or_compliance: 'None',
            other_product_notes: 'Weekly FBA replenishment + removal order refurbishment',
            pallets_per_month: 110,
            stackable_or_rack: 'stackable',
            total_skus: 90,
            monthly_inbound_amount: 6,
            monthly_inbound_units: '40ft containers',
            special_receiving_requirements: 'FNSKU labeling & polybagging',
            outbound_orders_per_month: 45,
            skus_per_order: 12,
            retail_each_size: '10x8x4 in (1.4 lb)',
            monthly_returns: 240,
          },
        },
      ]);
    }

    // 11. Sample Audit Logs & Job Runs (only seed if empty)
    const existingAudits = await db.select({ id: auditLogs.id }).from(auditLogs).limit(1);
    if (existingAudits.length === 0) {
      await db.insert(auditLogs).values([
        {
          actorUserId: adminId,
          actorEmail: 'admin@warehouserepublic.com',
          action: 'warehouse.create',
          targetType: 'warehouse',
          targetId: String(laxId),
          ipAddress: '127.0.0.1',
          afterState: { name: 'Los Angeles - Vernon', code: 'LAX1' },
          createdAt: offsetTimestamp(72),
        },
        {
          actorUserId: priyaId,
          actorEmail: 'billing@warehouserepublic.com',
          action: 'invoice.push',
          targetType: 'invoice',
          targetId: String(pushedLuminaInvId),
          ipAddress: '127.0.0.1',
          afterState: { invoiceNumberInBill: 'INV-2026-1042', total: '2410.00' },
          createdAt: offsetTimestamp(48),
        },
        {
          actorUserId: elenaId,
          actorEmail: 'lax.operator@warehouserepublic.com',
          action: 'inbound.close',
          targetType: 'appointment',
          targetId: 'MSKU-908114-5',
          ipAddress: '127.0.0.1',
          beforeState: { status: 'Open' },
          afterState: { status: 'Closed', pallets: 24 },
          createdAt: offsetTimestamp(36),
        },
      ]);
    }

    const existingJobs = await db.select({ id: jobRuns.id }).from(jobRuns).limit(1);
    if (existingJobs.length === 0) {
      await db.insert(jobRuns).values([
        {
          jobName: 'nightly_dropbox_backup',
          status: 'succeeded',
          startedAt: offsetTimestamp(14),
          finishedAt: offsetTimestamp(13.9),
          details: { inboundsRows: 8, outboundsRows: 7 },
        },
        {
          jobName: 'orphan_pod_cleanup',
          status: 'succeeded',
          startedAt: offsetTimestamp(40),
          finishedAt: offsetTimestamp(39.95),
          details: { scanned: 12, deleted: 0 },
        },
        {
          jobName: 'ensure_wms_partitions',
          status: 'succeeded',
          startedAt: offsetTimestamp(120),
          finishedAt: offsetTimestamp(119.98),
          details: { monthsEnsured: 3 },
        },
      ]);
    }

    console.log('[db:seed:sample] Sample data synchronized successfully.');
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_URL ?? 'postgres://whrep:whrep@localhost:5432/whrep';
  runSampleSeed(url)
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[db:seed:sample] Failed:', err);
      process.exit(1);
    });
}
