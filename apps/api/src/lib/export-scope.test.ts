import { describe, expect, it } from 'vitest';
import { AppError } from './errors.js';
import {
  assertExportJobAccess,
  assertSafeExportStorageKey,
  exportPermissionForJobName,
  sanitizeJobRunDetailsForAuth,
  sanitizeJobRunForAuth,
  scopeExportFiltersForAuth,
  safeExportFilename,
} from './export-scope.js';
import type { AuthContext } from '../middleware/auth.js';

function auth(overrides: Partial<AuthContext>): AuthContext {
  return {
    authType: 'session',
    userId: 1,
    email: 'a@example.com',
    firstName: 'A',
    lastName: 'B',
    userType: 'staff',
    profileId: 1,
    profileName: 'P',
    permissions: new Set(),
    warehouseScope: 'all',
    assignedWarehouses: [],
    customerId: null,
    customerName: null,
    ...overrides,
  };
}

describe('export-scope security helpers', () => {
  it('injects allowed_warehouse_ids for restricted staff without warehouse_id', () => {
    const scoped = scopeExportFiltersForAuth(
      auth({
        warehouseScope: 'restricted',
        assignedWarehouses: [{ id: 3, name: 'WH3', code: null }],
      }),
      { view: 'all' },
    );
    expect(scoped.allowed_warehouse_ids).toEqual([3]);
  });

  it('rejects out-of-scope warehouse_id', () => {
    expect(() =>
      scopeExportFiltersForAuth(
        auth({
          warehouseScope: 'restricted',
          assignedWarehouses: [{ id: 3, name: 'WH3', code: null }],
        }),
        { warehouse_id: 9 },
      ),
    ).toThrow(AppError);
  });

  it('strips client-supplied allowed_warehouse_ids', () => {
    const scoped = scopeExportFiltersForAuth(auth({ warehouseScope: 'all' }), {
      allowed_warehouse_ids: [99],
      date_from: '2026-01-01',
    });
    expect(scoped.allowed_warehouse_ids).toBeUndefined();
    expect(scoped.export_unrestricted).toBe(true);
    expect(scoped.date_from).toBe('2026-01-01');
  });

  it('validates export storage keys and filenames', () => {
    expect(() => assertSafeExportStorageKey('../../../etc/passwd')).toThrow();
    assertSafeExportStorageKey('exports/job-12/inbounds-report.csv');
    expect(safeExportFilename('report\r\n.csv')).toBe('report_.csv');
  });

  it('enforces export job ownership and redacts foreign jobs in listings', () => {
    const details = {
      requested_by: 2,
      storage_key: 'exports/job-9/inbounds-report.csv',
      filters: { q: 'secret' },
    };
    const owner = auth({ userId: 2, permissions: new Set(['inbounds.export']) });
    expect(() =>
      assertExportJobAccess(owner, 'async_export_inbounds', details),
    ).not.toThrow();

    const other = auth({ userId: 9, permissions: new Set(['inbounds.export']) });
    expect(() =>
      assertExportJobAccess(other, 'async_export_inbounds', details),
    ).toThrow(AppError);

    const redacted = sanitizeJobRunDetailsForAuth(other, 'async_export_inbounds', details);
    expect(redacted.filters).toBeUndefined();
    expect(redacted.storage_key).toBeUndefined();
    expect(redacted.requested_by).toBe(2);
  });

  it('rejects restricted staff with zero assigned warehouses', () => {
    expect(() =>
      scopeExportFiltersForAuth(
        auth({ warehouseScope: 'restricted', assignedWarehouses: [] }),
        { view: 'all' },
      ),
    ).toThrow(AppError);
  });

  it('enforces API key export job ownership separately from sessions', () => {
    const details = { requested_by_api_key: 5, storage_key: 'exports/job-1/x.csv' };
    const keyOwner = auth({
      authType: 'api_key',
      apiKeyId: 5,
      userId: null,
      permissions: new Set(['outbounds.export']),
    });
    expect(() => assertExportJobAccess(keyOwner, 'async_export_outbounds', details)).not.toThrow();

    const otherKey = auth({
      authType: 'api_key',
      apiKeyId: 99,
      userId: null,
      permissions: new Set(['outbounds.export']),
    });
    expect(() => assertExportJobAccess(otherKey, 'async_export_outbounds', details)).toThrow(AppError);

    const sessionUser = auth({ userId: 1, permissions: new Set(['outbounds.export']) });
    expect(() => assertExportJobAccess(sessionUser, 'async_export_outbounds', details)).toThrow(AppError);

    const missingPerm = auth({ userId: 2, permissions: new Set(['account.self']) });
    expect(() => assertExportJobAccess(missingPerm, 'async_export_inbounds', details)).toThrow(AppError);
  });

  it('passes through non-export job names for permission mapping', () => {
    expect(exportPermissionForJobName('nightly_backup')).toBeNull();
    const row = sanitizeJobRunForAuth(auth({ userId: 1 }), {
      jobName: 'nightly_backup',
      details: { filters: { secret: 1 } },
    });
    expect((row.details as { filters: unknown }).filters).toEqual({ secret: 1 });
  });
});