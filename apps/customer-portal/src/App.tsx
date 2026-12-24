import React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  Layout,
  Menu,
  Select,
  Space,
  Table,
  Tag,
  message,
} from 'antd';
import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { PORTAL_PAGE_CATALOG } from '@whrep/contracts';
import {
  AccountPage,
  AppShellGate,
  AuthScreen,
  ForgotPasswordPage,
  NotFoundPage,
  WhrepLogo,
  ProtectedRoute,
  StatusTag,
  TokenPasswordSetupPage,
  formatDateMMDDYYYY,
  formatDayOfWeek,
  formatTime12h,
  useAuth,
} from '@whrep/ui';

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
        <Outlet />
      </Layout.Content>
    </Layout>
    )}
    </AppShellGate>
  );
}

interface PortalInbound {
  id: number;
  warehouse_name: string | null;
  date: string;
  start_time: string;
  end_time: string;
  door: string | null;
  container: string;
  carrier: string;
  po: string | null;
  status: string;
  pallets: number;
  notes: string | null;
}

function PortalInboundsList() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'All';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);

  const { data, isLoading } = useQuery({
    queryKey: ['portal-inbounds', status, q, page],
    queryFn: () =>
      api.get<ListResponse<PortalInbound>>('/portal/inbounds', {
        status: status === 'All' ? undefined : status,
        q,
        page,
      }),
  });

  const updateParam = (key: string, val: string) => {
    const next = new URLSearchParams(params);
    if (val) next.set(key, val);
    else next.delete(key);
    if (key !== 'page') next.set('page', '1');
    setParams(next);
  };

  return (
    <Card title="My Inbound Appointments">
      <Space wrap className="whrep-mb-16">
        <Select
          value={status}
          onChange={(v) => updateParam('status', v)}
          style={{ width: 140 }}
          options={['All', 'Open', 'Closed', 'Canceled'].map((v) => ({ label: v, value: v }))}
        />
        <Input.Search
          placeholder="Search container, PO, carrier"
          defaultValue={q}
          onSearch={(v) => updateParam('q', v)}
          allowClear
          style={{ width: 240 }}
        />
      </Space>
      <Table
        rowKey="id"
        loading={isLoading}
        scroll={{ x: 700 }}
        dataSource={data?.items ?? []}
        pagination={{
          current: data?.pagination.page ?? 1,
          pageSize: data?.pagination.page_size ?? 50,
          total: data?.pagination.total_items ?? 0,
          onChange: (p) => updateParam('page', String(p)),
        }}
        columns={[
          {
            title: 'Date',
            render: (_, r) => `${formatDayOfWeek(r.date)} ${formatDateMMDDYYYY(r.date)}`,
          },
          {
            title: 'Time',
            render: (_, r) => `${formatTime12h(r.start_time)} – ${formatTime12h(r.end_time)}`,
          },
          { title: 'Warehouse', dataIndex: 'warehouse_name', render: (v) => v || '—' },
          { title: 'Container', dataIndex: 'container' },
          { title: 'Carrier', dataIndex: 'carrier' },
          { title: 'PO #', dataIndex: 'po', render: (v) => v || '—' },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          {
            title: 'Action',
            render: (_, r) => <Link to={`/inbounds/${r.id}`}>View</Link>,
          },
        ]}
      />
    </Card>
  );
}

function PortalInboundDetail() {
  const { id } = useParams();
  const { data, isLoading } = useQuery({
    queryKey: ['portal-inbound', id],
    queryFn: () => api.get<PortalInbound>(`/portal/inbounds/${id}`),
  });
  return (
    <Card title={`Inbound Appointment #${id}`} loading={isLoading} extra={<Link to="/inbounds">Back</Link>}>
      {data && (
        <Descriptions bordered column={{ xs: 1, sm: 2 }}>
          <Descriptions.Item label="Date">{formatDateMMDDYYYY(data.date)}</Descriptions.Item>
          <Descriptions.Item label="Time">
            {formatTime12h(data.start_time)} – {formatTime12h(data.end_time)}
          </Descriptions.Item>
          <Descriptions.Item label="Warehouse">{data.warehouse_name || '—'}</Descriptions.Item>
          <Descriptions.Item label="Status">
            <StatusTag status={data.status} />
          </Descriptions.Item>
          <Descriptions.Item label="Container">{data.container}</Descriptions.Item>
          <Descriptions.Item label="Carrier">{data.carrier}</Descriptions.Item>
          <Descriptions.Item label="PO #">{data.po || '—'}</Descriptions.Item>
          <Descriptions.Item label="Pallets">{data.pallets}</Descriptions.Item>
          <Descriptions.Item label="Notes" span={2}>
            {data.notes || '—'}
          </Descriptions.Item>
        </Descriptions>
      )}
    </Card>
  );
}

