import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  Checkbox,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Steps,
  Switch,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { PROSPECT_BUSINESS_TYPES, STAFF_PERMISSION_CODES } from '@whrep/contracts';
import { StatusTag, useAuth } from '@whrep/ui';
import { useWarehousesLookup } from '../hooks/useLookups.js';
import { queueExportJob, shouldQueueAsyncExport } from '../lib/async-export.js';

// ======================== DYNAMIC WAREHOUSES ========================
interface WarehouseRow {
  id: number;
  name: string;
  code: string | null;
  address: string | null;
  timezone: string;
  extensiv_warehouse_id: string | null;
  status: string;
}

export function WarehousesListPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'active';
  const q = params.get('q') ?? '';

  const { data, isLoading } = useQuery({
    queryKey: ['warehouses', status, q],
    queryFn: () => api.get<ListResponse<WarehouseRow>>('/warehouses', { status, q: q || undefined }),
  });

  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next);
  };

  return (
    <Card
      title="Warehouses (Dynamic Master Data)"
      extra={
        hasPermission('warehouses.manage') && (
          <Link to="/warehouses/create">
            <Button type="primary">New Warehouse</Button>
          </Link>
        )
      }
    >
      <Space className="whrep-mb-16">
        <Select
          value={status}
          onChange={(v) => setParam('status', v)}
          style={{ width: 130 }}
          options={[
            { label: 'Active', value: 'active' },
            { label: 'Inactive', value: 'inactive' },
            { label: 'All', value: 'all' },
          ]}
        />
        <Input.Search placeholder="Search name or code" defaultValue={q} onSearch={(v) => setParam('q', v)} allowClear />
      </Space>

      <Table
        rowKey="id"
        loading={isLoading}
        dataSource={data?.items ?? []}
        columns={[
          { title: 'Name', dataIndex: 'name' },
          { title: 'Code', dataIndex: 'code', render: (v) => v || '—' },
          { title: 'Timezone', dataIndex: 'timezone' },
          { title: 'Extensiv ID', dataIndex: 'extensiv_warehouse_id', render: (v) => v || '—' },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          {
            title: 'Actions',
            render: (_, r) =>
              hasPermission('warehouses.manage') ? (
                <Space>
                  <Link to={`/warehouses/edit/${r.id}`}>Edit</Link>
                  <Popconfirm
                    title="Delete warehouse?"
                    onConfirm={async () => {
                      try {
                        await api.delete(`/warehouses/${r.id}`);
                        message.success('Warehouse deleted.');
                        qc.invalidateQueries({ queryKey: ['warehouses'] });
                      } catch (err) {
                        message.error(err instanceof Error ? err.message : 'Cannot delete warehouse.');
                      }
                    }}
                  >
                    <Button size="small" type="link" danger>Delete</Button>
                  </Popconfirm>
                </Space>
              ) : null,
          },
        ]}
      />
    </Card>
  );
}

export function WarehouseFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [form] = Form.useForm();
  const { data: existing, isLoading } = useQuery({
    queryKey: ['warehouse', id],
    enabled: mode === 'edit' && !!id,
    queryFn: () => api.get<WarehouseRow>(`/warehouses/${id}`),
  });

  React.useEffect(() => {
    if (existing) form.setFieldsValue(existing);
  }, [existing, form]);

  return (
    <Card title={mode === 'create' ? 'New Warehouse' : `Edit Warehouse #${id}`} loading={isLoading}>
      <Form
        form={form}
        layout="vertical"
        style={{ maxWidth: 560 }}
        initialValues={{ timezone: 'America/Los_Angeles', status: 'active' }}
        onFinish={async (vals) => {
          try {
            if (mode === 'create') {
              await api.post('/warehouses', vals);
              message.success('Warehouse created.');
            } else {
              await api.patch(`/warehouses/${id}`, vals);
              message.success('Warehouse updated.');
            }
            navigate('/warehouses');
          } catch (err) {
            message.error(err instanceof Error ? err.message : 'Save failed.');
          }
        }}
      >
        <Form.Item name="name" label="Warehouse Name" rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item name="code" label="Short Code">
          <Input maxLength={32} />
        </Form.Item>
        <Form.Item name="address" label="Address">
          <Input.TextArea rows={2} />
        </Form.Item>
        <Form.Item name="timezone" label="IANA Timezone" rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item name="extensiv_warehouse_id" label="Extensiv Warehouse ID">
          <Input />
        </Form.Item>
        <Form.Item name="status" label="Status">
          <Select options={[{ label: 'Active', value: 'active' }, { label: 'Inactive', value: 'inactive' }]} />
        </Form.Item>
        <Space>
          <Button type="primary" htmlType="submit">Save</Button>
          <Button onClick={() => navigate('/warehouses')}>Cancel</Button>
        </Space>
      </Form>
    </Card>
  );
}

// ======================== CUSTOMERS ========================
interface CustomerRow {
  id: number;
  name: string;
  operations_email: string;
  billing_email: string | null;
  manager_email: string | null;
  three_pl_id: string | null;
  bill_customer_id: string | null;
  status: string;
  removable?: boolean;
  counts?: Record<string, number>;
  portal_users?: Array<{ id: number; first_name: string; last_name: string; email: string; is_active: boolean }>;
}

