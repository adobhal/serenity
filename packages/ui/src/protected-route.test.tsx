import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ProtectedRoute, TestAuthProvider } from './auth-ui.js';
import { customerMe, staffMe } from './test/fixtures.js';

function renderProtected(options: {
  me: ReturnType<typeof staffMe> | null;
  isLoading?: boolean;
  permissions?: string[];
}) {
  render(
    <MemoryRouter initialEntries={['/protected']}>
      <Routes>
        <Route path="/login" element={<div>login-page</div>} />
        <Route
          path="/protected"
          element={
            <TestAuthProvider me={options.me} isLoading={options.isLoading ?? false} permissions={options.permissions}>
              <ProtectedRoute permission="inbounds.view" userType="staff">
                <div>protected-content</div>
              </ProtectedRoute>
            </TestAuthProvider>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ProtectedRoute', () => {
  it('shows a spinner while auth is loading', () => {
    renderProtected({ me: null, isLoading: true });
    expect(document.querySelector('.ant-spin')).toBeTruthy();
    expect(screen.queryByText('protected-content')).toBeNull();
  });

  it('redirects signed-out users to login', async () => {
    renderProtected({ me: null, isLoading: false });
    expect(await screen.findByText('login-page')).toBeInTheDocument();
  });

  it('shows forbidden when permission is missing', () => {
    renderProtected({ me: staffMe(), permissions: ['account.self'] });
    expect(screen.getAllByText(/access denied/i).length).toBeGreaterThan(0);
  });

  it('renders children for authorized staff', () => {
    renderProtected({ me: staffMe(), permissions: ['inbounds.view', 'account.self'] });
    expect(screen.getByText('protected-content')).toBeInTheDocument();
  });

  it('forbids customer users on staff routes', () => {
    renderProtected({ me: customerMe(), permissions: ['portal.inbounds.view'] });
    expect(screen.getAllByText(/access denied/i).length).toBeGreaterThan(0);
  });

  it('allows access when anyPermissions matches one held permission', () => {
    render(
      <MemoryRouter initialEntries={['/jobs']}>
        <Routes>
          <Route
            path="/jobs"
            element={
              <TestAuthProvider me={staffMe()} isLoading={false} permissions={['inbounds.export']}>
                <ProtectedRoute
                  permission="audit.view"
                  anyPermissions={['audit.view', 'inbounds.export']}
                  userType="staff"
                >
                  <div>jobs-content</div>
                </ProtectedRoute>
              </TestAuthProvider>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText('jobs-content')).toBeInTheDocument();
  });
});