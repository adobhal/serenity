import React from 'react';
import { Spin } from 'antd';
import { Navigate } from 'react-router-dom';
import { useAuth } from './auth-ui.js';
import { resolveAppShellGate } from './shell-gate.js';

export function AppShellGate({
  userType,
  children,
}: {
  userType: 'staff' | 'customer';
  children: React.ReactNode;
}) {
  const { me, isLoading } = useAuth();
  const state = resolveAppShellGate(isLoading, me, userType);

  if (state === 'loading') {
    return (
      <div className="whrep-app-shell whrep-loading-center">
        <Spin size="large" />
      </div>
    );
  }
  if (state !== 'ready') {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}
