import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AppShellGate } from './app-shell-gate.js';
import { TestAuthProvider } from './auth-ui.js';
import { customerMe, staffMe } from './test/fixtures.js';

function renderGate(options: { me: ReturnType<typeof staffMe> | null; isLoading?: boolean; userType: 'staff' | 'customer' }) {
  render(
    <MemoryRouter initialEntries={['/app']}>
      <Routes>
        <Route path="/login" element={<div>login-page</div>} />
        <Route
          path="/app"
          element={
            <TestAuthProvider me={options.me} isLoading={options.isLoading ?? false}>
              <AppShellGate userType={options.userType}>
                <div>shell-content</div>
              </AppShellGate>
            </TestAuthProvider>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe('AppShellGate', () => {
  it('redirects unauthenticated users to login', async () => {
    renderGate({ me: null, userType: 'staff' });
    expect(await screen.findByText('login-page')).toBeInTheDocument();
  });

  it('redirects customer users away from the staff shell', async () => {
    renderGate({ me: customerMe(), userType: 'staff' });
    expect(await screen.findByText('login-page')).toBeInTheDocument();
  });

  it('renders shell content for authorized staff', () => {
    renderGate({ me: staffMe(), userType: 'staff' });
    expect(screen.getByText('shell-content')).toBeInTheDocument();
  });
});