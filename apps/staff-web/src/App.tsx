import React, { Suspense, lazy } from 'react';
import {
  AuditOutlined,
  BankOutlined,
  ContainerOutlined,
  DashboardOutlined,
  FileTextOutlined,
  InboxOutlined,
  KeyOutlined,
  LogoutOutlined,
  MenuOutlined,
  ProjectOutlined,
  SafetyOutlined,
  SendOutlined,
  ShopOutlined,
  TeamOutlined,
  TruckOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { Avatar, Button, Divider, Dropdown, Form, Input, Layout, Menu, Spin, Tag, message } from 'antd';
import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api } from '@whrep/api-client';
import { STAFF_PAGE_CATALOG, canAccessPageEntry, shouldShowStaffOpsSummary } from '@whrep/contracts';
import {
  AccountPage,
  AuthScreen,
  ForgotPasswordPage,
  GoogleStaffSignIn,
  NotFoundPage,
  AppShellGate,
  OperationalSummaryStrip,
  WhrepLogo,
  ProtectedRoute,
  TokenPasswordSetupPage,
  useAuth,
} from '@whrep/ui';

// Route-level code-split feature modules
const InboundsListPage = lazy(() => import('./pages/operations/inbounds.js').then((m) => ({ default: m.InboundsListPage })));
const InboundFormPage = lazy(() => import('./pages/operations/inbounds.js').then((m) => ({ default: m.InboundFormPage })));
const InboundViewPage = lazy(() => import('./pages/operations/inbounds.js').then((m) => ({ default: m.InboundViewPage })));

const OutboundsListPage = lazy(() => import('./pages/operations/outbounds.js').then((m) => ({ default: m.OutboundsListPage })));
const OutboundFormPage = lazy(() => import('./pages/operations/outbounds.js').then((m) => ({ default: m.OutboundFormPage })));
const OutboundViewPage = lazy(() => import('./pages/operations/outbounds.js').then((m) => ({ default: m.OutboundViewPage })));

const FbaListPage = lazy(() => import('./pages/operations/fba.js').then((m) => ({ default: m.FbaListPage })));
const FbaFormPage = lazy(() => import('./pages/operations/fba.js').then((m) => ({ default: m.FbaFormPage })));
const FbaViewPage = lazy(() => import('./pages/operations/fba.js').then((m) => ({ default: m.FbaViewPage })));
const FbaReceiptCreatePage = lazy(() => import('./pages/operations/fba.js').then((m) => ({ default: m.FbaReceiptCreatePage })));

const ProjectsListPage = lazy(() => import('./pages/billing/projects.js').then((m) => ({ default: m.ProjectsListPage })));
const ProjectFormPage = lazy(() => import('./pages/billing/projects.js').then((m) => ({ default: m.ProjectFormPage })));
const ProjectViewPage = lazy(() => import('./pages/billing/projects.js').then((m) => ({ default: m.ProjectViewPage })));

const TruckingListPage = lazy(() => import('./pages/billing/trucking.js').then((m) => ({ default: m.TruckingListPage })));
const TruckingFormPage = lazy(() => import('./pages/billing/trucking.js').then((m) => ({ default: m.TruckingFormPage })));
const TruckingViewPage = lazy(() => import('./pages/billing/trucking.js').then((m) => ({ default: m.TruckingViewPage })));

const InvoicesListPage = lazy(() => import('./pages/billing/invoices.js').then((m) => ({ default: m.InvoicesListPage })));
const InvoiceComposePage = lazy(() => import('./pages/billing/invoices.js').then((m) => ({ default: m.InvoiceComposePage })));
const InvoiceViewPage = lazy(() => import('./pages/billing/invoices.js').then((m) => ({ default: m.InvoiceViewPage })));

const ExtensivChargesPage = lazy(() => import('./pages/billing/extensiv.js').then((m) => ({ default: m.ExtensivChargesPage })));
const WmsBillingEventsPage = lazy(() => import('./pages/billing/wms-billing.js').then((m) => ({ default: m.WmsBillingEventsPage })));

const WarehousesListPage = lazy(() => import('./pages/admin/warehouses.js').then((m) => ({ default: m.WarehousesListPage })));
const WarehouseFormPage = lazy(() => import('./pages/admin/warehouses.js').then((m) => ({ default: m.WarehouseFormPage })));

