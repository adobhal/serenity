import React, { Suspense, lazy } from 'react';
import { Button, Form, Input, Layout, Menu, Space, Spin, Tag, message } from 'antd';
import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api } from '@whrep/api-client';
import { PORTAL_PAGE_CATALOG } from '@whrep/contracts';
import {
  AccountPage,
  AppShellGate,
  AuthScreen,
  ForgotPasswordPage,
  NotFoundPage,
  ProtectedRoute,
  TokenPasswordSetupPage,
  WhrepLogo,
  useAuth,
} from '@whrep/ui';

const PortalInboundsList = lazy(() =>
  import('./pages/inbounds.js').then((m) => ({ default: m.PortalInboundsList })),
);
const PortalInboundDetail = lazy(() =>
  import('./pages/inbounds.js').then((m) => ({ default: m.PortalInboundDetail })),
);
const PortalOutboundsList = lazy(() =>
  import('./pages/outbounds.js').then((m) => ({ default: m.PortalOutboundsList })),
);
const PortalOutboundDetail = lazy(() =>
  import('./pages/outbounds.js').then((m) => ({ default: m.PortalOutboundDetail })),
);
const PortalFbaList = lazy(() =>
  import('./pages/fba.js').then((m) => ({ default: m.PortalFbaList })),
);
const PortalFbaDetail = lazy(() =>
  import('./pages/fba.js').then((m) => ({ default: m.PortalFbaDetail })),
);

function PortalLoginPage() {
  const { me, refresh } = useAuth();
  const navigate = useNavigate();
  if (me && me.user.user_type === 'customer') {
    return <Navigate to={me.landing_path} replace />;
  }
  const onFinish = async (values: { email: string; password: string }) => {
    try {
      await api.post('/auth/login', { ...values, app_surface: 'portal' });
      await refresh();
      const session = await api.get<{ landing_path: string }>('/auth/me');
      navigate(session.landing_path || '/inbounds');
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Sign-in failed.');
    }
  };
  return (
    <AuthScreen eyebrow="Customer portal" title="Sign in">
      <Form className="whrep-auth-form" layout="vertical" onFinish={onFinish}>
        <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email' }]}>
          <Input autoComplete="email" size="large" />
        </Form.Item>
        <Form.Item name="password" label="Password" rules={[{ required: true }]}>
          <Input.Password autoComplete="current-password" size="large" />
        </Form.Item>
        <Button type="primary" htmlType="submit" block size="large">
          Sign in
        </Button>
        <div className="whrep-auth-help">
          <Link to="/reset-password">Forgot password?</Link>
        </div>
      </Form>
    </AuthScreen>
  );
}

function PortalShell() {
  const { me, hasPermission, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const navItems = PORTAL_PAGE_CATALOG.filter((p) => p.showInNav && hasPermission(p.permission)).map(
    (p) => ({
      key: p.path,
      label: p.label,
    }),
  );

  const selectedKey = navItems.find((i) => location.pathname.startsWith(i.key))?.key ?? '';

  return (
    <AppShellGate userType="customer">
      {me && (
        <Layout className="whrep-app-shell">
          <Layout.Header className="whrep-topbar">
            <div className="whrep-portal-brand">
              <WhrepLogo height={36} />
              {me.tenant && <Tag>{me.tenant.name}</Tag>}
            </div>
            <Menu
              className="whrep-portal-nav"
              mode="horizontal"
              selectedKeys={selectedKey ? [selectedKey] : []}
              items={navItems}
              onClick={({ key }) => navigate(key)}
            />
            <Space>
              <Button onClick={() => navigate('/account')}>Account</Button>
              <Button type="primary" onClick={() => logout().then(() => navigate('/login'))}>
                Sign out
              </Button>
            </Space>
          </Layout.Header>
          <Layout.Content className="whrep-portal-content whrep-page-stack">
            <Suspense
              fallback={
                <div className="whrep-loading-center">
                  <Spin size="large" />
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </Layout.Content>
        </Layout>
      )}
    </AppShellGate>
  );
}

export function App() {
  const { me } = useAuth();
  return (
    <Routes>
      <Route path="/login" element={<PortalLoginPage />} />
      <Route path="/reset-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password/complete" element={<TokenPasswordSetupPage mode="reset" />} />
      <Route path="/reset-password/:uid/:token" element={<TokenPasswordSetupPage mode="reset" />} />
      <Route path="/accept-invite" element={<TokenPasswordSetupPage mode="invite" />} />
      <Route path="/accept-invite/:uid/:token" element={<TokenPasswordSetupPage mode="invite" />} />

      <Route element={<PortalShell />}>
        <Route path="/" element={<Navigate to={me ? me.landing_path : '/login'} replace />} />
        <Route
          path="/account"
          element={
            <ProtectedRoute permission="account.self" userType="customer">
              <AccountPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/inbounds"
          element={
            <ProtectedRoute permission="portal.inbounds.view" userType="customer">
              <PortalInboundsList />
            </ProtectedRoute>
          }
        />
        <Route
          path="/inbounds/:id"
          element={
            <ProtectedRoute permission="portal.inbounds.view" userType="customer">
              <PortalInboundDetail />
            </ProtectedRoute>
          }
        />
        <Route
          path="/outbounds"
          element={
            <ProtectedRoute permission="portal.outbounds.view" userType="customer">
              <PortalOutboundsList />
            </ProtectedRoute>
          }
        />
        <Route
          path="/outbounds/:id"
          element={
            <ProtectedRoute permission="portal.outbounds.view" userType="customer">
              <PortalOutboundDetail />
            </ProtectedRoute>
          }
        />
        <Route
          path="/fba-removals"
          element={
            <ProtectedRoute permission="portal.fba.view" userType="customer">
              <PortalFbaList />
            </ProtectedRoute>
          }
        />
        <Route
          path="/fba-removals/:id"
          element={
            <ProtectedRoute permission="portal.fba.view" userType="customer">
              <PortalFbaDetail />
            </ProtectedRoute>
          }
        />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}