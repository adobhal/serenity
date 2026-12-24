import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Descriptions, Form, Input, InputNumber, Popconfirm, Select, Space, Statistic, Table, Tag, Upload, message } from 'antd';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { StatusTag, formatDateMMDDYYYY, useAuth } from '@whrep/ui';
import { useCustomersLookup, useWarehousesLookup } from '../../hooks/useLookups.js';

// ======================== OUTBOUNDS ========================
interface OutboundRow {
  id: number;
  customer_id: number;
  customer_name: string;
  warehouse_id: number | null;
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
  version: number;
}

export function OutboundsListPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'Pending';
  const warehouseId = params.get('warehouse_id') ?? '';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);

  const { data: whData } = useWarehousesLookup(true);
  const { data, isLoading } = useQuery({
    queryKey: ['outbounds', status, warehouseId, q, page],
    queryFn: () =>
      api.get<ListResponse<OutboundRow, { pending_pallets: number }>>('/outbounds', {
        status: status || 'All',
        warehouse_id: warehouseId || undefined,
        q: q || undefined,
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
    <Card
      title="Outbound Shipments"
      extra={
        <Space>
          {hasPermission('outbounds.export') && (
            <Button
              onClick={async () => {
                try {
                  await api.download('/outbounds/export', {
                    query: { status: status || 'All', warehouse_id: warehouseId || undefined, q: q || undefined },
                    fallbackFilename: 'outbounds.csv',
                  });
                } catch (err) {
                  message.error(err instanceof Error ? err.message : 'Export failed.');
                }
              }}
            >
              Export CSV
            </Button>
          )}
          {hasPermission('outbounds.create') && (
            <Link to="/outbounds/create">
              <Button type="primary">New Outbound</Button>
            </Link>
          )}
        </Space>
      }
    >
      <Space wrap align="center" className="whrep-toolbar-row">
        <Space wrap>
          <Select
            value={status}
            onChange={(v) => setParam('status', v)}
            style={{ width: 130 }}
            options={['Pending', 'Shipped', 'Canceled', 'All'].map((s) => ({ label: s, value: s }))}
          />
          <Select
            placeholder="All Warehouses"
            allowClear
            value={warehouseId || undefined}
            onChange={(v) => setParam('warehouse_id', v ? String(v) : '')}
            style={{ width: 180 }}
            options={(whData?.items ?? []).map((w) => ({ label: w.name, value: String(w.id) }))}
          />
          <Input.Search
            placeholder="Customer, FBA ID, ARN"
            defaultValue={q}
            onSearch={(v) => setParam('q', v)}
            allowClear
            style={{ width: 240 }}
          />
        </Space>
        <Statistic title="Filtered Pending Pallets" value={data?.summary?.pending_pallets ?? 0} />
      </Space>

      <Table
        rowKey="id"
        loading={isLoading}
        scroll={{ x: 1100 }}
        dataSource={data?.items ?? []}
        pagination={{
          current: data?.pagination.page ?? 1,
          pageSize: data?.pagination.page_size ?? 50,
          total: data?.pagination.total_items ?? 0,
          onChange: (p) => setParam('page', String(p)),
        }}
        columns={[
          {
            title: 'FBA ID',
            dataIndex: 'fba_id',
            render: (v: string) => (
              <Space>
                <span>{v}</span>
                <Button
                  size="small"
                  type="text"
                  onClick={() => {
                    navigator.clipboard?.writeText(v);
                    message.success('Copied FBA ID');
                  }}
                >
                  Copy
                </Button>
              </Space>
            ),
          },
          { title: 'Customer', dataIndex: 'customer_name' },
          { title: 'Warehouse', dataIndex: 'warehouse_name', render: (v) => v || '—' },
          { title: 'ARN', dataIndex: 'arn', render: (v) => v || '—' },
          { title: 'Pick Up', dataIndex: 'pick_up_date', render: formatDateMMDDYYYY },
          { title: 'Pallets', dataIndex: 'pallets' },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          {
            title: 'POD',
            render: (_, r) =>
              r.has_delivery_file ? <Tag color="green">Attached</Tag> : <Tag>None</Tag>,
          },
          {
            title: 'Actions',
            render: (_, r) => (
              <Space size="small">
                <Link to={`/outbounds/view/${r.id}`}>View</Link>
                {hasPermission('outbounds.edit') && <Link to={`/outbounds/edit/${r.id}`}>Edit</Link>}
                {r.status === 'Pending' && hasPermission('outbounds.ship') && (
                  <Popconfirm
                    title="Mark this shipment as Shipped?"
                    onConfirm={async () => {
                      try {
                        await api.post(`/outbounds/${r.id}/ship`);
                        message.success('Marked Shipped.');
                        qc.invalidateQueries({ queryKey: ['outbounds'] });
                      } catch (err) {
                        message.error(err instanceof Error ? err.message : 'Failed to ship outbound.');
                      }
                    }}
                  >
                    <Button size="small" type="link">
                      Ship
                    </Button>
                  </Popconfirm>
                )}
                {hasPermission('outbounds.delete') && (
                  <Popconfirm
                    title="Delete this outbound?"
                    onConfirm={async () => {
                      try {
                        await api.delete(`/outbounds/${r.id}`);
                        message.success('Outbound deleted.');
                        qc.invalidateQueries({ queryKey: ['outbounds'] });
                      } catch (err) {
                        message.error(err instanceof Error ? err.message : 'Failed to delete outbound.');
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

export function OutboundFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { me, hasPermission } = useAuth();
  const [form] = Form.useForm();
  const { data: custData } = useCustomersLookup(true);
  const { data: whData } = useWarehousesLookup(true);

  const { data: existing, isLoading } = useQuery({
    queryKey: ['outbound', id],
    enabled: mode === 'edit' && !!id,
    queryFn: () => api.get<OutboundRow>(`/outbounds/${id}`),
  });

  React.useEffect(() => {
    if (existing) form.setFieldsValue(existing);
    else if (mode === 'create' && me?.warehouse_scope === 'restricted' && me.assigned_warehouses.length === 1) {
      form.setFieldValue('warehouse_id', me.assigned_warehouses[0]!.id);
    }
  }, [existing, form, me, mode]);

  const onFinish = async (vals: Record<string, unknown>) => {
    try {
      const payload = {
        ...vals,
        warehouse_id: vals.warehouse_id ?? null,
      };
      if (mode === 'create') {
        await api.post('/outbounds', payload);
        message.success('Outbound shipment created.');
      } else {
        await api.patch(`/outbounds/${id}`, { ...payload, version: existing?.version ?? 1 });
        message.success('Outbound shipment updated.');
      }
      navigate('/outbounds');
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Save failed.');
    }
  };

  const statusOptions = (['Pending', 'Shipped', 'Canceled'] as const)
    .filter((s) => s !== 'Shipped' || hasPermission('outbounds.ship') || existing?.status === 'Shipped')
    .filter((s) => existing?.status !== 'Canceled' || s === 'Canceled')
    .map((s) => ({ label: s, value: s }));

  return (
    <Card title={mode === 'create' ? 'New Outbound Shipment' : `Edit Outbound #${id}`} loading={isLoading}>
      <Form form={form} layout="vertical" initialValues={{ status: 'Pending', pallets: 0 }} onFinish={onFinish} style={{ maxWidth: 680 }}>
        <Form.Item name="customer_id" label="Customer" rules={[{ required: true }]}>
          <Select showSearch optionFilterProp="label" options={(custData?.items ?? []).map((c) => ({ label: c.name, value: c.id }))} />
        </Form.Item>
        <Form.Item name="warehouse_id" label="Warehouse / Location">
          <Select
            allowClear={me?.warehouse_scope === 'all'}
            disabled={me?.warehouse_scope === 'restricted' && me.assigned_warehouses.length === 1}
            options={(whData?.items ?? []).map((w) => ({ label: w.name, value: w.id }))}
          />
        </Form.Item>
        <Space wrap>
          <Form.Item name="fba_id" label="FBA ID" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="arn" label="ARN">
            <Input />
          </Form.Item>
          <Form.Item name="carrier" label="Carrier">
            <Input />
          </Form.Item>
        </Space>
        <Space wrap>
          <Form.Item name="pick_done_date" label="Pick Done Date" rules={[{ required: true }]}>
            <Input type="date" />
          </Form.Item>
          <Form.Item name="pick_up_date" label="Pick Up Date" rules={[{ required: true }]}>
            <Input type="date" />
          </Form.Item>
          <Form.Item name="pallets" label="Pallets" rules={[{ required: true }]}>
            <InputNumber min={0} />
          </Form.Item>
          <Form.Item name="status" label="Status">
            <Select style={{ width: 130 }} options={statusOptions} />
          </Form.Item>
        </Space>
        <Form.Item name="notes" label="Notes">
          <Input.TextArea rows={3} maxLength={1000} />
        </Form.Item>
        <Space>
          <Button type="primary" htmlType="submit">Save</Button>
          <Button onClick={() => navigate('/outbounds')}>Cancel</Button>
        </Space>
      </Form>
    </Card>
  );
}

export function OutboundViewPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ['outbound', id],
    queryFn: () => api.get<OutboundRow>(`/outbounds/${id}`),
  });

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card title={`Outbound Shipment #${id}`} loading={isLoading} extra={<Link to="/outbounds">Back</Link>}>
        {data && (
          <Descriptions bordered column={2}>
            <Descriptions.Item label="FBA ID">{data.fba_id}</Descriptions.Item>
            <Descriptions.Item label="Customer">{data.customer_name}</Descriptions.Item>
            <Descriptions.Item label="Warehouse">{data.warehouse_name || '—'}</Descriptions.Item>
            <Descriptions.Item label="Status"><StatusTag status={data.status} /></Descriptions.Item>
            <Descriptions.Item label="Pick Done">{formatDateMMDDYYYY(data.pick_done_date)}</Descriptions.Item>
            <Descriptions.Item label="Pick Up">{formatDateMMDDYYYY(data.pick_up_date)}</Descriptions.Item>
            <Descriptions.Item label="Pallets">{data.pallets}</Descriptions.Item>
            <Descriptions.Item label="Carrier">{data.carrier || '—'}</Descriptions.Item>
          </Descriptions>
        )}
      </Card>

      {data && (
        <Card title="Proof of Delivery">
          <Space wrap>
            {data.has_delivery_file && hasPermission('outbounds.files.download') && (
              <Button
                type="primary"
                onClick={() =>
                  api.download(`/outbounds/${data.id}/delivery`, {
                    fallbackFilename: data.delivery_original_name ?? 'pod.pdf',
                  })
                }
              >
                Download ({data.delivery_original_name})
              </Button>
            )}
            {hasPermission('outbounds.files.manage') && data.status !== 'Canceled' && (
              <Upload
                showUploadList={false}
                customRequest={async ({ file, onSuccess, onError }) => {
                  try {
                    const fd = new FormData();
                    fd.append('file', file as Blob);
                    await api.post(`/outbounds/${data.id}/delivery`, fd);
                    message.success('Proof of delivery uploaded.');
                    qc.invalidateQueries({ queryKey: ['outbound', id] });
                    onSuccess?.({});
                  } catch (err) {
                    message.error(err instanceof Error ? err.message : 'Upload failed.');
                    onError?.(err as Error);
                  }
                }}
              >
                <Button>{data.has_delivery_file ? 'Replace File' : 'Upload POD'}</Button>
              </Upload>
            )}
            {data.has_delivery_file && hasPermission('outbounds.files.manage') && data.status !== 'Canceled' && (
              <Popconfirm
                title="Remove proof of delivery?"
                onConfirm={async () => {
                  try {
                    await api.delete(`/outbounds/${data.id}/delivery`);
                    message.success('Proof of delivery removed.');
                    qc.invalidateQueries({ queryKey: ['outbound', id] });
                  } catch (err) {
                    message.error(err instanceof Error ? err.message : 'Failed to remove POD.');
                  }
                }}
              >
                <Button danger>Remove File</Button>
              </Popconfirm>
            )}
          </Space>
        </Card>
      )}
    </Space>
  );
}

