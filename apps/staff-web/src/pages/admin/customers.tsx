import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Descriptions, Form, Input, Modal, Popconfirm, Select, Space, Switch, Table, message } from 'antd';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { StatusTag, useAuth } from '@whrep/ui';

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
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'active';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);
  const { data, isLoading } = useQuery({
    queryKey: ['customers', status, q, page],
    queryFn: () => api.get<ListResponse<CustomerRow>>('/customers', { status, q: q || undefined, page }),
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
          onChange={(v) => setParam('status', v)}
          style={{ width: 130 }}
          options={[
            { label: 'Active', value: 'active' },
            { label: 'Inactive', value: 'inactive' },
            { label: 'All', value: 'all' },
          ]}
        />
        <Input.Search placeholder="Search customer name" defaultValue={q} onSearch={(v) => setParam('q', v)} allowClear />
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
                {hasPermission('customers.manage') && (
                  <Popconfirm
                    title="Delete this customer?"
                    onConfirm={async () => {
                      try {
                        await api.delete(`/customers/${r.id}`);
                        message.success('Customer deleted.');
                        qc.invalidateQueries({ queryKey: ['customers'] });
                      } catch (err) {
                        message.error(err instanceof Error ? err.message : 'Cannot delete customer.');
                      }
                    }}
                  >
                    <Button size="small" type="link" danger>
                      Delete
                    </Button>
                  </Popconfirm>
                )}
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
    staleTime: 10 * 60_000,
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
                        try {
                          await api.patch(`/customers/${id}/portal-users/${u.id}`, { is_active: !u.is_active });
                          message.success(`Portal user ${u.is_active ? 'deactivated' : 'activated'}.`);
                          qc.invalidateQueries({ queryKey: ['customer', id] });
                        } catch (err) {
                          message.error(err instanceof Error ? err.message : 'Failed to update portal user.');
                        }
                      }}
                    >
                      {u.is_active ? 'Deactivate' : 'Activate'}
                    </Button>
                    {u.is_active && (
                      <Button
                        size="small"
                        onClick={async () => {
                          try {
                            await api.post(`/customers/${id}/portal-users/${u.id}/invite`);
                            message.success('Invite sent.');
                          } catch (err) {
                            message.error(err instanceof Error ? err.message : 'Failed to resend invite.');
                          }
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
            try {
              await api.post(`/customers/${id}/portal-users`, vals);
              message.success('Portal user created and invite sent.');
              setAddOpen(false);
              portalForm.resetFields();
              qc.invalidateQueries({ queryKey: ['customer', id] });
            } catch (err) {
              message.error(err instanceof Error ? err.message : 'Failed to add portal user.');
            }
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