export function CustomersListPage() {
  const { hasPermission } = useAuth();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'active';
  const q = params.get('q') ?? '';
  const { data, isLoading } = useQuery({
    queryKey: ['customers', status, q],
    queryFn: () => api.get<ListResponse<CustomerRow>>('/customers', { status, q: q || undefined }),
  });

  return (
    <Card
      title="Customers"
      extra={
        hasPermission('customers.manage') && (
          <Link to="/customers/create">
            <Button type="primary">New Customer</Button>
          </Link>
        )
      }
    >
      <Space className="whrep-mb-16">
        <Select
          value={status}
          onChange={(v) => setParams({ status: v, q })}
          style={{ width: 130 }}
          options={[
            { label: 'Active', value: 'active' },
            { label: 'Inactive', value: 'inactive' },
            { label: 'All', value: 'all' },
          ]}
        />
        <Input.Search placeholder="Search customer name" defaultValue={q} onSearch={(v) => setParams({ status, q: v })} allowClear />
      </Space>
      <Table
        rowKey="id"
        loading={isLoading}
        dataSource={data?.items ?? []}
        columns={[
          { title: 'Name', dataIndex: 'name' },
          { title: 'Operations Email', dataIndex: 'operations_email' },
          { title: '3PL ID', dataIndex: 'three_pl_id', render: (v) => v || '—' },
          { title: 'Bill.com ID', dataIndex: 'bill_customer_id', render: (v) => v || '—' },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          {
            title: 'Actions',
            render: (_, r) => (
              <Space>
                <Link to={`/customers/view/${r.id}`}>View</Link>
                {hasPermission('customers.manage') && <Link to={`/customers/edit/${r.id}`}>Edit</Link>}
              </Space>
            ),
          },
        ]}
      />
    </Card>
  );
}

export function CustomerFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const [form] = Form.useForm();
  const { data: billCustomers } = useQuery({
    queryKey: ['bill-customers'],
    enabled: hasPermission('bill.catalog.read'),
    queryFn: () => api.get<{ items: Array<{ id: string; name: string }> }>('/bill/customers'),
  });
  const { data: existing, isLoading } = useQuery({
    queryKey: ['customer', id],
    enabled: mode === 'edit' && !!id,
    queryFn: () => api.get<CustomerRow>(`/customers/${id}`),
  });

  React.useEffect(() => {
    if (existing) form.setFieldsValue(existing);
  }, [existing, form]);

  return (
    <Card title={mode === 'create' ? 'New Customer' : `Edit Customer #${id}`} loading={isLoading}>
      <Form
        form={form}
        layout="vertical"
        style={{ maxWidth: 560 }}
        initialValues={{ status: 'active', enable_portal_access: false }}
        onFinish={async (vals) => {
          try {
            if (mode === 'create') {
              await api.post('/customers', vals);
              message.success('Customer created.');
            } else {
              await api.patch(`/customers/${id}`, vals);
              message.success('Customer updated.');
            }
            navigate('/customers');
          } catch (err) {
            message.error(err instanceof Error ? err.message : 'Save failed.');
          }
        }}
      >
        <Form.Item name="name" label="Company Name" rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item name="operations_email" label="Operations Email" rules={[{ required: true, type: 'email' }]}>
          <Input />
        </Form.Item>
        <Form.Item name="billing_email" label="Billing Email" rules={[{ type: 'email' }]}>
          <Input />
        </Form.Item>
        <Form.Item name="manager_email" label="Manager Email" rules={[{ type: 'email' }]}>
          <Input />
        </Form.Item>
        <Form.Item name="three_pl_id" label="3PL ID (4 chars)">
          <Input maxLength={4} />
        </Form.Item>
        <Form.Item name="bill_customer_id" label="Bill.com Customer">
          {hasPermission('bill.catalog.read') ? (
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="Link to Bill.com customer (optional)"
              options={(billCustomers?.items ?? []).map((c) => ({ label: `${c.name} (${c.id})`, value: c.id }))}
            />
          ) : (
            <Input placeholder="Bill.com customer ID" />
          )}
        </Form.Item>
        <Form.Item name="status" label="Status">
          <Select options={[{ label: 'Active', value: 'active' }, { label: 'Inactive', value: 'inactive' }]} />
        </Form.Item>
        {mode === 'create' && hasPermission('customers.portal.manage') && (
          <Form.Item name="enable_portal_access" label="Enable Customer Portal Access (sends 72h invite)" valuePropName="checked">
            <Switch />
          </Form.Item>
        )}
        <Space>
          <Button type="primary" htmlType="submit">Save</Button>
          <Button onClick={() => navigate('/customers')}>Cancel</Button>
        </Space>
      </Form>
    </Card>
  );
}

