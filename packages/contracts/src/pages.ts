import type { UserType } from './constants.js';
import type { PermissionCode } from './permissions.js';

export interface PageCatalogEntry {
  key: string;
  label: string;
  path: string;
  permission: PermissionCode;
  anyPermissions?: readonly PermissionCode[];
  showInNav?: boolean;
  navGroup?: string;
}

export const STAFF_PAGE_CATALOG: readonly PageCatalogEntry[] = [
  { key: 'inbounds', label: 'Inbounds', path: '/inbounds', permission: 'inbounds.view', showInNav: true, navGroup: 'Operations' },
  { key: 'outbounds', label: 'Outbounds', path: '/outbounds', permission: 'outbounds.view', showInNav: true, navGroup: 'Operations' },
  { key: 'fba-removals', label: 'FBA Removals', path: '/fba-removals', permission: 'fba.view', showInNav: true, navGroup: 'Operations' },
  { key: 'projects', label: 'Projects', path: '/projects', permission: 'projects.view', showInNav: true, navGroup: 'Billing' },
  { key: 'trucking', label: 'Trucking', path: '/trucking', permission: 'trucking.view', showInNav: true, navGroup: 'Billing' },
  { key: 'invoices', label: 'Invoices', path: '/invoices', permission: 'invoices.view', showInNav: true, navGroup: 'Billing' },
  { key: 'extensiv-charges', label: 'Extensiv Charges', path: '/extensiv/charges', permission: 'extensiv.export', showInNav: true, navGroup: 'Billing' },
  { key: 'billing-codes', label: 'Billing Codes & Events', path: '/billing/events', permission: 'billing.events.view', showInNav: true, navGroup: 'Billing' },
  { key: 'reports', label: 'Reports', path: '/reports', permission: 'reports.view', showInNav: true, navGroup: 'Reporting' },
  { key: 'customers', label: 'Customers', path: '/customers', permission: 'customers.view', showInNav: true, navGroup: 'Master Data' },
  { key: 'warehouses', label: 'Warehouses', path: '/warehouses', permission: 'warehouses.view', showInNav: true, navGroup: 'Master Data' },
  { key: 'prospect-form', label: 'Prospect Form', path: '/prospect-form', permission: 'prospects.submit', showInNav: true, navGroup: 'Prospects' },
  { key: 'prospects', label: 'Prospects', path: '/prospects', permission: 'prospects.view', showInNav: true, navGroup: 'Prospects' },
  { key: 'users', label: 'Users', path: '/users', permission: 'users.view', showInNav: true, navGroup: 'Access' },
  { key: 'profiles', label: 'Profiles', path: '/access/profiles', permission: 'access.profiles.view', showInNav: true, navGroup: 'Access' },
  { key: 'api-keys', label: 'API Keys', path: '/access/api-keys', permission: 'api_keys.manage', showInNav: true, navGroup: 'Access' },
  {
    key: 'jobs-health',
    label: 'Jobs & Integrations',
    path: '/access/jobs',
    permission: 'audit.view',
    anyPermissions: ['audit.view', 'inbounds.export', 'outbounds.export', 'extensiv.export'],
    showInNav: true,
    navGroup: 'Access',
  },
  { key: 'audit', label: 'Audit Log', path: '/access/audit', permission: 'audit.view', showInNav: true, navGroup: 'Access' },
  { key: 'account', label: 'Account', path: '/account', permission: 'account.self', showInNav: false },
];

export const PORTAL_PAGE_CATALOG: readonly PageCatalogEntry[] = [
  { key: 'portal-inbounds', label: 'Inbounds', path: '/inbounds', permission: 'portal.inbounds.view', showInNav: true },
  { key: 'portal-outbounds', label: 'Outbounds', path: '/outbounds', permission: 'portal.outbounds.view', showInNav: true },
  { key: 'portal-fba', label: 'FBA Removals', path: '/fba-removals', permission: 'portal.fba.view', showInNav: true },
  { key: 'account', label: 'Account', path: '/account', permission: 'account.self', showInNav: false },
];

export function canAccessPageEntry(
  entry: PageCatalogEntry,
  hasPerm: (permission: PermissionCode) => boolean,
): boolean {
  if (entry.anyPermissions && entry.anyPermissions.length > 0) {
    return entry.anyPermissions.some((p) => hasPerm(p));
  }
  return hasPerm(entry.permission);
}

export function getLandingPath(userType: UserType, permissions: readonly string[]): string {
  const permSet = new Set(permissions);
  const catalog = userType === 'staff' ? STAFF_PAGE_CATALOG : PORTAL_PAGE_CATALOG;
  if (userType === 'staff' && permSet.has('inbounds.view')) {
    return '/inbounds';
  }
  if (userType === 'customer' && permSet.has('portal.inbounds.view')) {
    return '/inbounds';
  }
  const firstAllowed = catalog.find(
    (entry) => entry.showInNav && canAccessPageEntry(entry, (p) => permSet.has(p)),
  );
  return firstAllowed ? firstAllowed.path : '/account';
}
