import { describe, expect, it } from 'vitest';
import {
  OPS_SUMMARY_TILE_HREFS,
  STAFF_OPS_SUMMARY_LIST_PATHS,
  shouldShowStaffOpsSummary,
  parseOpsSummaryHref,
  validateOpsSummaryHref,
} from './operations-summary.js';

describe('operations summary navigation contract', () => {
  it('shows KPI strip only on staff list index routes', () => {
    for (const path of STAFF_OPS_SUMMARY_LIST_PATHS) {
      expect(shouldShowStaffOpsSummary(path)).toBe(true);
    }
    expect(shouldShowStaffOpsSummary('/inbounds/view/1')).toBe(false);
    expect(shouldShowStaffOpsSummary('/projects/edit/2')).toBe(false);
    expect(shouldShowStaffOpsSummary('/customers')).toBe(false);
  });

  it('validates all API snapshot drill-down hrefs against list query params', () => {
    for (const href of Object.values(OPS_SUMMARY_TILE_HREFS)) {
      expect(validateOpsSummaryHref(href)).toEqual([]);
    }
  });

  it('rejects snapshot hrefs with unknown query keys', () => {
    expect(validateOpsSummaryHref('/trucking?sent_to_bill=false&unknown=1').length).toBeGreaterThan(0);
  });

  it('returns null for non-list paths', () => {
    expect(parseOpsSummaryHref('/unknown?x=1')).toBeNull();
  });
});