export function CustomerViewPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const [addOpen, setAddOpen] = useState(false);
  const [portalForm] = Form.useForm();
  const { data, isLoading } = useQuery({
    queryKey: ['customer', id],
    queryFn: () => api.get<CustomerRow>(`/customers/${id}`),
  });

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card title={`Customer: ${data?.name ?? id}`} loading={isLoading} extra={<Link to="/customers">Back</Link>}>
        {data && (
          <Descriptions bordered column={2}>
            <Descriptions.Item label="Operations Email">{data.operations_email}</Descriptions.Item>
            <Descriptions.Item label="Billing Email">{data.billing_email || '—'}</Descriptions.Item>
            <Descriptions.Item label="3PL ID">{data.three_pl_id || '—'}</Descriptions.Item>
            <Descriptions.Item label="Bill.com ID">{data.bill_customer_id || '—'}</Descriptions.Item>
            <Descriptions.Item label="Status"><StatusTag status={data.status} /></Descriptions.Item>
            <Descriptions.Item label="Linked Records">
              {data.counts ? Object.entries(data.counts).map(([k, v]) => `${k}: ${v}`).join(', ') : '—'}
            </Descriptions.Item>
          </Descriptions>
        )}
      </Card>
      <Card
        title="Portal Users"
        extra={
          hasPermission('customers.portal.manage') && (
            <Button type="primary" onClick={() => setAddOpen(true)}>
              Add Portal User
            </Button>
          )
        }
      >
        <Table
          rowKey="id"
          pagination={false}
          dataSource={data?.portal_users ?? []}
          columns={[
            { title: 'Name', render: (_, u) => `${u.first_name} ${u.last_name}` },
            { title: 'Email', dataIndex: 'email' },
            { title: 'Status', render: (_, u) => <StatusTag status={u.is_active ? 'active' : 'inactive'} /> },
            {
              title: 'Actions',
              render: (_, u) =>
                hasPermission('customers.portal.manage') ? (
                  <Space>
                    <Button
                      size="small"
                      onClick={async () => {
                        await api.patch(`/customers/${id}/portal-users/${u.id}`, { is_active: !u.is_active });
                        qc.invalidateQueries({ queryKey: ['customer', id] });
                      }}
                    >
                      {u.is_active ? 'Deactivate' : 'Activate'}
                    </Button>
                    {u.is_active && (
                      <Button
                        size="small"
                        onClick={async () => {
                          await api.post(`/customers/${id}/portal-users/${u.id}/invite`);
                          message.success('Invite sent.');
                        }}
                      >
                        Resend Invite
                      </Button>
                    )}
                  </Space>
                ) : null,
            },
          ]}
        />
      </Card>

      <Modal title="Add Customer Portal User" open={addOpen} onCancel={() => setAddOpen(false)} onOk={() => portalForm.submit()}>
        <Form
          form={portalForm}
          layout="vertical"
          onFinish={async (vals) => {
            await api.post(`/customers/${id}/portal-users`, vals);
            message.success('Portal user created and invite sent.');
            setAddOpen(false);
            portalForm.resetFields();
            qc.invalidateQueries({ queryKey: ['customer', id] });
          }}
        >
          <Form.Item name="first_name" label="First Name" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="last_name" label="Last Name" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email' }]}><Input /></Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}

// ======================== USERS & PROFILES & AUDIT ========================
interface UserRow {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  user_type: 'staff' | 'customer';
  profile_id: number;
  profile_name: string;
  warehouse_scope: 'all' | 'restricted';
  assigned_warehouses: Array<{ id: number; name: string }>;
  customer_name: string | null;
  is_active: boolean;
}

export function UsersListPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);

  const { data, isLoading } = useQuery({
    queryKey: ['users', q, page],
    queryFn: () => api.get<ListResponse<UserRow>>('/users', { q: q || undefined, page }),
  });

  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.set('page', '1');
    setParams(next);
  };

  return (
    <Card
      title="Users"
      extra={
        hasPermission('users.manage') && (
          <Link to="/users/create">
            <Button type="primary">New User</Button>
          </Link>
        )
      }
    >
      <Space className="whrep-mb-16">
        <Input.Search
          placeholder="Search name or email"
          defaultValue={q}
          onSearch={(v) => setParam('q', v)}
          allowClear
          style={{ width: 280 }}
        />
      </Space>
      <Table
        rowKey="id"
        loading={isLoading}
        dataSource={data?.items ?? []}
        pagination={{
          current: data?.pagination.page ?? 1,
          pageSize: data?.pagination.page_size ?? 50,
          total: data?.pagination.total_items ?? 0,
          onChange: (p) => setParam('page', String(p)),
        }}
        columns={[
          { title: 'Name', render: (_, u) => `${u.first_name} ${u.last_name}` },
          { title: 'Email', dataIndex: 'email' },
          { title: 'Type', dataIndex: 'user_type' },
          { title: 'Profile', dataIndex: 'profile_name' },
          {
            title: 'Warehouse Scope',
            render: (_, u) =>
              u.warehouse_scope === 'all'
                ? 'All'
                : u.assigned_warehouses.map((w) => w.name).join(', ') || 'None',
          },
          { title: 'Tenant', dataIndex: 'customer_name', render: (v) => v || '—' },
          { title: 'Status', render: (_, u) => <StatusTag status={u.is_active ? 'active' : 'inactive'} /> },
          {
            title: 'Actions',
            render: (_, u) =>
              hasPermission('users.manage') ? (
                <Space size="small">
                  <Link to={`/users/edit/${u.id}`}>Edit</Link>
                  <Button
                    size="small"
                    type="link"
                    onClick={async () => {
                      await api.post(`/users/${u.id}/reset-password`);
                      message.success('Password reset sent.');
                    }}
                  >
                    Reset Password
                  </Button>
                  <Button
                    size="small"
                    type="link"
                    onClick={async () => {
                      await api.post(`/users/${u.id}/revoke-sessions`);
                      message.success('Sessions revoked.');
                      qc.invalidateQueries({ queryKey: ['users'] });
                    }}
                  >
                    Revoke Sessions
                  </Button>
                </Space>
              ) : null,
          },
        ]}
      />
    </Card>
  );
}

