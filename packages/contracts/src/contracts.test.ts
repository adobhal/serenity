import { describe, expect, it } from 'vitest';
import {
  SEED_PROFILES,
  checkPasswordPolicy,
  formatNightlyCsvRow,
  getLandingPath,
  neutralizeCsvCell,
  validateProfilePermissions,
  validateApiKeyPermissions,
} from './index.js';

describe('@whrep/contracts', () => {
  it('validates all 5 seed profiles without permission or dependency errors', () => {
    expect(SEED_PROFILES).toHaveLength(5);
    for (const profile of SEED_PROFILES) {
      const result = validateProfilePermissions(profile.userType, profile.permissions);
      expect(result.valid, `${profile.name}: ${result.errors.join('; ')}`).toBe(true);
    }
  });

  it('validates API key permissions are catalog-bound and cannot exceed creator grants', () => {
    const ok = validateApiKeyPermissions(['inbounds.export', 'account.self'], ['inbounds.export']);
    expect(ok.valid).toBe(true);

    const escalates = validateApiKeyPermissions(['inbounds.view'], ['inbounds.export']);
    expect(escalates.valid).toBe(false);

    const unknown = validateApiKeyPermissions(['users.manage'], ['not.a.real.permission']);
    expect(unknown.valid).toBe(false);
  });

  it('rejects staff permissions on customer profiles and missing dependencies', () => {
    const crossType = validateProfilePermissions('customer', ['inbounds.view', 'account.self']);
    expect(crossType.valid).toBe(false);

    const missingDep = validateProfilePermissions('staff', ['trucking.manage', 'account.self']);
    expect(missingDep.valid).toBe(false);
    expect(missingDep.errors.some((e) => e.includes('trucking.costs.view'))).toBe(true);
  });

  it('enforces password policy', () => {
    expect(checkPasswordPolicy('short').valid).toBe(false);
    expect(checkPasswordPolicy('123456789012').valid).toBe(false);
    expect(checkPasswordPolicy('password123').valid).toBe(false);
    expect(checkPasswordPolicy('ValidWarehouse#2026').valid).toBe(true);
  });

  it('neutralizes CSV formulas and formats nightly Dropbox rows', () => {
    expect(neutralizeCsvCell('=CMD()')).toBe("'=CMD()");
    expect(neutralizeCsvCell('+1+1')).toBe("'+1+1");
    expect(neutralizeCsvCell('Normal text')).toBe('Normal text');
    expect(formatNightlyCsvRow(['2026-12-23', null, '', 'Quoted "A"'])).toBe(
      '"2026-12-23";"N/A";"N/A";"Quoted ""A"""\r\n',
    );
  });

  it('resolves landing paths from permissions', () => {
    expect(getLandingPath('staff', ['inbounds.view'])).toBe('/inbounds');
    expect(getLandingPath('staff', ['projects.view'])).toBe('/projects');
    expect(getLandingPath('customer', ['portal.inbounds.view'])).toBe('/inbounds');
  });
});
