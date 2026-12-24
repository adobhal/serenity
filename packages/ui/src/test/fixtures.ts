import type { AuthMeResponse } from '@whrep/api-client';

export function staffMe(overrides: Partial<AuthMeResponse> = {}): AuthMeResponse {
  return {
    user: {
      id: 1,
      first_name: 'Staff',
      last_name: 'User',
      full_name: 'Staff User',
      email: 'staff@example.com',
      user_type: 'staff',
    },
    profile: { id: 1, name: 'Operations Admin' },
    permissions: ['inbounds.view', 'account.self'],
    warehouse_scope: 'all',
    assigned_warehouses: [],
    tenant: null,
    landing_path: '/inbounds',
    csrf_token: 'csrf-test-token',
    ...overrides,
  };
}

export function customerMe(overrides: Partial<AuthMeResponse> = {}): AuthMeResponse {
  return {
    user: {
      id: 2,
      first_name: 'Portal',
      last_name: 'User',
      full_name: 'Portal User',
      email: 'portal@example.com',
      user_type: 'customer',
    },
    profile: { id: 5, name: 'Customer Viewer' },
    permissions: ['portal.inbounds.view', 'account.self'],
    warehouse_scope: 'all',
    assigned_warehouses: [],
    tenant: { id: 100, name: 'Acme Co' },
    landing_path: '/inbounds',
    csrf_token: 'csrf-test-token',
    ...overrides,
  };
}