export function UserFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [form] = Form.useForm();
  const scopeWatch = Form.useWatch('warehouse_scope', form) ?? 'all';
  const typeWatch = Form.useWatch('user_type', form) ?? 'staff';

  const { data: profilesData } = useQuery({
    queryKey: ['profiles'],
    queryFn: () => api.get<{ items: Array<{ id: number; name: string; user_type: string }> }>('/profiles'),
  });
  const { data: whData } = useWarehousesLookup(true);
  const { data: existing, isLoading } = useQuery({
    queryKey: ['user', id],
    enabled: mode === 'edit' && !!id,
    queryFn: () => api.get<UserRow & { warehouse_ids: number[] }>(`/users/${id}`),
  });

  React.useEffect(() => {
    if (existing) form.setFieldsValue(existing);
  }, [existing, form]);

  return (
    <Card title={mode === 'create' ? 'New User (sends 72h invite)' : `Edit User #${id}`} loading={isLoading}>
      <Form
        form={form}
        layout="vertical"
        style={{ maxWidth: 560 }}
        initialValues={{ user_type: 'staff', warehouse_scope: 'all', is_active: true }}
        onFinish={async (vals) => {
          try {
            if (mode === 'create') {
              await api.post('/users', vals);
              message.success('User created and invite sent.');
            } else {
              await api.patch(`/users/${id}`, vals);
              message.success('User updated.');
            }
            navigate('/users');
          } catch (err) {
            message.error(err instanceof Error ? err.message : 'Save failed.');
          }
        }}
      >
        <Form.Item name="first_name" label="First Name" rules={[{ required: true }]}><Input /></Form.Item>
        <Form.Item name="last_name" label="Last Name" rules={[{ required: true }]}><Input /></Form.Item>
        <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email' }]}><Input /></Form.Item>
        {mode === 'create' && (
          <Form.Item name="user_type" label="User Type" rules={[{ required: true }]}>
            <Select options={[{ label: 'Staff', value: 'staff' }, { label: 'Customer', value: 'customer' }]} />
          </Form.Item>
        )}
        <Form.Item name="profile_id" label="Profile" rules={[{ required: true }]}>
          <Select
            options={(profilesData?.items ?? [])
              .filter((p) => p.user_type === typeWatch)
              .map((p) => ({ label: p.name, value: p.id }))}
          />
        </Form.Item>
        {typeWatch === 'staff' && (
          <>
            <Form.Item name="warehouse_scope" label="Warehouse Scope">
              <Select options={[{ label: 'All Warehouses', value: 'all' }, { label: 'Restricted to Assigned Warehouse(s)', value: 'restricted' }]} />
            </Form.Item>
            {scopeWatch === 'restricted' && (
              <Form.Item name="warehouse_ids" label="Assigned Warehouses" rules={[{ required: true }]}>
                <Select mode="multiple" options={(whData?.items ?? []).map((w) => ({ label: w.name, value: w.id }))} />
              </Form.Item>
            )}
          </>
        )}
        <Form.Item name="is_active" label="Active" valuePropName="checked"><Switch /></Form.Item>
        <Space>
          <Button type="primary" htmlType="submit">Save</Button>
          <Button onClick={() => navigate('/users')}>Cancel</Button>
        </Space>
      </Form>
    </Card>
  );
}

interface ProfileRow {
  id: number;
  name: string;
  user_type: string;
  is_system: boolean;
  user_count: number;
  permissions: string[];
}

export function ProfilesListPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['profiles'],
    queryFn: () => api.get<{ items: ProfileRow[] }>('/profiles'),
  });

  return (
    <Card title="Access Profiles">
      <Table
        rowKey="id"
        loading={isLoading}
        pagination={false}
        dataSource={data?.items ?? []}
        columns={[
          { title: 'Profile', dataIndex: 'name' },
          { title: 'Type', dataIndex: 'user_type' },
          { title: 'Users', dataIndex: 'user_count' },
          { title: 'Permissions', render: (_, r) => <Tag>{r.permissions.length}</Tag> },
          {
            title: 'Actions',
            render: (_, r) =>
              hasPermission('access.profiles.manage') ? (
                <Space>
                  <Link to={`/access/profiles/${r.id}`}>Edit Permissions</Link>
                  <Button
                    size="small"
                    type="link"
                    onClick={async () => {
                      await api.post(`/profiles/${r.id}/clone`, { name: `${r.name} Copy ${Date.now() % 1000}` });
                      message.success('Profile cloned.');
                      qc.invalidateQueries({ queryKey: ['profiles'] });
                    }}
                  >
                    Clone
                  </Button>
                </Space>
              ) : null,
          },
        ]}
      />
    </Card>
  );
}

