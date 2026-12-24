import { eq } from 'drizzle-orm';
import type { Database } from '@whrep/db';
import {
  billingClassificationRules,
  billingCodes,
  customers,
  warehouses,
} from '@whrep/db';
import type { ClassificationRuleInput } from '@whrep/events';
import { sortClassificationRules } from '@whrep/events';

const CACHE_TTL_MS = 60_000;

export interface WmsClassificationContext {
  codeById: Map<number, { id: number; defaultRate: string | null; name: string }>;
  whByExternal: Map<string, number>;
  custByExternal: Map<string, { id: number; name: string; billCustomerId: string | null }>;
  sortedRules: ClassificationRuleInput[];
}

let cached: { loadedAtMs: number; context: WmsClassificationContext } | null = null;

export function clearWmsClassificationContextCache(): void {
  cached = null;
}

export async function loadWmsClassificationContext(db: Database): Promise<WmsClassificationContext> {
  const now = Date.now();
  if (cached && now - cached.loadedAtMs < CACHE_TTL_MS) {
    return cached.context;
  }

  const [allWarehouses, allCustomers, activeRules, allCodes] = await Promise.all([
    db.select().from(warehouses),
    db.select().from(customers),
    db
      .select()
      .from(billingClassificationRules)
      .where(eq(billingClassificationRules.isActive, true)),
    db.select().from(billingCodes),
  ]);

  const codeById = new Map(
    allCodes.map((c) => [c.id, { id: c.id, defaultRate: c.defaultRate, name: c.name }]),
  );
  const whByExternal = new Map<string, number>();
  for (const w of allWarehouses) {
    if (w.extensivWarehouseId) whByExternal.set(w.extensivWarehouseId, w.id);
    if (w.code) whByExternal.set(w.code, w.id);
    for (const val of Object.values(w.externalMappings ?? {})) {
      if (val) whByExternal.set(val, w.id);
    }
  }
  const custByExternal = new Map<string, { id: number; name: string; billCustomerId: string | null }>();
  for (const c of allCustomers) {
    if (c.threePlId) {
      custByExternal.set(c.threePlId, { id: c.id, name: c.name, billCustomerId: c.billCustomerId });
    }
    for (const val of Object.values(c.externalMappings ?? {})) {
      if (val) custByExternal.set(val, { id: c.id, name: c.name, billCustomerId: c.billCustomerId });
    }
  }

  const ruleInputs: ClassificationRuleInput[] = activeRules.map((r) => ({
    id: r.id,
    priority: r.priority,
    wmsConnectionId: r.wmsConnectionId,
    eventType: r.eventType,
    warehouseId: r.warehouseId,
    customerId: r.customerId,
    matchConditions: r.matchConditions,
    billingCategoryId: r.billingCategoryId,
    billingCodeId: r.billingCodeId,
    quantityField: r.quantityField,
    rateOverride: r.rateOverride,
  }));

  const context: WmsClassificationContext = {
    codeById,
    whByExternal,
    custByExternal,
    sortedRules: sortClassificationRules(ruleInputs),
  };
  cached = { loadedAtMs: now, context };
  return context;
}