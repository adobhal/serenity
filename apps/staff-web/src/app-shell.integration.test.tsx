import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AppShellGate, TestAuthProvider } from '@whrep/ui';
import type { AuthMeResponse } from '@whrep/api-client';

const staffSession: AuthMeResponse = {
  user: {
    id: 1,
    first_name: 'Staff',
    last_name: 'User',
    full_name: 'Staff User',
    email: 'staff@example.com',
    user_type: 'staff',
  },
  profile: { id: 1, name: 'Operations Admin' },
  permissions: ['inbounds.view'],
  warehouse_scope: 'all',
  assigned_warehouses: [],
  tenant: null,
  landing_path: '/inbounds',
  csrf_token: null,
};

describe('staff shell integration', () => {
  it('redirects signed-out users before rendering app chrome', async () => {
    render(
      <MemoryRouter initialEntries={['/inbounds']}>
        <Routes>
          <Route path="/login" element={<div>login-page</div>} />
          <Route
            path="/inbounds"
            element={
              <TestAuthProvider me={null}>
                <AppShellGate userType="staff">
                  <div>Inbounds shell</div>
                </AppShellGate>
              </TestAuthProvider>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('login-page')).toBeInTheDocument();
  });

  it('renders in-app content for staff sessions', () => {
    render(
      <MemoryRouter initialEntries={['/inbounds']}>
        <Routes>
          <Route
            path="/inbounds"
            element={
              <TestAuthProvider me={staffSession}>
                <AppShellGate userType="staff">
                  <div>Inbounds shell</div>
                </AppShellGate>
              </TestAuthProvider>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText('Inbounds shell')).toBeInTheDocument();
  });
});