export function ProfileEditPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [selectedPerms, setSelectedPerms] = useState<string[]>([]);
  const [name, setName] = useState('');

  const { data: catalog } = useQuery({
    queryKey: ['permissions'],
    queryFn: () => api.get<{ items: Array<{ code: string; groupName: string; description: string; userType: string }> }>('/permissions'),
  });
  const { data: profile, isLoading } = useQuery({
    queryKey: ['profile', id],
    queryFn: () => api.get<ProfileRow>(`/profiles/${id}`),
  });

  React.useEffect(() => {
    if (profile) {
      setSelectedPerms(profile.permissions);
      setName(profile.name);
    }
  }, [profile]);

  const grouped = React.useMemo(() => {
    const map = new Map<string, Array<{ code: string; description: string }>>();
    for (const p of catalog?.items ?? []) {
      if (profile && p.userType !== 'both' && p.userType !== profile.user_type) continue;
      const list = map.get(p.groupName) ?? [];
      list.push({ code: p.code, description: p.description });
      map.set(p.groupName, list);
    }
    return Array.from(map.entries());
  }, [catalog, profile]);

  return (
    <Card title={`Edit Profile: ${profile?.name ?? id}`} loading={isLoading}>
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <Input value={name} onChange={(e) => setName(e.target.value)} style={{ maxWidth: 360 }} />
        <Checkbox.Group
          style={{ width: '100%' }}
          value={selectedPerms}
          onChange={(vals) => setSelectedPerms(vals as string[])}
        >
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            {grouped.map(([group, perms]) => (
              <Card key={group} size="small" title={group}>
                <Space direction="vertical">
                  {perms.map((p) => (
                    <Checkbox key={p.code} value={p.code}>
                      <code>{p.code}</code> — {p.description}
                    </Checkbox>
                  ))}
                </Space>
              </Card>
            ))}
          </Space>
        </Checkbox.Group>
        <Space>
          <Button
            type="primary"
            onClick={async () => {
              try {
                await api.patch(`/profiles/${id}`, { name, permissions: selectedPerms });
                message.success('Profile permissions saved.');
                navigate('/access/profiles');
              } catch (err) {
                message.error(err instanceof Error ? err.message : 'Save failed.');
              }
            }}
          >
            Save Profile
          </Button>
          <Button onClick={() => navigate('/access/profiles')}>Cancel</Button>
        </Space>
      </Space>
    </Card>
  );
}

// ======================== JOBS & INTEGRATION HEALTH ========================
interface JobRunRow {
  id: number;
  jobName: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  errorMessage: string | null;
  details: Record<string, unknown>;
}

export function JobsHealthPage() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const jobName = params.get('job_name') ?? '';
  const page = Number(params.get('page') ?? 1);

  const { data: health, refetch: refetchHealth, isFetching: healthLoading } = useQuery({
    queryKey: ['integrations-health'],
    queryFn: () =>
      api.get<{
        bill_com: { ok: boolean; message: string; customer_count?: number };
        extensiv: { ok: boolean; message: string };
        checked_at: string;
      }>('/integrations/health'),
  });

  const { data: runs, isLoading } = useQuery({
    queryKey: ['job-runs', jobName, page],
    queryFn: () =>
      api.get<ListResponse<JobRunRow>>('/jobs/runs', {
        job_name: jobName || undefined,
        page,
      }),
  });

  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.set('page', '1');
    setParams(next);
  };

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card
        title="Integration Health"
        extra={
          <Button loading={healthLoading} onClick={() => refetchHealth()}>
            Re-test
          </Button>
        }
      >
        <Space direction="vertical">
          <Space>
            <Tag color={health?.bill_com.ok ? 'green' : 'red'}>Bill.com</Tag>
            <span>{health?.bill_com.message}</span>
            {health?.bill_com.customer_count !== undefined && (
              <Typography.Text type="secondary">({health.bill_com.customer_count} customers cached)</Typography.Text>
            )}
          </Space>
          <Space>
            <Tag color={health?.extensiv.ok ? 'green' : 'red'}>Extensiv</Tag>
            <span>{health?.extensiv.message}</span>
          </Space>
          {health?.checked_at && (
            <Typography.Text type="secondary">Last checked {health.checked_at}</Typography.Text>
          )}
        </Space>
      </Card>

      <Card
        title="Background Jobs"
        extra={
          <Button
            type="primary"
            onClick={async () => {
              await api.post('/jobs/backup/trigger', {});
              message.success('Nightly backup queued.');
              qc.invalidateQueries({ queryKey: ['job-runs'] });
            }}
          >
            Queue manual Dropbox backup
          </Button>
        }
      >
        <Space className="whrep-mb-16">
          <Select
            allowClear
            placeholder="All job types"
            style={{ width: 280 }}
            value={jobName || undefined}
            onChange={(v) => setParam('job_name', v ?? '')}
            options={[
              { label: 'Nightly Dropbox backup', value: 'nightly_dropbox_backup' },
              { label: 'Async inbounds export', value: 'async_export_inbounds' },
              { label: 'Async outbounds export', value: 'async_export_outbounds' },
              { label: 'Async Extensiv export', value: 'async_export_extensiv' },
              { label: 'Orphan POD cleanup', value: 'orphan_pod_cleanup' },
            ]}
          />
        </Space>
        <Table
          rowKey="id"
          loading={isLoading}
          dataSource={runs?.items ?? []}
          pagination={{
            current: runs?.pagination.page ?? 1,
            pageSize: runs?.pagination.page_size ?? 50,
            total: runs?.pagination.total_items ?? 0,
            onChange: (p) => setParam('page', String(p)),
          }}
          columns={[
            { title: 'ID', dataIndex: 'id', width: 72 },
            { title: 'Job', dataIndex: 'jobName' },
            { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
            { title: 'Started', dataIndex: 'startedAt' },
            { title: 'Finished', dataIndex: 'finishedAt', render: (v) => v ?? '—' },
            { title: 'Error', dataIndex: 'errorMessage', render: (v) => v || '—' },
            {
              title: 'Actions',
              render: (_, r) =>
                r.status === 'succeeded' && r.details?.storage_key ? (
                  <Button
                    size="small"
                    type="link"
                    onClick={() =>
                      api.download(`/jobs/runs/${r.id}/download`, {
                        fallbackFilename: String(r.details.filename ?? `export-${r.id}.csv`),
                      })
                    }
                  >
                    Download
                  </Button>
                ) : null,
            },
          ]}
        />
      </Card>
    </Space>
  );
}