interface PortalOutbound {
  id: number;
  warehouse_name: string | null;
  fba_id: string;
  arn: string | null;
  pick_done_date: string;
  pick_up_date: string;
  carrier: string | null;
  pallets: number;
  status: string;
  notes: string | null;
  has_delivery_file: boolean;
  delivery_original_name: string | null;
}

function PortalOutboundsList() {
  const [params, setParams] = useSearchParams();
  const { hasPermission } = useAuth();
  const status = params.get('status') ?? 'All';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);

  const { data, isLoading } = useQuery({
    queryKey: ['portal-outbounds', status, q, page],
    queryFn: () =>
      api.get<ListResponse<PortalOutbound>>('/portal/outbounds', {
        status: status === 'All' ? undefined : status,
        q,
        page,
      }),
  });

  const updateParam = (key: string, val: string) => {
    const next = new URLSearchParams(params);
    if (val) next.set(key, val);
    else next.delete(key);
    if (key !== 'page') next.set('page', '1');
    setParams(next);
  };

  return (
    <Card title="My Outbound Shipments">
      <Space wrap className="whrep-mb-16">
        <Select
          value={status}
          onChange={(v) => updateParam('status', v)}
          style={{ width: 140 }}
          options={['All', 'Pending', 'Shipped', 'Canceled'].map((v) => ({ label: v, value: v }))}
        />
        <Input.Search
          placeholder="Search FBA ID, ARN, carrier"
          defaultValue={q}
          onSearch={(v) => updateParam('q', v)}
          allowClear
          style={{ width: 240 }}
        />
      </Space>
      <Table
        rowKey="id"
        loading={isLoading}
        scroll={{ x: 700 }}
        dataSource={data?.items ?? []}
        pagination={{
          current: data?.pagination.page ?? 1,
          pageSize: data?.pagination.page_size ?? 50,
          total: data?.pagination.total_items ?? 0,
          onChange: (p) => updateParam('page', String(p)),
        }}
        columns={[
          { title: 'FBA ID', dataIndex: 'fba_id' },
          { title: 'ARN', dataIndex: 'arn', render: (v) => v || '—' },
          { title: 'Pick Up', dataIndex: 'pick_up_date', render: formatDateMMDDYYYY },
          { title: 'Carrier', dataIndex: 'carrier', render: (v) => v || '—' },
          { title: 'Pallets', dataIndex: 'pallets' },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          {
            title: 'POD',
            render: (_, r) =>
              r.has_delivery_file && hasPermission('portal.outbounds.download') ? (
                <Button
                  size="small"
                  onClick={() =>
                    api.download(`/portal/outbounds/${r.id}/delivery`, {
                      fallbackFilename: r.delivery_original_name ?? 'pod.pdf',
                    })
                  }
                >
                  Download
                </Button>
              ) : (
                '—'
              ),
          },
          { title: 'Action', render: (_, r) => <Link to={`/outbounds/${r.id}`}>View</Link> },
        ]}
      />
    </Card>
  );
}

function PortalOutboundDetail() {
  const { id } = useParams();
  const { hasPermission } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ['portal-outbound', id],
    queryFn: () => api.get<PortalOutbound>(`/portal/outbounds/${id}`),
  });
  return (
    <Card title={`Outbound Shipment #${id}`} loading={isLoading} extra={<Link to="/outbounds">Back</Link>}>
      {data && (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Descriptions bordered column={{ xs: 1, sm: 2 }}>
            <Descriptions.Item label="FBA ID">{data.fba_id}</Descriptions.Item>
            <Descriptions.Item label="ARN">{data.arn || '—'}</Descriptions.Item>
            <Descriptions.Item label="Pick Done">{formatDateMMDDYYYY(data.pick_done_date)}</Descriptions.Item>
            <Descriptions.Item label="Pick Up">{formatDateMMDDYYYY(data.pick_up_date)}</Descriptions.Item>
            <Descriptions.Item label="Warehouse">{data.warehouse_name || '—'}</Descriptions.Item>
            <Descriptions.Item label="Carrier">{data.carrier || '—'}</Descriptions.Item>
            <Descriptions.Item label="Pallets">{data.pallets}</Descriptions.Item>
            <Descriptions.Item label="Status">
              <StatusTag status={data.status} />
            </Descriptions.Item>
          </Descriptions>
          {data.has_delivery_file && hasPermission('portal.outbounds.download') && (
            <Button
              type="primary"
              onClick={() =>
                api.download(`/portal/outbounds/${data.id}/delivery`, {
                  fallbackFilename: data.delivery_original_name ?? 'pod.pdf',
                })
              }
            >
              Download Proof of Delivery ({data.delivery_original_name})
            </Button>
          )}
        </Space>
      )}
    </Card>
  );
}

interface PortalFbaRemoval {
  id: number;
  warehouse_name: string;
  reference: string;
  status: string;
  skus?: Array<{
    id: number;
    sku: string;
    quantity: number;
    box_size: string;
    boxes: number;
    total_received_qty: number;
    is_complete_match: boolean;
  }>;
  receipts?: Array<{
    id: number;
    received_date: string;
    tracking: string;
    amazon_barcode: string;
    stated_qty: number;
    received_qty: number;
    damaged_qty: number;
    missing_qty: number;
  }>;
}

