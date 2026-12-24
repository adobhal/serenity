import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Form, Input, Popconfirm, Select, Space, Table, message } from 'antd';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { StatusTag, useAuth } from '@whrep/ui';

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
  const page = Number(params.get('page') ?? 1);

  const { data, isLoading } = useQuery({
    queryKey: ['warehouses', status, q, page],
    queryFn: () => api.get<ListResponse<WarehouseRow>>('/warehouses', { status, q: q || undefined, page }),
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
        pagination={{
          current: data?.pagination.page ?? 1,
          pageSize: data?.pagination.page_size ?? 50,
          total: data?.pagination.total_items ?? 0,
          onChange: (p) => setParam('page', String(p)),
        }}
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