// ======================== SCOPED API KEYS ========================
interface ApiKeyRow {
  id: number;
  name: string;
  prefix: string;
  permissions: string[];
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
}

export function ApiKeysPage() {
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [form] = Form.useForm();

  const { data, isLoading } = useQuery({
    queryKey: ['api-keys'],
    queryFn: () => api.get<{ items: ApiKeyRow[] }>('/api-keys'),
  });

  return (
  <>
    <Card
      title="Scoped Machine API Keys"
      extra={
        <Button type="primary" onClick={() => setCreateOpen(true)}>
          Create API Key
        </Button>
      }
    >
      <Typography.Paragraph type="secondary">
        Keys authenticate integration traffic via <code>Authorization: Bearer &lt;key&gt;</code>. The full secret is
        shown only once at creation; rotate by revoking and creating a new key.
      </Typography.Paragraph>
      <Table
        rowKey="id"
        loading={isLoading}
        dataSource={data?.items ?? []}
        columns={[
          { title: 'Name', dataIndex: 'name' },
          { title: 'Prefix', dataIndex: 'prefix', render: (v: string) => <Typography.Text code>{v}…</Typography.Text> },
          {
            title: 'Permissions',
            dataIndex: 'permissions',
            render: (perms: string[]) => (
              <Space size={[4, 4]} wrap>
                {perms.map((p) => (
                  <Tag key={p}>{p}</Tag>
                ))}
              </Space>
            ),
          },
          { title: 'Last Used', dataIndex: 'last_used_at', render: (v) => v ?? '—' },
          {
            title: 'Status',
            key: 'status',
            render: (_, r) =>
              r.revoked_at ? <Tag color="red">Revoked</Tag> : <Tag color="green">Active</Tag>,
          },
          {
            title: 'Actions',
            render: (_, r) =>
              r.revoked_at ? (
                '—'
              ) : (
                <Popconfirm
                  title="Revoke this API key?"
                  onConfirm={async () => {
                    await api.delete(`/api-keys/${r.id}`);
                    message.success('API key revoked.');
                    qc.invalidateQueries({ queryKey: ['api-keys'] });
                  }}
                >
                  <Button size="small" danger>
                    Revoke
                  </Button>
                </Popconfirm>
              ),
          },
        ]}
      />
    </Card>

    <Modal
      title="Create API Key"
      open={createOpen}
      onCancel={() => {
        setCreateOpen(false);
        form.resetFields();
      }}
      footer={null}
      destroyOnClose
    >
      <Form
        form={form}
        layout="vertical"
        onFinish={async (vals) => {
          try {
            const res = await api.post<{ api_key: string; name: string }>('/api-keys', {
              name: vals.name,
              permissions: vals.permissions,
              expires_at: vals.expires_at ?? null,
            });
            setRevealedKey(res.api_key);
            setCreateOpen(false);
            form.resetFields();
            qc.invalidateQueries({ queryKey: ['api-keys'] });
            message.success(`Created key "${res.name}". Copy the secret now — it will not be shown again.`);
          } catch (err) {
            message.error(err instanceof Error ? err.message : 'Create failed.');
          }
        }}
      >
        <Form.Item name="name" label="Name" rules={[{ required: true }]}>
          <Input placeholder="e.g. WMS production ingest" />
        </Form.Item>
        <Form.Item name="permissions" label="Permissions" rules={[{ required: true, type: 'array', min: 1 }]}>
          <Select
            mode="multiple"
            showSearch
            optionFilterProp="label"
            options={STAFF_PERMISSION_CODES.map((code) => ({ label: code, value: code }))}
          />
        </Form.Item>
        <Form.Item name="expires_at" label="Expires At (optional, UTC ISO)">
          <Input placeholder="2027-01-01T00:00:00.000Z" />
        </Form.Item>
        <Button type="primary" htmlType="submit" block>
          Create
        </Button>
      </Form>
    </Modal>

    <Modal
      title="API key secret (copy now)"
      open={Boolean(revealedKey)}
      onCancel={() => setRevealedKey(null)}
      footer={[
        <Button key="close" type="primary" onClick={() => setRevealedKey(null)}>
          I copied it
        </Button>,
      ]}
    >
      <Typography.Paragraph type="warning">This value is shown once. Store it in your secrets manager.</Typography.Paragraph>
      <Input.TextArea readOnly value={revealedKey ?? ''} rows={3} />
    </Modal>
  </>
  );
}

