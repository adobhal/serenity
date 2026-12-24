import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Descriptions, Form, Input, InputNumber, Popconfirm, Select, Space, Table, Tag, message } from 'antd';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { FBA_STANDARD_BOX_SIZES } from '@whrep/contracts';
import { StatusTag, formatDateMMDDYYYY, useAuth } from '@whrep/ui';
import { useCustomersLookup, useWarehousesLookup } from '../../hooks/useLookups.js';

// ======================== FBA REMOVALS ========================
interface FbaRemovalRow {
  id: number;
  customer_id: number;
  customer_name: string;
  warehouse_id: number;
  warehouse_name: string;
  reference: string;
  status: string;
  version: number;
  skus?: Array<{
    id: number;
    sku: string;
    quantity: number;
    box_size: string;
    box_weight_lb: number;
    qty_per_box: number;
    boxes: number;
    boxes_mismatch_warning: boolean;
    total_received_qty: number;
    is_complete_match: boolean;
  }>;
  receipts?: Array<{
    id: number;
    sku_id: number;
    received_date: string;
    tracking: string;
    amazon_barcode: string;
    stated_qty: number;
    received_qty: number;
    damaged_qty: number;
    missing_qty: number;
    qty_mismatch_warning: boolean;
  }>;
}

export function FbaListPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'Open';
  const warehouseId = params.get('warehouse_id') ?? '';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);

  const { data: whData } = useWarehousesLookup(true);
  const { data, isLoading } = useQuery({
    queryKey: ['fba-removals', status, warehouseId, q, page],
    queryFn: () =>
      api.get<ListResponse<FbaRemovalRow>>('/fba-removals', {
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
      title="FBA Removals"
      extra={
        <Space>
          {hasPermission('fba.receipts.manage') && (
            <Link to="/fba-removals/receipts/create">
              <Button>New Receipt</Button>
            </Link>
          )}
          {hasPermission('fba.create') && (
            <Link to="/fba-removals/create">
              <Button type="primary">New Removal</Button>
            </Link>
          )}
        </Space>
      }
    >
      <Space wrap className="whrep-mb-16">
        <Select
          value={status}
          onChange={(v) => setParam('status', v)}
          style={{ width: 130 }}
          options={['Open', 'Complete', 'Canceled', 'All'].map((s) => ({ label: s, value: s }))}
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
          placeholder="Reference, customer, warehouse"
          defaultValue={q}
          onSearch={(v) => setParam('q', v)}
          allowClear
          style={{ width: 260 }}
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
          { title: 'Reference', dataIndex: 'reference' },
          { title: 'Customer', dataIndex: 'customer_name' },
          { title: 'Warehouse', dataIndex: 'warehouse_name' },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          {
            title: 'Actions',
            render: (_, r) => (
              <Space size="small">
                <Link to={`/fba-removals/view/${r.id}`}>View</Link>
                {r.status === 'Open' && hasPermission('fba.edit') && (
                  <Link to={`/fba-removals/edit/${r.id}`}>Edit</Link>
                )}
                {r.status === 'Open' && hasPermission('fba.complete') && (
                  <Popconfirm
                    title="Mark this FBA removal Complete?"
                    onConfirm={async () => {
                      try {
                        await api.post(`/fba-removals/${r.id}/complete`);
                        message.success('Marked Complete.');
                        qc.invalidateQueries({ queryKey: ['fba-removals'] });
                      } catch (err) {
                        message.error(err instanceof Error ? err.message : 'Failed to complete removal.');
                      }
                    }}
                  >
                    <Button size="small" type="link">
                      Complete
                    </Button>
                  </Popconfirm>
                )}
                {r.status === 'Open' && hasPermission('fba.cancel') && (
                  <Popconfirm
                    title="Cancel this FBA removal?"
                    onConfirm={async () => {
                      try {
                        await api.post(`/fba-removals/${r.id}/cancel`);
                        message.success('FBA removal canceled.');
                        qc.invalidateQueries({ queryKey: ['fba-removals'] });
                      } catch (err) {
                        message.error(err instanceof Error ? err.message : 'Failed to cancel removal.');
                      }
                    }}
                  >
                    <Button size="small" type="link" danger>
                      Cancel
                    </Button>
                  </Popconfirm>
                )}
                {r.status === 'Open' && hasPermission('fba.delete') && (
                  <Popconfirm
                    title="Delete this FBA removal?"
                    onConfirm={async () => {
                      try {
                        await api.delete(`/fba-removals/${r.id}`);
                        message.success('FBA removal deleted.');
                        qc.invalidateQueries({ queryKey: ['fba-removals'] });
                      } catch (err) {
                        message.error(err instanceof Error ? err.message : 'Failed to delete removal.');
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

export function FbaFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { me } = useAuth();
  const [form] = Form.useForm();
  const { data: custData } = useCustomersLookup(true);
  const { data: whData } = useWarehousesLookup(true);
  const { data: existing, isLoading } = useQuery({
    queryKey: ['fba-removal', id],
    enabled: mode === 'edit' && !!id,
    queryFn: () => api.get<FbaRemovalRow>(`/fba-removals/${id}`),
  });

  React.useEffect(() => {
    if (existing) form.setFieldsValue(existing);
    else if (mode === 'create' && me?.warehouse_scope === 'restricted' && me.assigned_warehouses.length === 1) {
      form.setFieldValue('warehouse_id', me.assigned_warehouses[0]!.id);
    }
  }, [existing, form, me, mode]);

  const onFinish = async (vals: Record<string, unknown>) => {
    try {
      if (mode === 'create') {
        await api.post('/fba-removals', vals);
        message.success('FBA removal created.');
      } else {
        await api.patch(`/fba-removals/${id}`, { ...vals, version: existing?.version ?? 1 });
        message.success('FBA removal updated.');
      }
      navigate('/fba-removals');
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Save failed.');
    }
  };

  return (
    <Card title={mode === 'create' ? 'New FBA Removal' : `Edit FBA Removal #${id}`} loading={isLoading}>
      <Form
        form={form}
        layout="vertical"
        initialValues={{
          skus: [{ sku: '', quantity: 1, box_size: FBA_STANDARD_BOX_SIZES[0], box_weight_lb: 1, qty_per_box: 1, boxes: 1 }],
        }}
        onFinish={onFinish}
      >
        <Space wrap>
          <Form.Item name="customer_id" label="Customer" rules={[{ required: true }]}>
            <Select style={{ width: 240 }} options={(custData?.items ?? []).map((c) => ({ label: c.name, value: c.id }))} />
          </Form.Item>
          <Form.Item name="warehouse_id" label="Warehouse" rules={[{ required: true }]}>
            <Select
              style={{ width: 200 }}
              disabled={me?.warehouse_scope === 'restricted' && me.assigned_warehouses.length === 1}
              options={(whData?.items ?? []).map((w) => ({ label: w.name, value: w.id }))}
            />
          </Form.Item>
          <Form.Item name="reference" label="Reference" rules={[{ required: true }]}>
            <Input style={{ width: 220 }} />
          </Form.Item>
        </Space>

        <Form.List name="skus">
          {(fields, { add, remove }) => (
            <Card size="small" title="SKUs" className="whrep-mb-16">
              {fields.map(({ key, name }) => (
                <Space key={key} wrap align="baseline" style={{ display: 'flex', marginBottom: 8 }}>
                  <Form.Item name={[name, 'id']} hidden>
                    <InputNumber />
                  </Form.Item>
                  <Form.Item name={[name, 'sku']} label="SKU" rules={[{ required: true }]}>
                    <Input placeholder="SKU" />
                  </Form.Item>
                  <Form.Item name={[name, 'quantity']} label="Qty" rules={[{ required: true }]}>
                    <InputNumber
                      min={1}
                      onChange={(qty) => {
                        const qpb = form.getFieldValue(['skus', name, 'qty_per_box']) || 1;
                        if (qty && qpb) form.setFieldValue(['skus', name, 'boxes'], Math.ceil(Number(qty) / Number(qpb)));
                      }}
                    />
                  </Form.Item>
                  <Form.Item name={[name, 'qty_per_box']} label="Qty/Box" rules={[{ required: true }]}>
                    <InputNumber
                      min={1}
                      onChange={(qpb) => {
                        const qty = form.getFieldValue(['skus', name, 'quantity']) || 1;
                        if (qty && qpb) form.setFieldValue(['skus', name, 'boxes'], Math.ceil(Number(qty) / Number(qpb)));
                      }}
                    />
                  </Form.Item>
                  <Form.Item name={[name, 'boxes']} label="Boxes" rules={[{ required: true }]}>
                    <InputNumber min={1} />
                  </Form.Item>
                  <Form.Item name={[name, 'box_size']} label="Box Size" rules={[{ required: true }]}>
                    <Select style={{ width: 120 }} options={FBA_STANDARD_BOX_SIZES.map((s) => ({ label: s, value: s }))} />
                  </Form.Item>
                  <Form.Item name={[name, 'box_weight_lb']} label="Weight (lb)" rules={[{ required: true }]}>
                    <InputNumber min={0} />
                  </Form.Item>
                  {fields.length > 1 && (
                    <Button danger onClick={() => remove(name)}>
                      Remove
                    </Button>
                  )}
                </Space>
              ))}
              <Button onClick={() => add({ box_size: FBA_STANDARD_BOX_SIZES[0], quantity: 1, qty_per_box: 1, boxes: 1, box_weight_lb: 1 })}>
                Add SKU
              </Button>
            </Card>
          )}
        </Form.List>

        <Space>
          <Button type="primary" htmlType="submit">Save</Button>
          <Button onClick={() => navigate('/fba-removals')}>Cancel</Button>
        </Space>
      </Form>
    </Card>
  );
}

export function FbaViewPage() {
  const { id } = useParams();
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['fba-removal', id],
    queryFn: () => api.get<FbaRemovalRow>(`/fba-removals/${id}`),
  });

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card
        title={`FBA Removal #${id} — ${data?.reference ?? ''}`}
        loading={isLoading}
        extra={
          <Space>
            {data?.status === 'Open' && hasPermission('fba.receipts.manage') && (
              <Link to={`/fba-removals/receipts/create?removalId=${id}`}>
                <Button type="primary">Add Receipt</Button>
              </Link>
            )}
            {data?.status === 'Open' && hasPermission('fba.cancel') && (
              <Popconfirm
                title="Cancel this FBA removal?"
                onConfirm={async () => {
                  try {
                    await api.post(`/fba-removals/${id}/cancel`);
                    message.success('FBA removal canceled.');
                    qc.invalidateQueries({ queryKey: ['fba-removal', id] });
                    qc.invalidateQueries({ queryKey: ['fba-removals'] });
                  } catch (err) {
                    message.error(err instanceof Error ? err.message : 'Failed to cancel removal.');
                  }
                }}
              >
                <Button danger>Cancel Removal</Button>
              </Popconfirm>
            )}
            <Link to="/fba-removals">Back</Link>
          </Space>
        }
      >
        {data && (
          <Descriptions bordered column={2}>
            <Descriptions.Item label="Customer">{data.customer_name}</Descriptions.Item>
            <Descriptions.Item label="Warehouse">{data.warehouse_name}</Descriptions.Item>
            <Descriptions.Item label="Reference">{data.reference}</Descriptions.Item>
            <Descriptions.Item label="Status"><StatusTag status={data.status} /></Descriptions.Item>
          </Descriptions>
        )}
      </Card>
      <Card title="SKUs">
        <Table
          rowKey="id"
          pagination={false}
          dataSource={data?.skus ?? []}
          columns={[
            { title: 'SKU', dataIndex: 'sku' },
            { title: 'Qty', dataIndex: 'quantity' },
            { title: 'Received + Damaged', dataIndex: 'total_received_qty' },
            { title: 'Boxes', dataIndex: 'boxes' },
            {
              title: 'Status',
              render: (_, s) => (
                <Space>
                  {s.is_complete_match ? <Tag color="green">Complete Match</Tag> : <Tag color="orange">Variance</Tag>}
                  {s.boxes_mismatch_warning && <Tag color="red">Box Count Warning</Tag>}
                </Space>
              ),
            },
          ]}
        />
      </Card>
      <Card title="Receipts">
        <Table
          rowKey="id"
          pagination={false}
          dataSource={data?.receipts ?? []}
          columns={[
            { title: 'Date', dataIndex: 'received_date', render: formatDateMMDDYYYY },
            { title: 'Tracking', dataIndex: 'tracking' },
            { title: 'Barcode', dataIndex: 'amazon_barcode' },
            { title: 'Stated', dataIndex: 'stated_qty' },
            { title: 'Received', dataIndex: 'received_qty' },
            { title: 'Damaged', dataIndex: 'damaged_qty' },
            { title: 'Missing', dataIndex: 'missing_qty' },
            {
              title: 'Actions',
              render: (_, r) =>
                data?.status === 'Open' && hasPermission('fba.receipts.manage') ? (
                  <Space size="small">
                    <Link to={`/fba-removals/edit/${id}/receipts/${r.id}`}>Edit</Link>
                    <Popconfirm
                      title="Delete receipt?"
                      onConfirm={async () => {
                        try {
                          await api.delete(`/fba-removals/${id}/receipts/${r.id}`);
                          message.success('Receipt deleted.');
                          qc.invalidateQueries({ queryKey: ['fba-removal', id] });
                        } catch (err) {
                          message.error(err instanceof Error ? err.message : 'Failed to delete receipt.');
                        }
                      }}
                    >
                      <Button size="small" type="link" danger>
                        Delete
                      </Button>
                    </Popconfirm>
                  </Space>
                ) : null,
            },
          ]}
        />
      </Card>
    </Space>
  );
}

export function FbaReceiptCreatePage() {
  const [searchParams] = useSearchParams();
  const { removalId: routeRemovalId, id: receiptId } = useParams<{
    removalId?: string;
    id?: string;
  }>();
  const isEdit = Boolean(routeRemovalId && receiptId);
  const initialRemovalId = routeRemovalId
    ? Number(routeRemovalId)
    : searchParams.get('removalId')
      ? Number(searchParams.get('removalId'))
      : undefined;
  const [selectedRemovalId, setSelectedRemovalId] = useState<number | undefined>(initialRemovalId);
  const navigate = useNavigate();
  const [form] = Form.useForm();

  const { data: openRemovals } = useQuery({
    queryKey: ['fba-open-list'],
    enabled: !isEdit,
    queryFn: () => api.get<ListResponse<FbaRemovalRow>>('/fba-removals', { status: 'Open', page_size: 200 }),
  });
  const { data: removalDetail, isLoading: loadingRemoval } = useQuery({
    queryKey: ['fba-removal', selectedRemovalId],
    enabled: !!selectedRemovalId,
    queryFn: () => api.get<FbaRemovalRow>(`/fba-removals/${selectedRemovalId}`),
  });

  React.useEffect(() => {
    if (!isEdit || !removalDetail || !receiptId) return;
    const receipt = removalDetail.receipts?.find((r) => r.id === Number(receiptId));
    if (!receipt) return;
    const receivedDate =
      typeof receipt.received_date === 'string'
        ? receipt.received_date.slice(0, 10)
        : String(receipt.received_date).slice(0, 10);
    form.setFieldsValue({
      sku_id: receipt.sku_id,
      received_date: receivedDate,
      tracking: receipt.tracking,
      amazon_barcode: receipt.amazon_barcode,
      stated_qty: receipt.stated_qty,
      received_qty: receipt.received_qty,
      damaged_qty: receipt.damaged_qty,
      missing_qty: receipt.missing_qty,
    });
  }, [form, isEdit, receiptId, removalDetail]);

  const stated = Form.useWatch('stated_qty', form) ?? 0;
  const received = Form.useWatch('received_qty', form) ?? 0;
  const damaged = Form.useWatch('damaged_qty', form) ?? 0;
  const missing = Form.useWatch('missing_qty', form) ?? 0;
  const mismatch = stated !== received + damaged + missing;

  if (isEdit && loadingRemoval) {
    return <Card loading title="Edit FBA Removal Receipt" />;
  }

  return (
    <Card title={isEdit ? 'Edit FBA Removal Receipt' : 'New FBA Removal Receipt'}>
      {isEdit && removalDetail && (
        <Descriptions bordered size="small" column={2} className="whrep-mb-16">
          <Descriptions.Item label="Removal">{removalDetail.reference}</Descriptions.Item>
          <Descriptions.Item label="Customer">{removalDetail.customer_name}</Descriptions.Item>
          <Descriptions.Item label="Warehouse">{removalDetail.warehouse_name}</Descriptions.Item>
          <Descriptions.Item label="Status">{removalDetail.status}</Descriptions.Item>
        </Descriptions>
      )}
      <Form
        form={form}
        layout="vertical"
        style={{ maxWidth: 600 }}
        initialValues={{ stated_qty: 0, received_qty: 0, damaged_qty: 0, missing_qty: 0 }}
        onFinish={async (vals) => {
          if (!selectedRemovalId) return;
          try {
            if (isEdit && receiptId) {
              await api.patch(`/fba-removals/${selectedRemovalId}/receipts/${receiptId}`, vals);
              message.success('Receipt updated.');
            } else {
              await api.post(`/fba-removals/${selectedRemovalId}/receipts`, vals);
              message.success('Receipt saved.');
            }
            navigate(`/fba-removals/view/${selectedRemovalId}`);
          } catch (err) {
            message.error(err instanceof Error ? err.message : 'Failed to save receipt.');
          }
        }}
      >
        {!isEdit && (
          <Form.Item label="Open FBA Removal" required>
            <Select
              value={selectedRemovalId}
              onChange={(v) => {
                setSelectedRemovalId(v);
                form.setFieldValue('sku_id', undefined);
              }}
              options={(openRemovals?.items ?? []).map((r) => ({
                label: `${r.reference} (${r.customer_name} — ${r.warehouse_name})`,
                value: r.id,
              }))}
            />
          </Form.Item>
        )}
        <Form.Item name="sku_id" label="SKU" rules={[{ required: true }]}>
          <Select
            options={(removalDetail?.skus ?? []).map((s) => ({
              label: `${s.sku} (Expected: ${s.quantity})`,
              value: s.id,
            }))}
          />
        </Form.Item>
        <Space wrap>
          <Form.Item name="received_date" label="Received Date" rules={[{ required: true }]}>
            <Input type="date" />
          </Form.Item>
          <Form.Item name="tracking" label="Tracking #" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="amazon_barcode" label="Amazon Barcode" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
        </Space>
        <Space wrap>
          <Form.Item name="stated_qty" label="Stated Qty" rules={[{ required: true }]}>
            <InputNumber
              min={0}
              onChange={(s) =>
                form.setFieldValue('missing_qty', Math.max(0, Number(s ?? 0) - received - damaged))
              }
            />
          </Form.Item>
          <Form.Item name="received_qty" label="Received Qty" rules={[{ required: true }]}>
            <InputNumber
              min={0}
              onChange={(r) =>
                form.setFieldValue('missing_qty', Math.max(0, stated - Number(r ?? 0) - damaged))
              }
            />
          </Form.Item>
          <Form.Item name="damaged_qty" label="Damaged Qty" rules={[{ required: true }]}>
            <InputNumber
              min={0}
              onChange={(d) =>
                form.setFieldValue('missing_qty', Math.max(0, stated - received - Number(d ?? 0)))
              }
            />
          </Form.Item>
          <Form.Item name="missing_qty" label="Missing Qty" rules={[{ required: true }]}>
            <InputNumber min={0} />
          </Form.Item>
        </Space>
        {mismatch && (
          <Alert
            type="warning"
            showIcon
            className="whrep-mb-16"
            message="Stated quantity does not equal Received + Damaged + Missing."
          />
        )}
        <Space>
          <Button type="primary" htmlType="submit" disabled={!selectedRemovalId || (isEdit && removalDetail?.status !== 'Open')}>
            {isEdit ? 'Save Changes' : 'Save Receipt'}
          </Button>
          <Button onClick={() => navigate('/fba-removals')}>Cancel</Button>
        </Space>
      </Form>
    </Card>
  );
}

