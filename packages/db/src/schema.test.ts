import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationSql = fs.readFileSync(
  path.resolve(__dirname, '../migrations/0001_initial.sql'),
  'utf8',
);

describe('@whrep/db schema & initial migration', () => {
  it('exports all core operational, billing, and WMS event tables', () => {
    expect(schema.warehouses).toBeDefined();
    expect(schema.users).toBeDefined();
    expect(schema.userWarehouses).toBeDefined();
    expect(schema.profiles).toBeDefined();
    expect(schema.profilePermissions).toBeDefined();
    expect(schema.apiKeys).toBeDefined();
    expect(schema.customers).toBeDefined();
    expect(schema.appointments).toBeDefined();
    expect(schema.outbounds).toBeDefined();
    expect(schema.fbaRemovals).toBeDefined();
    expect(schema.fbaRemovalSkus).toBeDefined();
    expect(schema.fbaRemovalReceipts).toBeDefined();
    expect(schema.projects).toBeDefined();
    expect(schema.trucking).toBeDefined();
    expect(schema.invoices).toBeDefined();
    expect(schema.wmsConnections).toBeDefined();
    expect(schema.billingCategories).toBeDefined();
    expect(schema.billingCodes).toBeDefined();
    expect(schema.billingClassificationRules).toBeDefined();
    expect(schema.wmsEvents).toBeDefined();
    expect(schema.billableCharges).toBeDefined();
    expect(schema.auditLogs).toBeDefined();
    expect(schema.jobRuns).toBeDefined();
  });

  it('has zero hardcoded warehouse names in schema or migration SQL', () => {
    const schemaSource = fs.readFileSync(path.resolve(__dirname, './schema.ts'), 'utf8');
    expect(schemaSource).not.toMatch(/\bOntario\b|\bReidsville\b/i);
    expect(migrationSql).not.toMatch(/\bOntario\b|\bReidsville\b/i);
  });

  it('enforces PostgreSQL 16 architectural invariants in 0001_initial.sql', () => {
    expect(migrationSql).toContain('CREATE EXTENSION IF NOT EXISTS pg_trgm');
    expect(migrationSql).toContain('users_tenant_cardinality_chk');
    expect(migrationSql).toContain('PARTITION BY RANGE (occurred_at)');
    expect(migrationSql).toContain('ensure_wms_events_partition');
    expect(migrationSql).toContain('reset_all_sequences');
    expect(migrationSql).toContain('UNIQUE (removal_id, sku)');
    expect(migrationSql).toContain('wms_events_dedupe_uidx');
    expect(migrationSql).toContain('billable_charges_source_event_uidx');
    // Redis is the sole session store: no sessions table in Postgres
    expect(migrationSql).not.toMatch(/CREATE TABLE[^;]*\bsessions\b/i);
  });
});
