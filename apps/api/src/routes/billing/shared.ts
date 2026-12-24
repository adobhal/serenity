import { count, eq, sql } from 'drizzle-orm';
import { billableCharges, invoices, projects, trucking } from '@whrep/db';
import type { AppContext } from '../../context.js';

export type Tx = Parameters<Parameters<AppContext['db']['transaction']>[0]>[0];

export async function recalculateInvoiceTotalTx(tx: Tx, invoiceId: number): Promise<string> {
  const [pSum] = await tx
    .select({ sum: sql<string>`COALESCE(SUM(${projects.total}), 0)::numeric(12,2)::text` })
    .from(projects)
    .where(eq(projects.invoiceId, invoiceId));
  const [tSum] = await tx
    .select({ sum: sql<string>`COALESCE(SUM(${trucking.priceBilled}), 0)::numeric(12,2)::text` })
    .from(trucking)
    .where(eq(trucking.invoiceId, invoiceId));
  const [cSum] = await tx
    .select({ sum: sql<string>`COALESCE(SUM(${billableCharges.total}), 0)::numeric(12,2)::text` })
    .from(billableCharges)
    .where(eq(billableCharges.invoiceId, invoiceId));

  const total = (
    Number(pSum?.sum ?? 0) +
    Number(tSum?.sum ?? 0) +
    Number(cSum?.sum ?? 0)
  ).toFixed(2);
  await tx
    .update(invoices)
    .set({ total, updatedAt: new Date() })
    .where(eq(invoices.id, invoiceId));
  return total;
}

export async function countInvoiceLinkedRowsTx(tx: Tx, invoiceId: number): Promise<number> {
  const [p] = await tx.select({ c: count() }).from(projects).where(eq(projects.invoiceId, invoiceId));
  const [t] = await tx.select({ c: count() }).from(trucking).where(eq(trucking.invoiceId, invoiceId));
  const [b] = await tx
    .select({ c: count() })
    .from(billableCharges)
    .where(eq(billableCharges.invoiceId, invoiceId));
  return (p?.c ?? 0) + (t?.c ?? 0) + (b?.c ?? 0);
}

export async function isExpenseBillingLocked(
  ctx: AppContext,
  row: { billedManually: boolean; invoiceId: number | null },
): Promise<boolean> {
  if (row.billedManually) return true;
  if (!row.invoiceId) return false;
  const [inv] = await ctx.db
    .select({ pushStatus: invoices.pushStatus, invoiceInBill: invoices.invoiceInBill })
    .from(invoices)
    .where(eq(invoices.id, row.invoiceId))
    .limit(1);
  return inv?.pushStatus === 'pushed' || !!inv?.invoiceInBill;
}