const CustomersListPage = lazy(() => import('./pages/admin/customers.js').then((m) => ({ default: m.CustomersListPage })));
const CustomerFormPage = lazy(() => import('./pages/admin/customers.js').then((m) => ({ default: m.CustomerFormPage })));
const CustomerViewPage = lazy(() => import('./pages/admin/customers.js').then((m) => ({ default: m.CustomerViewPage })));

const UsersListPage = lazy(() => import('./pages/admin/users-profiles.js').then((m) => ({ default: m.UsersListPage })));
const UserFormPage = lazy(() => import('./pages/admin/users-profiles.js').then((m) => ({ default: m.UserFormPage })));
const ProfilesListPage = lazy(() => import('./pages/admin/users-profiles.js').then((m) => ({ default: m.ProfilesListPage })));
const ProfileEditPage = lazy(() => import('./pages/admin/users-profiles.js').then((m) => ({ default: m.ProfileEditPage })));

const JobsHealthPage = lazy(() => import('./pages/admin/jobs-keys-audit.js').then((m) => ({ default: m.JobsHealthPage })));
const ApiKeysPage = lazy(() => import('./pages/admin/jobs-keys-audit.js').then((m) => ({ default: m.ApiKeysPage })));
const AuditLogPage = lazy(() => import('./pages/admin/jobs-keys-audit.js').then((m) => ({ default: m.AuditLogPage })));

const ReportsPage = lazy(() => import('./pages/admin/reports-prospects.js').then((m) => ({ default: m.ReportsPage })));
const ProspectFormPage = lazy(() => import('./pages/admin/reports-prospects.js').then((m) => ({ default: m.ProspectFormPage })));
const ProspectsListPage = lazy(() => import('./pages/admin/reports-prospects.js').then((m) => ({ default: m.ProspectsListPage })));
const ProspectViewPage = lazy(() => import('./pages/admin/reports-prospects.js').then((m) => ({ default: m.ProspectViewPage })));

function StaffLoginPage() {
  const { me, refresh } = useAuth();
  const navigate = useNavigate();

  if (me && me.user.user_type === 'staff') {
    return <Navigate to={me.landing_path} replace />;
  }

  const onFinish = async (values: { email: string; password: string }) => {
    try {
      await api.post('/auth/login', { ...values, app_surface: 'staff' });
      await refresh();
      navigate('/');
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Sign-in failed.');
    }
  };

  return (
    <AuthScreen eyebrow="Operations platform" title="Staff sign in">
      <Form className="whrep-auth-form" layout="vertical" onFinish={onFinish}>
        <Form.Item name="email" label="Work email" rules={[{ required: true, type: 'email' }]}>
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
      <Divider plain>or</Divider>
      <GoogleStaffSignIn
        clientId={import.meta.env.VITE_GOOGLE_CLIENT_ID}
        hostedDomain={import.meta.env.VITE_GOOGLE_ALLOWED_DOMAIN || 'warehouserepublic.com'}
        onSuccess={async () => {
          await refresh();
          navigate('/');
        }}
        onError={(msg) => message.error(msg)}
      />
    </AuthScreen>
  );
}

const NAV_ICONS: Record<string, React.ReactNode> = {
  '/inbounds': <InboxOutlined />,
  '/outbounds': <SendOutlined />,
  '/fba-removals': <ContainerOutlined />,
  '/projects': <ProjectOutlined />,
  '/trucking': <TruckOutlined />,
  '/invoices': <FileTextOutlined />,
  '/extensiv/charges': <DashboardOutlined />,
  '/billing/events': <BankOutlined />,
  '/reports': <FileTextOutlined />,
  '/customers': <ShopOutlined />,
  '/warehouses': <BankOutlined />,
  '/prospect-form': <FileTextOutlined />,
  '/prospects': <TeamOutlined />,
  '/users': <UserOutlined />,
  '/access/profiles': <SafetyOutlined />,
  '/access/api-keys': <KeyOutlined />,
  '/access/jobs': <DashboardOutlined />,
  '/access/audit': <AuditOutlined />,
};

