/**
 * Staff ops snapshot strip + API drill-down links must stay aligned with list-page query params.
 */
export const STAFF_OPS_SUMMARY_LIST_PATHS = [
  '/inbounds',
  '/outbounds',
  '/fba-removals',
  '/projects',
  '/trucking',
  '/invoices',
] as const;

export type StaffOpsSummaryListPath = (typeof STAFF_OPS_SUMMARY_LIST_PATHS)[number];

/** Query keys each list page reads (staff-web). Used to validate API `href` values. */
export const OPS_SUMMARY_LIST_QUERY_KEYS: Record<StaffOpsSummaryListPath, readonly string[]> = {
  '/inbounds': ['view', 'warehouse_id', 'date_from', 'date_to', 'q', 'page'],
  '/outbounds': ['status', 'warehouse_id', 'q', 'page'],
  '/fba-removals': ['status', 'warehouse_id', 'q', 'page'],
  '/projects': ['warehouse_id', 'sent_to_bill', 'q', 'page'],
  '/trucking': ['warehouse_id', 'sent_to_bill', 'q', 'page'],
  '/invoices': ['warehouse_id', 'q', 'page'],
};

export function shouldShowStaffOpsSummary(pathname: string): pathname is StaffOpsSummaryListPath {
  return (STAFF_OPS_SUMMARY_LIST_PATHS as readonly string[]).includes(pathname);
}

export interface ParsedOpsSummaryHref {
  path: StaffOpsSummaryListPath;
  params: Record<string, string>;
}

export function parseOpsSummaryHref(href: string): ParsedOpsSummaryHref | null {
  const url = new URL(href, 'https://ops.local');
  const path = url.pathname as StaffOpsSummaryListPath;
  if (!(STAFF_OPS_SUMMARY_LIST_PATHS as readonly string[]).includes(path)) {
    return null;
  }
  const params: Record<string, string> = {};
  url.searchParams.forEach((value: string, key: string) => {
    params[key] = value;
  });
  return { path, params };
}

/** Ensures snapshot tile links only use query keys the target list understands. */
/** Canonical drill-down URLs returned by GET /operations/summary */
export const OPS_SUMMARY_TILE_HREFS = {
  open_inbounds_today: '/inbounds?view=today',
  pending_outbound_pallets: '/outbounds?status=Pending',
  open_fba_removals: '/fba-removals?status=Open',
  unbilled_projects: '/projects?sent_to_bill=false',
  unbilled_trucking: '/trucking?sent_to_bill=false',
} as const;

export function validateOpsSummaryHref(href: string): string[] {
  const parsed = parseOpsSummaryHref(href);
  if (!parsed) return [`Unknown list path in href: ${href}`];
  const allowed = OPS_SUMMARY_LIST_QUERY_KEYS[parsed.path];
  const errors: string[] = [];
  for (const key of Object.keys(parsed.params)) {
    if (!allowed.includes(key)) {
      errors.push(`List ${parsed.path} does not read query param "${key}" (href: ${href})`);
    }
  }
  return errors;
}