export function AuditLogPage() {
  const [params, setParams] = useSearchParams();
  const action = params.get('action') ?? '';
  const actor = params.get('actor') ?? '';
  const page = Number(params.get('page') ?? 1);

  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.set('page', '1');
    setParams(next);
  };

  const { data: backupData } = useQuery({
    queryKey: ['backup-latest'],
    queryFn: () => api.get<{ latest: { status: string; startedAt: string; finishedAt: string | null; errorMessage: string | null } | null }>('/jobs/backup/latest'),
  });
  const { data, isLoading } = useQuery({
    queryKey: ['audit-logs', action, actor, page],
    queryFn: () =>
      api.get<ListResponse<Record<string, unknown>>>('/audit-logs', {
        action: action || undefined,
        actor: actor || undefined,
        page,
      }),
  });

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card size="small" title="Latest Nightly Dropbox CSV Backup">
        {backupData?.latest ? (
          <Space>
            <StatusTag status={backupData.latest.status} />
            <span>Started: {backupData.latest.startedAt}</span>
            {backupData.latest.errorMessage && <Typography.Text type="danger">{backupData.latest.errorMessage}</Typography.Text>}
          </Space>
        ) : (
          <Typography.Text type="secondary">No backup runs recorded yet.</Typography.Text>
        )}
      </Card>
      <Card title="Audit Log">
        <Space className="whrep-mb-16">
          <Input.Search placeholder="Filter action" defaultValue={action} onSearch={(v) => setParam('action', v)} allowClear />
          <Input.Search placeholder="Filter actor email" defaultValue={actor} onSearch={(v) => setParam('actor', v)} allowClear />
        </Space>
        <Table
          rowKey="id"
          loading={isLoading}
          dataSource={data?.items ?? []}
          pagination={{
            current: data?.pagination.page ?? 1,
            pageSize: data?.pagination.page_size ?? 50,
            total: data?.pagination.total_items ?? 0,
            onChange: (p) => setParam('page', String(p)),
          }}
          columns={[
            { title: 'Timestamp', dataIndex: 'createdAt' },
            { title: 'Actor', dataIndex: 'actorEmail' },
            { title: 'Action', dataIndex: 'action' },
            { title: 'Target', render: (_, r) => `${r.targetType ?? ''} #${r.targetId ?? ''}` },
          ]}
        />
      </Card>
    </Space>
  );
}

// ======================== REPORTS & PROSPECTS ========================
export function ReportsPage() {
  const { hasPermission } = useAuth();
  const { data: whData } = useWarehousesLookup(true);
  const [params, setParams] = useSearchParams();
  const dateFrom = params.get('date_from') ?? '';
  const dateTo = params.get('date_to') ?? '';
  const warehouseId = params.get('warehouse_id') ?? '';

  const setReportParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next);
  };

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card title="Report Filters">
        <Typography.Paragraph type="secondary">
          Filter state is stored in the URL. Date ranges over 62 days queue async exports (see Jobs &amp; Integrations).
        </Typography.Paragraph>
        <Space wrap>
          <Input type="date" value={dateFrom} onChange={(e) => setReportParam('date_from', e.target.value)} />
          <Input type="date" value={dateTo} onChange={(e) => setReportParam('date_to', e.target.value)} />
          <Select
            placeholder="All Warehouses"
            allowClear
            style={{ width: 200 }}
            value={warehouseId || undefined}
            onChange={(v) => setReportParam('warehouse_id', v ?? '')}
            options={(whData?.items ?? []).map((w) => ({ label: w.name, value: String(w.id) }))}
          />
        </Space>
      </Card>

      <Card title="FBA Removals SKU Report">
        <Typography.Paragraph type="secondary">
          Migrated removals without a trustworthy creation date are included only when the date filter is cleared.
        </Typography.Paragraph>
        <Button
          type="primary"
          disabled={!hasPermission('fba.report')}
          onClick={() =>
            api.download('/fba-removals/report-by-sku', {
              query: { date_from: dateFrom || undefined, date_to: dateTo || undefined, warehouse_id: warehouseId || undefined },
              fallbackFilename: 'fba-removals-by-sku.csv',
            })
          }
        >
          Download FBA SKU CSV
        </Button>
      </Card>

      <Card title="Inbound Appointments CSV Export">
        <Button
          type="primary"
          disabled={!hasPermission('inbounds.export')}
          onClick={async () => {
            const filters = {
              view: 'all',
              date_from: dateFrom || undefined,
              date_to: dateTo || undefined,
              warehouse_id: warehouseId || undefined,
            };
            if (shouldQueueAsyncExport(dateFrom, dateTo)) {
              await queueExportJob('inbounds', filters);
              return;
            }
            await api.download('/inbounds/export', {
              query: filters,
              fallbackFilename: 'inbounds-report.csv',
            });
          }}
        >
          Download Inbounds CSV
        </Button>
      </Card>

      <Card title="Outbound Shipments CSV Export">
        <Button
          type="primary"
          disabled={!hasPermission('outbounds.export')}
          onClick={async () => {
            const filters = {
              date_from: dateFrom || undefined,
              date_to: dateTo || undefined,
              warehouse_id: warehouseId || undefined,
            };
            if (shouldQueueAsyncExport(dateFrom, dateTo)) {
              await queueExportJob('outbounds', filters);
              return;
            }
            await api.download('/outbounds/export', {
              query: { ...filters, status: 'All' },
              fallbackFilename: 'outbounds-report.csv',
            });
          }}
        >
          Download Outbounds CSV
        </Button>
      </Card>
    </Space>
  );
}