function StaffShell() {
  const { me, hasPermission, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = React.useState(
    () => typeof window !== 'undefined' && window.innerWidth < 992,
  );

  const groupedNav = React.useMemo(() => {
    const groups = new Map<string, Array<{ key: string; icon: React.ReactNode; label: string }>>();
    for (const entry of STAFF_PAGE_CATALOG) {
      if (!entry.showInNav || !canAccessPageEntry(entry, hasPermission)) continue;
      const gName = entry.navGroup ?? 'General';
      const arr = groups.get(gName) ?? [];
      arr.push({ key: entry.path, icon: NAV_ICONS[entry.path], label: entry.label });
      groups.set(gName, arr);
    }
    return Array.from(groups.entries()).map(([group, children]) => ({
      type: 'group' as const,
      label: group,
      children,
    }));
  }, [hasPermission]);

  const currentPage =
    STAFF_PAGE_CATALOG.find((p) => location.pathname === p.path || location.pathname.startsWith(`${p.path}/`)) ??
    STAFF_PAGE_CATALOG.find((p) => p.showInNav && location.pathname.startsWith(p.path));

  const selectedKey = currentPage?.showInNav
    ? currentPage.path
    : STAFF_PAGE_CATALOG.find((p) => p.showInNav && location.pathname.startsWith(p.path))?.path ?? '';

  const initials = (me?.user.full_name ?? 'WR')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

  return (
    <AppShellGate userType="staff">
    {me && (
    <Layout className="whrep-app-shell">
      <Layout.Sider
        width={248}
        theme="dark"
        className="whrep-staff-sider"
        collapsible
        collapsed={collapsed}
        onCollapse={setCollapsed}
        breakpoint="lg"
        collapsedWidth={0}
        onBreakpoint={(broken) => setCollapsed(broken)}
        trigger={null}
      >
        <div className="whrep-staff-sider-brand">
          <WhrepLogo height={32} variant="onDark" />
        </div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={selectedKey ? [selectedKey] : []}
          items={groupedNav}
          onClick={({ key }) => {
            navigate(key);
            if (window.innerWidth < 992) setCollapsed(true);
          }}
        />
      </Layout.Sider>
      <Layout>
        <Layout.Header className="whrep-topbar whrep-topbar--sticky-blur">
          <div className="whrep-header-left">
            <Button
              className="whrep-nav-toggle"
              type="text"
              icon={<MenuOutlined />}
              aria-label="Open navigation"
              onClick={() => setCollapsed((v) => !v)}
            />
            <h1 className="whrep-page-title">{currentPage?.label ?? 'Operations'}</h1>
            {me?.warehouse_scope === 'restricted' && (
              <Tag color="gold">{me.assigned_warehouses.map((w) => w.name).join(', ')}</Tag>
            )}
          </div>
          <div className="whrep-header-right">
            <Dropdown
              trigger={['click']}
              menu={{
                items: [
                  { key: 'account', icon: <UserOutlined />, label: 'Account', onClick: () => navigate('/account') },
                  {
                    key: 'logout',
                    icon: <LogoutOutlined />,
                    label: 'Sign out',
                    onClick: () => logout().then(() => navigate('/login')),
                  },
                ],
              }}
            >
              <span className="whrep-user-chip" role="button" tabIndex={0}>
                <Avatar size={32}>
                  {initials}
                </Avatar>
                <span className="whrep-user-meta">
                  <strong>{me?.user.full_name}</strong>
                  <span>{me?.user.email}</span>
                </span>
              </span>
            </Dropdown>
          </div>
        </Layout.Header>
        <Layout.Content className="whrep-app-content whrep-page-stack">
          {shouldShowStaffOpsSummary(location.pathname) && <OperationalSummaryStrip />}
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
    </Layout>
    )}
    </AppShellGate>
  );
}

export function App() {
  const { me } = useAuth();
  return (
    <Routes>
      <Route path="/login" element={<StaffLoginPage />} />
      <Route path="/reset-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password/complete" element={<TokenPasswordSetupPage mode="reset" />} />
      <Route path="/accept-invite" element={<TokenPasswordSetupPage mode="invite" />} />

      <Route element={<StaffShell />}>
        <Route path="/" element={<Navigate to={me ? me.landing_path : '/login'} replace />} />
        <Route path="/account" element={<ProtectedRoute permission="account.self" userType="staff"><AccountPage /></ProtectedRoute>} />

        {/* Inbounds */}
        <Route path="/inbounds" element={<ProtectedRoute permission="inbounds.view" userType="staff"><InboundsListPage /></ProtectedRoute>} />
        <Route path="/inbounds/create" element={<ProtectedRoute permission="inbounds.create" userType="staff"><InboundFormPage mode="create" /></ProtectedRoute>} />
        <Route path="/inbounds/edit/:id" element={<ProtectedRoute permission="inbounds.edit" userType="staff"><InboundFormPage mode="edit" /></ProtectedRoute>} />
        <Route path="/inbounds/view/:id" element={<ProtectedRoute permission="inbounds.view" userType="staff"><InboundViewPage /></ProtectedRoute>} />

        {/* Outbounds */}
        <Route path="/outbounds" element={<ProtectedRoute permission="outbounds.view" userType="staff"><OutboundsListPage /></ProtectedRoute>} />
        <Route path="/outbounds/create" element={<ProtectedRoute permission="outbounds.create" userType="staff"><OutboundFormPage mode="create" /></ProtectedRoute>} />
        <Route path="/outbounds/edit/:id" element={<ProtectedRoute permission="outbounds.edit" userType="staff"><OutboundFormPage mode="edit" /></ProtectedRoute>} />
        <Route path="/outbounds/view/:id" element={<ProtectedRoute permission="outbounds.view" userType="staff"><OutboundViewPage /></ProtectedRoute>} />

        {/* FBA Removals */}
        <Route path="/fba-removals" element={<ProtectedRoute permission="fba.view" userType="staff"><FbaListPage /></ProtectedRoute>} />
        <Route path="/fba-removals/create" element={<ProtectedRoute permission="fba.create" userType="staff"><FbaFormPage mode="create" /></ProtectedRoute>} />
        <Route path="/fba-removals/edit/:id" element={<ProtectedRoute permission="fba.edit" userType="staff"><FbaFormPage mode="edit" /></ProtectedRoute>} />
        <Route path="/fba-removals/view/:id" element={<ProtectedRoute permission="fba.view" userType="staff"><FbaViewPage /></ProtectedRoute>} />
        <Route path="/fba-removals/receipts/create" element={<ProtectedRoute permission="fba.receipts.manage" userType="staff"><FbaReceiptCreatePage /></ProtectedRoute>} />
        <Route path="/fba-removals/edit/:removalId/receipts/:id" element={<ProtectedRoute permission="fba.receipts.manage" userType="staff"><FbaReceiptCreatePage /></ProtectedRoute>} />

        {/* Billing: Projects, Trucking, Invoices, Extensiv, WMS Events */}
        <Route path="/projects" element={<ProtectedRoute permission="projects.view" userType="staff"><ProjectsListPage /></ProtectedRoute>} />
        <Route path="/projects/create" element={<ProtectedRoute permission="projects.manage" userType="staff"><ProjectFormPage mode="create" /></ProtectedRoute>} />
        <Route path="/projects/edit/:id" element={<ProtectedRoute permission="projects.manage" userType="staff"><ProjectFormPage mode="edit" /></ProtectedRoute>} />
        <Route path="/projects/view/:id" element={<ProtectedRoute permission="projects.view" userType="staff"><ProjectViewPage /></ProtectedRoute>} />

        <Route path="/trucking" element={<ProtectedRoute permission="trucking.view" userType="staff"><TruckingListPage /></ProtectedRoute>} />
        <Route path="/trucking/create" element={<ProtectedRoute permission="trucking.manage" userType="staff"><TruckingFormPage mode="create" /></ProtectedRoute>} />
        <Route path="/trucking/edit/:id" element={<ProtectedRoute permission="trucking.manage" userType="staff"><TruckingFormPage mode="edit" /></ProtectedRoute>} />
        <Route path="/trucking/view/:id" element={<ProtectedRoute permission="trucking.view" userType="staff"><TruckingViewPage /></ProtectedRoute>} />

        <Route path="/invoices" element={<ProtectedRoute permission="invoices.view" userType="staff"><InvoicesListPage /></ProtectedRoute>} />
        <Route path="/invoices/create" element={<ProtectedRoute permission="invoices.manage" userType="staff"><InvoiceComposePage /></ProtectedRoute>} />
        <Route path="/invoices/edit/:id" element={<ProtectedRoute permission="invoices.manage" userType="staff"><InvoiceComposePage /></ProtectedRoute>} />
        <Route path="/invoices/view/:id" element={<ProtectedRoute permission="invoices.view" userType="staff"><InvoiceViewPage /></ProtectedRoute>} />

        <Route path="/extensiv/charges" element={<ProtectedRoute permission="extensiv.export" userType="staff"><ExtensivChargesPage /></ProtectedRoute>} />
        <Route path="/billing/events" element={<ProtectedRoute permission="billing.events.view" userType="staff"><WmsBillingEventsPage /></ProtectedRoute>} />

        {/* Master Data: Customers & Dynamic Warehouses */}
        <Route path="/customers" element={<ProtectedRoute permission="customers.view" userType="staff"><CustomersListPage /></ProtectedRoute>} />
        <Route path="/customers/create" element={<ProtectedRoute permission="customers.manage" userType="staff"><CustomerFormPage mode="create" /></ProtectedRoute>} />
        <Route path="/customers/edit/:id" element={<ProtectedRoute permission="customers.manage" userType="staff"><CustomerFormPage mode="edit" /></ProtectedRoute>} />
        <Route path="/customers/view/:id" element={<ProtectedRoute permission="customers.view" userType="staff"><CustomerViewPage /></ProtectedRoute>} />

        <Route path="/warehouses" element={<ProtectedRoute permission="warehouses.view" userType="staff"><WarehousesListPage /></ProtectedRoute>} />
        <Route path="/warehouses/create" element={<ProtectedRoute permission="warehouses.manage" userType="staff"><WarehouseFormPage mode="create" /></ProtectedRoute>} />
        <Route path="/warehouses/edit/:id" element={<ProtectedRoute permission="warehouses.manage" userType="staff"><WarehouseFormPage mode="edit" /></ProtectedRoute>} />

        {/* Access: Users, Profiles, Audit */}
        <Route path="/users" element={<ProtectedRoute permission="users.view" userType="staff"><UsersListPage /></ProtectedRoute>} />
        <Route path="/users/create" element={<ProtectedRoute permission="users.manage" userType="staff"><UserFormPage mode="create" /></ProtectedRoute>} />
        <Route path="/users/edit/:id" element={<ProtectedRoute permission="users.manage" userType="staff"><UserFormPage mode="edit" /></ProtectedRoute>} />
        <Route path="/access/profiles" element={<ProtectedRoute permission="access.profiles.view" userType="staff"><ProfilesListPage /></ProtectedRoute>} />
        <Route path="/access/profiles/:id" element={<ProtectedRoute permission="access.profiles.manage" userType="staff"><ProfileEditPage /></ProtectedRoute>} />
        <Route path="/access/api-keys" element={<ProtectedRoute permission="api_keys.manage" userType="staff"><ApiKeysPage /></ProtectedRoute>} />
        <Route
          path="/access/jobs"
          element={
            <ProtectedRoute
              permission="audit.view"
              anyPermissions={['audit.view', 'inbounds.export', 'outbounds.export', 'extensiv.export']}
              userType="staff"
            >
              <JobsHealthPage />
            </ProtectedRoute>
          }
        />
        <Route path="/access/audit" element={<ProtectedRoute permission="audit.view" userType="staff"><AuditLogPage /></ProtectedRoute>} />

        {/* Reports & Prospects */}
        <Route path="/reports" element={<ProtectedRoute permission="reports.view" userType="staff"><ReportsPage /></ProtectedRoute>} />
        <Route path="/prospect-form" element={<ProtectedRoute permission="prospects.submit" userType="staff"><ProspectFormPage /></ProtectedRoute>} />
        <Route path="/prospects" element={<ProtectedRoute permission="prospects.view" userType="staff"><ProspectsListPage /></ProtectedRoute>} />
        <Route path="/prospects/:id" element={<ProtectedRoute permission="prospects.view" userType="staff"><ProspectViewPage /></ProtectedRoute>} />

        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