function PortalFbaList() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'All';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);

  const { data, isLoading } = useQuery({
    queryKey: ['portal-fba', status, q, page],
    queryFn: () =>
      api.get<ListResponse<PortalFbaRemoval>>('/portal/fba-removals', {
        status: status === 'All' ? undefined : status,
        q,
        page,
      }),
  });

  const updateParam = (key: string, val: string) => {
    const next = new URLSearchParams(params);
    if (val) next.set(key, val);
    else next.delete(key);
    if (key !== 'page') next.set('page', '1');
    setParams(next);
  };

  return (
    <Card title="My FBA Removals">
      <Space wrap className="whrep-mb-16">
        <Select
          value={status}
          onChange={(v) => updateParam('status', v)}
          style={{ width: 140 }}
          options={['All', 'Open', 'Complete', 'Canceled'].map((v) => ({ label: v, value: v }))}
        />
        <Input.Search
          placeholder="Search reference or warehouse"
          defaultValue={q}
          onSearch={(v) => updateParam('q', v)}
          allowClear
          style={{ width: 240 }}
        />
      </Space>
      <Table
        rowKey="id"
        loading={isLoading}
        scroll={{ x: 600 }}
        dataSource={data?.items ?? []}
        pagination={{
          current: data?.pagination.page ?? 1,
          pageSize: data?.pagination.page_size ?? 50,
          total: data?.pagination.total_items ?? 0,
          onChange: (p) => updateParam('page', String(p)),
        }}
        columns={[
          { title: 'Reference', dataIndex: 'reference' },
          { title: 'Warehouse', dataIndex: 'warehouse_name' },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          { title: 'Action', render: (_, r) => <Link to={`/fba-removals/${r.id}`}>View</Link> },
        ]}
      />
    </Card>
  );
}

function PortalFbaDetail() {
  const { id } = useParams();
  const { data, isLoading } = useQuery({
    queryKey: ['portal-fba-detail', id],
    queryFn: () => api.get<PortalFbaRemoval>(`/portal/fba-removals/${id}`),
  });
  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card title={`FBA Removal: ${data?.reference ?? id}`} loading={isLoading} extra={<Link to="/fba-removals">Back</Link>}>
        {data && (
          <Descriptions bordered column={{ xs: 1, sm: 2 }}>
            <Descriptions.Item label="Reference">{data.reference}</Descriptions.Item>
            <Descriptions.Item label="Warehouse">{data.warehouse_name}</Descriptions.Item>
            <Descriptions.Item label="Status">
              <StatusTag status={data.status} />
            </Descriptions.Item>
          </Descriptions>
        )}
      </Card>
      <Card title="SKUs & Receipt Progress">
        <Table
          rowKey="id"
          pagination={false}
          scroll={{ x: 600 }}
          dataSource={data?.skus ?? []}
          columns={[
            { title: 'SKU', dataIndex: 'sku' },
            { title: 'Expected Qty', dataIndex: 'quantity' },
            { title: 'Received + Damaged', dataIndex: 'total_received_qty' },
            { title: 'Box Size', dataIndex: 'box_size' },
            { title: 'Boxes', dataIndex: 'boxes' },
            {
              title: 'Progress',
              render: (_, s) =>
                s.is_complete_match ? (
                  <Tag color="green">Matched</Tag>
                ) : (
                  <Tag color="orange">In Progress / Mismatch</Tag>
                ),
            },
          ]}
        />
      </Card>
      <Card title="Receipts">
        <Table
          rowKey="id"
          pagination={false}
          scroll={{ x: 600 }}
          dataSource={data?.receipts ?? []}
          columns={[
            { title: 'Received Date', dataIndex: 'received_date', render: formatDateMMDDYYYY },
            { title: 'Tracking', dataIndex: 'tracking' },
            { title: 'Amazon Barcode', dataIndex: 'amazon_barcode' },
            { title: 'Stated', dataIndex: 'stated_qty' },
            { title: 'Received', dataIndex: 'received_qty' },
            { title: 'Damaged', dataIndex: 'damaged_qty' },
            { title: 'Missing', dataIndex: 'missing_qty' },
          ]}
        />
      </Card>
    </Space>
  );
}

export function App() {
  const { me } = useAuth();
  return (
    <Routes>
      <Route path="/login" element={<PortalLoginPage />} />
      <Route path="/reset-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password/:uid/:token" element={<TokenPasswordSetupPage mode="reset" />} />
      <Route path="/accept-invite/:uid/:token" element={<TokenPasswordSetupPage mode="invite" />} />

      <Route element={<PortalShell />}>
        <Route
          path="/"
          element={<Navigate to={me ? me.landing_path : '/login'} replace />}
        />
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
