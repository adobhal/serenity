import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Checkbox, Form, Input, Popconfirm, Select, Space, Switch, Table, Tag, message } from 'antd';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { StatusTag, useAuth } from '@whrep/ui';
import { useCustomersLookup, useWarehousesLookup } from '../../hooks/useLookups.js';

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
  const { hasPermission, me } = useAuth();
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
                      try {
                        await api.post(`/users/${u.id}/reset-password`);
                        message.success('Password reset sent.');
                      } catch (err) {
                        message.error(err instanceof Error ? err.message : 'Failed to send password reset.');
                      }
                    }}
                  >
                    Reset Password
                  </Button>
                  <Button
                    size="small"
                    type="link"
                    onClick={async () => {
                      try {
                        await api.post(`/users/${u.id}/revoke-sessions`);
                        message.success('Sessions revoked.');
                        qc.invalidateQueries({ queryKey: ['users'] });
                      } catch (err) {
                        message.error(err instanceof Error ? err.message : 'Failed to revoke sessions.');
                      }
                    }}
                  >
                    Revoke Sessions
                  </Button>
                  <Popconfirm
                    title="Permanently delete this user?"
                    description={
                      u.id === me?.user.id
                        ? 'You cannot delete your own account.'
                        : 'Portal users can be recreated from the customer record. This cannot be undone.'
                    }
                    disabled={u.id === me?.user.id}
                    onConfirm={async () => {
                      try {
                        await api.delete(`/users/${u.id}`);
                        message.success('User deleted.');
                        qc.invalidateQueries({ queryKey: ['users'] });
                      } catch (err) {
                        message.error(err instanceof Error ? err.message : 'Cannot delete user.');
                      }
                    }}
                  >
                    <Button size="small" type="link" danger disabled={u.id === me?.user.id}>
                      Delete
                    </Button>
                  </Popconfirm>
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
  const { data: custData } = useCustomersLookup(typeWatch === 'customer');
  const { data: existing, isLoading } = useQuery({
    queryKey: ['user', id],
    enabled: mode === 'edit' && !!id,
    queryFn: () => api.get<UserRow & { warehouse_ids: number[]; customer_id?: number | null }>(`/users/${id}`),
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
        {typeWatch === 'customer' && mode === 'create' && (
          <Form.Item name="customer_id" label="Customer Tenant" rules={[{ required: true }]}>
            <Select
              showSearch
              optionFilterProp="label"
              options={(custData?.items ?? []).map((c) => ({ label: c.name, value: c.id }))}
            />
          </Form.Item>
        )}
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
                      try {
                        await api.post(`/profiles/${r.id}/clone`, { name: `${r.name} Copy ${Date.now() % 1000}` });
                        message.success('Profile cloned.');
                        qc.invalidateQueries({ queryKey: ['profiles'] });
                      } catch (err) {
                        message.error(err instanceof Error ? err.message : 'Failed to clone profile.');
                      }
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

