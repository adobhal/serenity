import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AppShellGate, TestAuthProvider } from '@whrep/ui';
import type { AuthMeResponse } from '@whrep/api-client';

const customerSession: AuthMeResponse = {
  user: {
    id: 42,
    first_name: 'Alex',
    last_name: 'Rivera',
    full_name: 'Alex Rivera',
    email: 'portal.apex@example.com',
    user_type: 'customer',
  },
  profile: { id: 5, name: 'Customer Viewer' },
  permissions: ['account.self', 'portal.inbounds.view', 'portal.outbounds.view', 'portal.fba.view'],
  warehouse_scope: 'all',
  assigned_warehouses: [],
  tenant: { id: 1, name: 'Apex Athletics LLC' },
  landing_path: '/inbounds',
  csrf_token: null,
};

const staffSession: AuthMeResponse = {
  ...customerSession,
  user: { ...customerSession.user, id: 1, email: 'admin@warehouserepublic.com', user_type: 'staff' },
  tenant: null,
};

describe('customer portal shell integration', () => {
  it('redirects unauthenticated visitors to /login before mounting portal chrome', async () => {
    render(
      <MemoryRouter initialEntries={['/inbounds']}>
        <Routes>
          <Route path="/login" element={<div>portal-login</div>} />
          <Route
            path="/inbounds"
            element={
              <TestAuthProvider me={null}>
                <AppShellGate userType="customer">
                  <div>Portal Inbounds</div>
                </AppShellGate>
              </TestAuthProvider>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('portal-login')).toBeInTheDocument();
  });

  it('blocks staff sessions from rendering customer portal shell', async () => {
    render(
      <MemoryRouter initialEntries={['/inbounds']}>
        <Routes>
          <Route path="/login" element={<div>portal-login</div>} />
          <Route
            path="/inbounds"
            element={
              <TestAuthProvider me={staffSession}>
                <AppShellGate userType="customer">
                  <div>Portal Inbounds</div>
                </AppShellGate>
              </TestAuthProvider>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('portal-login')).toBeInTheDocument();
  });

  it('renders portal content for authenticated customer sessions', () => {
    render(
      <MemoryRouter initialEntries={['/inbounds']}>
        <Routes>
          <Route
            path="/inbounds"
            element={
              <TestAuthProvider me={customerSession}>
                <AppShellGate userType="customer">
                  <div>Portal Inbounds</div>
                </AppShellGate>
              </TestAuthProvider>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText('Portal Inbounds')).toBeInTheDocument();
  });
});