export function ProspectFormPage() {
  const { me } = useAuth();
  const [step, setStep] = useState(0);
  const [form] = Form.useForm();
  const businessType = Form.useWatch('business_type', form) ?? 'B2C';

  return (
    <Card title={`Prospect Evaluation — Welcome, ${me?.user.first_name ?? 'Team'}`}>
      <Steps
        current={step}
        style={{ marginBottom: 24 }}
        items={[{ title: 'General' }, { title: 'Product' }, { title: 'Inventory Flow' }, { title: 'Review' }]}
      />
      <Form
        form={form}
        layout="vertical"
        style={{ maxWidth: 640 }}
        initialValues={{ business_type: 'B2C', stackable_or_rack: 'stackable', monthly_returns: 0 }}
        onFinish={async (vals) => {
          try {
            await api.post('/prospects', vals);
            message.success('Prospect evaluation submitted and emailed to operations.');
            form.resetFields();
            setStep(0);
          } catch (err) {
            message.error(err instanceof Error ? err.message : 'Submission failed.');
          }
        }}
      >
        <div style={{ display: step === 0 ? 'block' : 'none' }}>
          <Form.Item name="business_type" label="Business Type" rules={[{ required: true }]}>
            <Select options={PROSPECT_BUSINESS_TYPES.map((t) => ({ label: t, value: t }))} />
          </Form.Item>
          <Form.Item name="contract_period" label="Contract Period" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="required_start_date" label="Required Start Date" rules={[{ required: true }]}><Input type="date" /></Form.Item>
          <Form.Item name="seasonality" label="Seasonality"><Input /></Form.Item>
          <Form.Item name="annual_inventory_counts" label="Annual Inventory Counts"><Input /></Form.Item>
        </div>
        <div style={{ display: step === 1 ? 'block' : 'none' }}>
          <Form.Item name="hazardous_or_compliance" label="Hazardous or Compliance Needs"><Input /></Form.Item>
          <Form.Item name="other_product_notes" label="Other Notes"><Input.TextArea rows={2} /></Form.Item>
          <Form.Item name="pallets_per_month" label="Pallets / Month" rules={[{ required: true }]}><InputNumber min={0} style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="stackable_or_rack" label="Storage Requirement" rules={[{ required: true }]}>
            <Select options={[{ label: 'Stackable', value: 'stackable' }, { label: 'Rack Required', value: 'rack_required' }, { label: 'Both', value: 'both' }]} />
          </Form.Item>
          <Form.Item name="total_skus" label="Total SKUs" rules={[{ required: true }]}><InputNumber min={1} style={{ width: '100%' }} /></Form.Item>
        </div>
        <div style={{ display: step === 2 ? 'block' : 'none' }}>
          <Form.Item name="monthly_inbound_amount" label="Monthly Inbound Amount" rules={[{ required: true }]}><InputNumber min={0} style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="monthly_inbound_units" label="Monthly Inbound Units" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="special_receiving_requirements" label="Special Receiving Requirements"><Input.TextArea rows={2} /></Form.Item>
          <Form.Item name="outbound_orders_per_month" label="Outbound Orders / Month" rules={[{ required: true }]}><InputNumber min={0} style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="skus_per_order" label="SKUs per Order" rules={[{ required: true }]}><InputNumber min={0} style={{ width: '100%' }} /></Form.Item>
          {businessType === 'B2B' ? (
            <Form.Item name="wholesale_carton_size" label="Wholesale Carton Size" rules={[{ required: true }]}><Input /></Form.Item>
          ) : (
            <Form.Item name="retail_each_size" label="Retail Each Size" rules={[{ required: true }]}><Input /></Form.Item>
          )}
          <Form.Item name="monthly_returns" label="Monthly Returns"><InputNumber min={0} style={{ width: '100%' }} /></Form.Item>
        </div>
        {step === 3 && (
          <Card size="small" title="Review Answers" className="whrep-mb-16">
            <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{JSON.stringify(form.getFieldsValue(true), null, 2)}</pre>
          </Card>
        )}
        <Space>
          {step > 0 && <Button onClick={() => setStep((s) => s - 1)}>Previous</Button>}
          {step < 3 && <Button type="primary" onClick={() => setStep((s) => s + 1)}>Next</Button>}
          {step === 3 && <Button type="primary" htmlType="submit">Submit Evaluation</Button>}
        </Space>
      </Form>
    </Card>
  );
}

export function ProspectsListPage() {
  const [params, setParams] = useSearchParams();
  const page = Number(params.get('page') ?? 1);
  const { data, isLoading } = useQuery({
    queryKey: ['prospects', page],
    queryFn: () =>
      api.get<ListResponse<{ id: number; business_type: string; submitted_by_name: string; created_at: string }>>(
        '/prospects',
        { page },
      ),
  });
  return (
    <Card title="Prospect Submissions">
      <Table
        rowKey="id"
        loading={isLoading}
        pagination={{
          current: data?.pagination.page ?? 1,
          pageSize: data?.pagination.page_size ?? 50,
          total: data?.pagination.total_items ?? 0,
          onChange: (p) => setParams(new URLSearchParams({ page: String(p) })),
        }}
        dataSource={data?.items ?? []}
        columns={[
          { title: 'ID', dataIndex: 'id' },
          { title: 'Business Type', dataIndex: 'business_type' },
          { title: 'Submitted By', dataIndex: 'submitted_by_name' },
          { title: 'Submitted At', dataIndex: 'created_at' },
          { title: 'Action', render: (_, r) => <Link to={`/prospects/${r.id}`}>View</Link> },
        ]}
      />
    </Card>
  );
}

export function ProspectViewPage() {
  const { id } = useParams();
  const { data, isLoading } = useQuery({
    queryKey: ['prospect', id],
    queryFn: () => api.get<{ id: number; business_type: string; submitted_by_name: string; payload: Record<string, unknown> }>(`/prospects/${id}`),
  });
  return (
    <Card title={`Prospect Submission #${id}`} loading={isLoading} extra={<Link to="/prospects">Back</Link>}>
      {data && <pre style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(data.payload, null, 2)}</pre>}
    </Card>
  );
}
