import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { BILL_ITEM_TYPES, TRUCKING_DELIVERY_STATUSES } from '@whrep/contracts';
import { StatusTag, formatCurrency, formatDateMMDDYYYY, useAuth } from '@whrep/ui';
import { useWarehousesLookup } from '../hooks/useLookups.js';

interface BillCustomer {
  id: string;
  name: string;
}
interface BillItem {
  id: string;
  name: string;
  price?: number;
}
interface BillDraft {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
}

// ======================== PROJECTS ========================
interface ProjectRow {
  id: number;
  bill_customer_id: string;
  bill_customer_name: string;
  warehouse_id: number;
  warehouse_name: string;
  due_date: string | null;
  notes: string | null;
  total: string;
  lead_user_id: number;
  lead_name: string;
  invoice_id: number | null;
  invoice_detail: string | null;
  billed_manually: boolean;
  is_locked?: boolean;
  version: number;
  items?: Array<{
    id: number;
    bill_item_id: string;
    name: string;
    description: string;
    quantity: number;
    unit_price: number;
    line_total: number;
  }>;
}

export function ProjectsListPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const warehouseId = params.get('warehouse_id') ?? '';
  const sentToBill = params.get('sent_to_bill') ?? '';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);
  const [markTarget, setMarkTarget] = useState<ProjectRow | null>(null);
  const [markForm] = Form.useForm();

  const { data: whData } = useWarehousesLookup(true);
  const { data, isLoading } = useQuery({
    queryKey: ['projects', warehouseId, sentToBill, q, page],
    queryFn: () =>
      api.get<ListResponse<ProjectRow>>('/projects', {
        warehouse_id: warehouseId || undefined,
        sent_to_bill: sentToBill || undefined,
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
      title="Projects"
      extra={
        hasPermission('projects.manage') && (
          <Link to="/projects/create">
            <Button type="primary">New Project</Button>
          </Link>
        )
      }
    >
      <Space wrap className="whrep-mb-16">
        <Select
          placeholder="All Warehouses"
          allowClear
          value={warehouseId || undefined}
          onChange={(v) => setParam('warehouse_id', v ? String(v) : '')}
          style={{ width: 180 }}
          options={(whData?.items ?? []).map((w) => ({ label: w.name, value: String(w.id) }))}
        />
        <Select
          placeholder="Billing Status"
          allowClear
          value={sentToBill || undefined}
          onChange={(v) => setParam('sent_to_bill', v ?? '')}
          style={{ width: 150 }}
          options={[
            { label: 'Billed / Sent', value: 'true' },
            { label: 'Unbilled', value: 'false' },
          ]}
        />
        <Input.Search
          placeholder="Client, notes, lead"
          defaultValue={q}
          onSearch={(v) => setParam('q', v)}
          allowClear
          style={{ width: 240 }}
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
          { title: 'Client', dataIndex: 'bill_customer_name' },
          { title: 'Warehouse', dataIndex: 'warehouse_name' },
          { title: 'Notes', dataIndex: 'notes', render: (v) => v || '—' },
          { title: 'Lead', dataIndex: 'lead_name' },
          { title: 'Total', dataIndex: 'total', render: formatCurrency },
          { title: 'Local Invoice', dataIndex: 'invoice_id', render: (v) => (v ? `#${v}` : '—') },
          { title: 'Bill Invoice #', dataIndex: 'invoice_detail', render: (v) => v || '—' },
          {
            title: 'Actions',
            render: (_, r) => (
              <Space size="small">
                <Link to={`/projects/view/${r.id}`}>View</Link>
                {hasPermission('projects.manage') && <Link to={`/projects/edit/${r.id}`}>Edit</Link>}
                {hasPermission('projects.manage') && !r.billed_manually && !r.invoice_id && (
                  <Button size="small" type="link" onClick={() => setMarkTarget(r)}>
                    Mark Billed
                  </Button>
                )}
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title={`Mark Project #${markTarget?.id} as Billed`}
        open={!!markTarget}
        onCancel={() => setMarkTarget(null)}
        onOk={() => markForm.submit()}
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="This records the Bill.com invoice number locally and does not send anything to Bill.com."
        />
        <Form
          form={markForm}
          layout="vertical"
          onFinish={async (vals) => {
            if (!markTarget) return;
            await api.post(`/projects/${markTarget.id}/mark-billed`, vals);
            message.success('Project marked as billed.');
            setMarkTarget(null);
            qc.invalidateQueries({ queryKey: ['projects'] });
          }}
        >
          <Form.Item name="invoice_detail" label="Bill.com Invoice Number" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}

export function ProjectFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [newItemOpen, setNewItemOpen] = useState(false);
  const [newItemForm] = Form.useForm();

  const { data: whData } = useWarehousesLookup(true);
  const { data: billCustomers } = useQuery({
    queryKey: ['bill-customers'],
    queryFn: () => api.get<{ items: BillCustomer[] }>('/bill/customers'),
  });
  const { data: billItems, refetch: refetchItems } = useQuery({
    queryKey: ['bill-items'],
    queryFn: () => api.get<{ items: BillItem[] }>('/bill/items'),
  });
  const { data: existing, isLoading } = useQuery({
    queryKey: ['project', id],
    enabled: mode === 'edit' && !!id,
    queryFn: () => api.get<ProjectRow>(`/projects/${id}`),
  });

  React.useEffect(() => {
    if (existing) form.setFieldsValue(existing);
  }, [existing, form]);

  const itemsWatch = (Form.useWatch('items', form) as Array<{ quantity?: number; unit_price?: number }>) ?? [];
  const runningTotal = itemsWatch.reduce(
    (sum, i) => sum + Number(i?.quantity ?? 0) * Number(i?.unit_price ?? 0),
    0,
  );

  return (
    <Card
      title={mode === 'create' ? 'New Project' : `Edit Project #${id}`}
      loading={isLoading}
      extra={
        <Space>
          <Button onClick={() => api.get('/bill/items', { force_refresh: 'true' }).then(() => refetchItems())}>
            Refresh Bill.com Items
          </Button>
          {hasPermission('bill.catalog.manage') && (
            <Button onClick={() => setNewItemOpen(true)}>Create Bill.com Item</Button>
          )}
        </Space>
      }
    >
      {existing?.is_locked && (
        <Alert
          type="warning"
          showIcon
          className="whrep-mb-16"
          message="This project is billing-locked. Saving requires billing.lock.override and changes are local only (not synced to Bill.com)."
        />
      )}
      <Form
        form={form}
        layout="vertical"
        initialValues={{ items: [{ description: '---', quantity: 1, unit_price: 0 }] }}
        onFinish={async (vals) => {
          const cust = billCustomers?.items.find((c) => c.id === vals.bill_customer_id);
          const payload = { ...vals, bill_customer_name: cust?.name ?? vals.bill_customer_name ?? vals.bill_customer_id };
          try {
            if (mode === 'create') {
              await api.post('/projects', payload);
              message.success('Project created.');
            } else {
              await api.patch(`/projects/${id}`, { ...payload, version: existing?.version ?? 1 });
              message.success('Project updated.');
            }
            navigate('/projects');
          } catch (err) {
            message.error(err instanceof Error ? err.message : 'Save failed.');
          }
        }}
      >
        <Space wrap>
          <Form.Item name="bill_customer_id" label="Bill.com Customer" rules={[{ required: true }]}>
            <Select
              showSearch
              optionFilterProp="label"
              style={{ width: 260 }}
              options={(billCustomers?.items ?? []).map((c) => ({ label: c.name, value: c.id }))}
            />
          </Form.Item>
          <Form.Item name="warehouse_id" label="Warehouse" rules={[{ required: true }]}>
            <Select
              style={{ width: 200 }}
              options={(whData?.items ?? []).map((w) => ({ label: w.name, value: w.id }))}
            />
          </Form.Item>
          <Form.Item name="due_date" label="Due Date">
            <Input type="date" />
          </Form.Item>
          <Form.Item name="notes" label="Notes (max 70 chars)">
            <Input maxLength={70} style={{ width: 280 }} />
          </Form.Item>
        </Space>

        <Form.List name="items">
          {(fields, { add, remove }) => (
            <Card size="small" title={`Line Items — Running Total: ${formatCurrency(runningTotal)}`} className="whrep-mb-16">
              {fields.map(({ key, name }) => (
                <Space key={key} wrap align="baseline" style={{ display: 'flex', marginBottom: 8 }}>
                  <Form.Item name={[name, 'bill_item_id']} label="Catalog Item" rules={[{ required: true }]}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      style={{ width: 220 }}
                      options={(billItems?.items ?? []).map((i) => ({ label: i.name, value: i.id }))}
                      onChange={(itemId) => {
                        const chosen = billItems?.items.find((i) => i.id === itemId);
                        if (chosen) {
                          form.setFieldValue(['items', name, 'name'], chosen.name);
                          if (chosen.price != null) form.setFieldValue(['items', name, 'unit_price'], chosen.price);
                        }
                      }}
                    />
                  </Form.Item>
                  <Form.Item name={[name, 'name']} label="Name" rules={[{ required: true }]}>
                    <Input style={{ width: 160 }} />
                  </Form.Item>
                  <Form.Item name={[name, 'description']} label="Description">
                    <Input style={{ width: 160 }} />
                  </Form.Item>
                  <Form.Item name={[name, 'quantity']} label="Qty" rules={[{ required: true }]}>
                    <InputNumber min={1} />
                  </Form.Item>
                  <Form.Item name={[name, 'unit_price']} label="Unit Price ($)" rules={[{ required: true }]}>
                    <InputNumber min={0} precision={2} />
                  </Form.Item>
                  {fields.length > 1 && <Button danger onClick={() => remove(name)}>Remove</Button>}
                </Space>
              ))}
              <Button onClick={() => add({ description: '---', quantity: 1, unit_price: 0 })}>Add Item</Button>
            </Card>
          )}
        </Form.List>

        <Space>
          <Button type="primary" htmlType="submit">Save Project</Button>
          <Button onClick={() => navigate('/projects')}>Cancel</Button>
        </Space>
      </Form>

      <Modal title="Create Bill.com Catalog Item" open={newItemOpen} onCancel={() => setNewItemOpen(false)} onOk={() => newItemForm.submit()}>
        <Form
          form={newItemForm}
          layout="vertical"
          initialValues={{ type: 'SERVICE' }}
          onFinish={async (vals) => {
            await api.post('/bill/items', vals);
            message.success('Bill.com item created.');
            setNewItemOpen(false);
            newItemForm.resetFields();
            qc.invalidateQueries({ queryKey: ['bill-items'] });
          }}
        >
          <Form.Item name="name" label="Item Name (max 50 chars)" rules={[{ required: true }]}>
            <Input maxLength={50} />
          </Form.Item>
          <Form.Item name="type" label="Type" rules={[{ required: true }]}>
            <Select options={BILL_ITEM_TYPES.map((t) => ({ label: t, value: t }))} />
          </Form.Item>
          <Form.Item name="price" label="Default Price ($)">
            <InputNumber min={0} precision={2} style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}

export function ProjectViewPage() {
  const { id } = useParams();
  const { data, isLoading } = useQuery({
    queryKey: ['project', id],
    queryFn: () => api.get<ProjectRow>(`/projects/${id}`),
  });
  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card title={`Project #${id}`} loading={isLoading} extra={<Link to="/projects">Back</Link>}>
        {data && (
          <Descriptions bordered column={2}>
            <Descriptions.Item label="Client">{data.bill_customer_name}</Descriptions.Item>
            <Descriptions.Item label="Warehouse">{data.warehouse_name}</Descriptions.Item>
            <Descriptions.Item label="Lead">{data.lead_name}</Descriptions.Item>
            <Descriptions.Item label="Total">{formatCurrency(data.total)}</Descriptions.Item>
            <Descriptions.Item label="Due Date">{formatDateMMDDYYYY(data.due_date)}</Descriptions.Item>
            <Descriptions.Item label="Bill Invoice #">{data.invoice_detail || '—'}</Descriptions.Item>
            <Descriptions.Item label="Notes" span={2}>{data.notes || '—'}</Descriptions.Item>
          </Descriptions>
        )}
      </Card>
      <Card title="Line Items">
        <Table
          rowKey="id"
          pagination={false}
          dataSource={data?.items ?? []}
          columns={[
            { title: 'Item', dataIndex: 'name' },
            { title: 'Description', dataIndex: 'description' },
            { title: 'Qty', dataIndex: 'quantity' },
            { title: 'Unit Price', dataIndex: 'unit_price', render: formatCurrency },
            { title: 'Line Total', dataIndex: 'line_total', render: formatCurrency },
          ]}
        />
      </Card>
    </Space>
  );
}

// ======================== TRUCKING ========================
interface TruckingRow {
  id: number;
  bill_customer_id: string;
  bill_customer_name: string;
  warehouse_id: number;
  warehouse_name: string;
  pro_number: string | null;
  description: string | null;
  extensiv_transaction_id: string;
  carrier_order_number: string;
  ticket_reference: string;
  cost?: string;
  price_quoted?: string;
  price_billed: string;
  delivery_status: string;
  invoice_id: number | null;
  invoice_detail: string | null;
  billed_manually: boolean;
  version: number;
}

export function TruckingListPage() {
  const { hasPermission } = useAuth();
  const [params, setParams] = useSearchParams();
  const warehouseId = params.get('warehouse_id') ?? '';
  const sentToBill = params.get('sent_to_bill') ?? '';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);
  const canSeeCosts = hasPermission('trucking.costs.view');

  const { data: whData } = useWarehousesLookup(true);
  const { data, isLoading } = useQuery({
    queryKey: ['trucking', warehouseId, sentToBill, q, page],
    queryFn: () =>
      api.get<ListResponse<TruckingRow>>('/trucking', {
        warehouse_id: warehouseId || undefined,
        sent_to_bill: sentToBill || undefined,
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
      title="Trucking"
      extra={
        hasPermission('trucking.manage') && (
          <Link to="/trucking/create">
            <Button type="primary">New Trucking</Button>
          </Link>
        )
      }
    >
      <Space wrap className="whrep-mb-16">
        <Select
          placeholder="All Warehouses"
          allowClear
          value={warehouseId || undefined}
          onChange={(v) => setParam('warehouse_id', v ? String(v) : '')}
          style={{ width: 180 }}
          options={(whData?.items ?? []).map((w) => ({ label: w.name, value: String(w.id) }))}
        />
        <Select
          placeholder="Billing Status"
          allowClear
          value={sentToBill || undefined}
          onChange={(v) => setParam('sent_to_bill', v ?? '')}
          style={{ width: 150 }}
          options={[
            { label: 'Billed / Sent', value: 'true' },
            { label: 'Unbilled', value: 'false' },
          ]}
        />
        <Input.Search placeholder="Client, PRO, Extensiv ID, ticket" defaultValue={q} onSearch={(v) => setParam('q', v)} allowClear style={{ width: 260 }} />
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
          { title: 'Client', dataIndex: 'bill_customer_name' },
          { title: 'Warehouse', dataIndex: 'warehouse_name' },
          { title: 'PRO #', dataIndex: 'pro_number', render: (v) => v || '—' },
          { title: 'Extensiv ID', dataIndex: 'extensiv_transaction_id' },
          ...(canSeeCosts
            ? [
                { title: 'Cost', dataIndex: 'cost', render: formatCurrency },
                { title: 'Quoted', dataIndex: 'price_quoted', render: formatCurrency },
              ]
            : []),
          { title: 'Billed', dataIndex: 'price_billed', render: formatCurrency },
          { title: 'Bill Inv #', dataIndex: 'invoice_detail', render: (v) => v || '—' },
          {
            title: 'Actions',
            render: (_, r) => (
              <Space size="small">
                <Link to={`/trucking/view/${r.id}`}>View</Link>
                {hasPermission('trucking.manage') && <Link to={`/trucking/edit/${r.id}`}>Edit</Link>}
              </Space>
            ),
          },
        ]}
      />
    </Card>
  );
}

export function TruckingFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [form] = Form.useForm();
  const { data: whData } = useWarehousesLookup(true);
  const { data: billCustomers } = useQuery({
    queryKey: ['bill-customers'],
    queryFn: () => api.get<{ items: BillCustomer[] }>('/bill/customers'),
  });
  const { data: existing, isLoading } = useQuery({
    queryKey: ['trucking-row', id],
    enabled: mode === 'edit' && !!id,
    queryFn: () => api.get<TruckingRow>(`/trucking/${id}`),
  });

  React.useEffect(() => {
    if (existing) {
      form.setFieldsValue({
        ...existing,
        cost: Number(existing.cost ?? 0),
        price_quoted: Number(existing.price_quoted ?? 0),
        price_billed: Number(existing.price_billed ?? 0),
      });
    }
  }, [existing, form]);

  return (
    <Card title={mode === 'create' ? 'New Trucking Charge' : `Edit Trucking #${id}`} loading={isLoading}>
      <Form
        form={form}
        layout="vertical"
        style={{ maxWidth: 680 }}
        onFinish={async (vals) => {
          const cust = billCustomers?.items.find((c) => c.id === vals.bill_customer_id);
          const payload = { ...vals, bill_customer_name: cust?.name ?? vals.bill_customer_name ?? vals.bill_customer_id };
          try {
            if (mode === 'create') {
              await api.post('/trucking', payload);
              message.success('Trucking record created.');
            } else {
              await api.patch(`/trucking/${id}`, { ...payload, version: existing?.version ?? 1 });
              message.success('Trucking record updated.');
            }
            navigate('/trucking');
          } catch (err) {
            message.error(err instanceof Error ? err.message : 'Save failed.');
          }
        }}
      >
        <Space wrap>
          <Form.Item name="bill_customer_id" label="Bill.com Customer" rules={[{ required: true }]}>
            <Select showSearch optionFilterProp="label" style={{ width: 260 }} options={(billCustomers?.items ?? []).map((c) => ({ label: c.name, value: c.id }))} />
          </Form.Item>
          <Form.Item name="warehouse_id" label="Warehouse" rules={[{ required: true }]}>
            <Select style={{ width: 200 }} options={(whData?.items ?? []).map((w) => ({ label: w.name, value: w.id }))} />
          </Form.Item>
        </Space>
        <Space wrap>
          <Form.Item name="extensiv_transaction_id" label="Extensiv Transaction ID" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="carrier_order_number" label="Carrier Order #" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="ticket_reference" label="Ticket Reference" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="pro_number" label="PRO #">
            <Input />
          </Form.Item>
        </Space>
        <Space wrap>
          <Form.Item name="cost" label="Cost to WHREP ($)" rules={[{ required: true }]}>
            <InputNumber min={0} precision={2} />
          </Form.Item>
          <Form.Item name="price_quoted" label="Price Quoted ($)" rules={[{ required: true }]}>
            <InputNumber min={0} precision={2} />
          </Form.Item>
          <Form.Item name="price_billed" label="Price Billed ($)" rules={[{ required: true }]}>
            <InputNumber min={0} precision={2} />
          </Form.Item>
          <Form.Item name="delivery_status" label="Delivery Status">
            <Select style={{ width: 150 }} options={TRUCKING_DELIVERY_STATUSES.map((s) => ({ label: s || 'None', value: s }))} />
          </Form.Item>
        </Space>
        <Form.Item name="description" label="Description">
          <Input.TextArea rows={2} />
        </Form.Item>
        <Space>
          <Button type="primary" htmlType="submit">Save</Button>
          <Button onClick={() => navigate('/trucking')}>Cancel</Button>
        </Space>
      </Form>
    </Card>
  );
}

export function TruckingViewPage() {
  const { id } = useParams();
  const { hasPermission } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ['trucking-row', id],
    queryFn: () => api.get<TruckingRow>(`/trucking/${id}`),
  });
  return (
    <Card title={`Trucking #${id}`} loading={isLoading} extra={<Link to="/trucking">Back</Link>}>
      {data && (
        <Descriptions bordered column={2}>
          <Descriptions.Item label="Client">{data.bill_customer_name}</Descriptions.Item>
          <Descriptions.Item label="Warehouse">{data.warehouse_name}</Descriptions.Item>
          <Descriptions.Item label="Extensiv Transaction ID">{data.extensiv_transaction_id}</Descriptions.Item>
          <Descriptions.Item label="Carrier Order #">{data.carrier_order_number}</Descriptions.Item>
          <Descriptions.Item label="Ticket Reference">{data.ticket_reference}</Descriptions.Item>
          <Descriptions.Item label="PRO #">{data.pro_number || '—'}</Descriptions.Item>
          {hasPermission('trucking.costs.view') && (
            <>
              <Descriptions.Item label="Cost">{formatCurrency(data.cost)}</Descriptions.Item>
              <Descriptions.Item label="Price Quoted">{formatCurrency(data.price_quoted)}</Descriptions.Item>
            </>
          )}
          <Descriptions.Item label="Price Billed">{formatCurrency(data.price_billed)}</Descriptions.Item>
          <Descriptions.Item label="Bill Invoice #">{data.invoice_detail || '—'}</Descriptions.Item>
        </Descriptions>
      )}
    </Card>
  );
}

// ======================== INVOICES ========================
interface InvoiceRow {
  id: number;
  bill_customer_id: string;
  bill_customer_name: string;
  warehouse_id: number;
  warehouse_name: string;
  date_from: string;
  date_to: string;
  description: string | null;
  total: string;
  push_status: string;
  push_error?: string | null;
  invoice_in_bill: string | null;
  invoice_number_in_bill: string | null;
  version: number;
  projects?: ProjectRow[];
  trucking?: TruckingRow[];
}

export function InvoicesListPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const warehouseId = params.get('warehouse_id') ?? '';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);
  const { data: whData } = useWarehousesLookup(true);

  const { data, isLoading } = useQuery({
    queryKey: ['invoices', warehouseId, q, page],
    queryFn: () =>
      api.get<ListResponse<InvoiceRow>>('/invoices', {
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
      title="Local Invoices"
      extra={
        hasPermission('invoices.manage') && (
          <Link to="/invoices/create">
            <Button type="primary">Compose Invoice</Button>
          </Link>
        )
      }
    >
      <Space wrap className="whrep-mb-16">
        <Select
          placeholder="All Warehouses"
          allowClear
          value={warehouseId || undefined}
          onChange={(v) => setParam('warehouse_id', v ? String(v) : '')}
          style={{ width: 180 }}
          options={(whData?.items ?? []).map((w) => ({ label: w.name, value: String(w.id) }))}
        />
        <Input.Search placeholder="Client or description" defaultValue={q} onSearch={(v) => setParam('q', v)} allowClear style={{ width: 240 }} />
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
          { title: 'ID', dataIndex: 'id', render: (v) => `#${v}` },
          { title: 'Client', dataIndex: 'bill_customer_name' },
          { title: 'Warehouse', dataIndex: 'warehouse_name' },
          { title: 'Range', render: (_, r) => `${formatDateMMDDYYYY(r.date_from)} – ${formatDateMMDDYYYY(r.date_to)}` },
          { title: 'Total', dataIndex: 'total', render: formatCurrency },
          { title: 'Push Status', dataIndex: 'push_status', render: (s) => <StatusTag status={s} /> },
          { title: 'Bill Invoice #', dataIndex: 'invoice_number_in_bill', render: (v) => v || '—' },
          {
            title: 'Actions',
            render: (_, r) => {
              const locked = r.push_status === 'pushed';
              const canEdit =
                hasPermission('invoices.manage') &&
                (r.push_status === 'none' || r.push_status === 'failed');
              const canMutate = hasPermission('invoices.manage') && (!locked || hasPermission('billing.lock.override'));
              return (
                <Space size="small">
                  <Link to={`/invoices/view/${r.id}`}>View</Link>
                  {canEdit && <Link to={`/invoices/edit/${r.id}`}>Edit</Link>}
                  {canMutate && (
                    <Popconfirm
                      title="Delete this local invoice?"
                      onConfirm={async () => {
                        await api.delete(`/invoices/${r.id}`);
                        message.success('Invoice deleted.');
                        qc.invalidateQueries({ queryKey: ['invoices'] });
                      }}
                    >
                      <Button size="small" type="link" danger>Delete</Button>
                    </Popconfirm>
                  )}
                </Space>
              );
            },
          },
        ]}
      />
    </Card>
  );
}

export function InvoiceComposePage() {
  const navigate = useNavigate();
  const { id: invoiceIdParam } = useParams();
  const isEdit = Boolean(invoiceIdParam);
  const invoiceId = invoiceIdParam ? Number(invoiceIdParam) : undefined;

  const [billCustomerId, setBillCustomerId] = useState<string>('');
  const [warehouseId, setWarehouseId] = useState<number | undefined>();
  const [dateFrom, setDateFrom] = useState('2026-12-01');
  const [dateTo, setDateTo] = useState('2026-12-31');
  const [description, setDescription] = useState('');
  const [selectedProjects, setSelectedProjects] = useState<number[]>([]);
  const [selectedTrucking, setSelectedTrucking] = useState<number[]>([]);
  const [invoiceVersion, setInvoiceVersion] = useState(1);

  const { data: existingInvoice, isLoading: loadingInvoice } = useQuery({
    queryKey: ['invoice', invoiceId],
    enabled: isEdit && !!invoiceId,
    queryFn: () => api.get<InvoiceRow>(`/invoices/${invoiceId}`),
  });

  React.useEffect(() => {
    if (!existingInvoice) return;
    setBillCustomerId(existingInvoice.bill_customer_id);
    setWarehouseId(existingInvoice.warehouse_id);
    setDateFrom(existingInvoice.date_from);
    setDateTo(existingInvoice.date_to);
    setDescription(existingInvoice.description ?? '');
    setInvoiceVersion(existingInvoice.version);
    setSelectedProjects((existingInvoice.projects ?? []).map((p) => p.id));
    setSelectedTrucking((existingInvoice.trucking ?? []).map((t) => t.id));
  }, [existingInvoice]);

  const { data: whData } = useWarehousesLookup(true);
  const { data: billCustomers } = useQuery({
    queryKey: ['bill-customers'],
    queryFn: () => api.get<{ items: BillCustomer[] }>('/bill/customers'),
  });

  const eligibleEnabled = !!billCustomerId && !!warehouseId;
  const { data: eligibleProjects } = useQuery({
    queryKey: ['eligible-projects', billCustomerId, warehouseId, dateFrom, dateTo, isEdit, invoiceId],
    enabled: eligibleEnabled,
    queryFn: () =>
      api.get<ListResponse<ProjectRow>>('/projects', {
        bill_customer_id: billCustomerId,
        warehouse_id: warehouseId,
        date_from: dateFrom,
        date_to: dateTo,
        unbilled_only: 'true',
        include_invoice_id: isEdit && invoiceId ? invoiceId : undefined,
        page_size: 200,
      }),
  });
  const { data: eligibleTrucking } = useQuery({
    queryKey: ['eligible-trucking', billCustomerId, warehouseId, dateFrom, dateTo, isEdit, invoiceId],
    enabled: eligibleEnabled,
    queryFn: () =>
      api.get<ListResponse<TruckingRow>>('/trucking', {
        bill_customer_id: billCustomerId,
        warehouse_id: warehouseId,
        date_from: dateFrom,
        date_to: dateTo,
        unbilled_only: 'true',
        include_invoice_id: isEdit && invoiceId ? invoiceId : undefined,
        page_size: 200,
      }),
  });

  React.useEffect(() => {
    if (isEdit) return;
    setSelectedProjects((eligibleProjects?.items ?? []).map((p) => p.id));
  }, [eligibleProjects, isEdit]);
  React.useEffect(() => {
    if (isEdit) return;
    setSelectedTrucking((eligibleTrucking?.items ?? []).map((t) => t.id));
  }, [eligibleTrucking, isEdit]);

  const onSave = async () => {
    if (!billCustomerId || !warehouseId) return;
    if (selectedProjects.length + selectedTrucking.length === 0) {
      message.error('Select at least one project or trucking row.');
      return;
    }
    try {
      if (isEdit && invoiceId) {
        await api.patch(`/invoices/${invoiceId}`, {
          version: invoiceVersion,
          date_from: dateFrom,
          date_to: dateTo,
          description: description || null,
          project_ids: selectedProjects,
          trucking_ids: selectedTrucking,
          billable_charge_ids: [],
        });
        message.success('Invoice updated.');
        navigate(`/invoices/view/${invoiceId}`);
        return;
      }
      const custName = billCustomers?.items.find((c) => c.id === billCustomerId)?.name ?? billCustomerId;
      const created = await api.post<{ id: number }>('/invoices', {
        bill_customer_id: billCustomerId,
        bill_customer_name: custName,
        warehouse_id: warehouseId,
        date_from: dateFrom,
        date_to: dateTo,
        description,
        project_ids: selectedProjects,
        trucking_ids: selectedTrucking,
      });
      message.success('Local invoice composed.');
      navigate(`/invoices/view/${created.id}`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Failed to save invoice.');
    }
  };

  if (isEdit && loadingInvoice) {
    return <Card loading title="Edit Local Invoice" />;
  }

  if (
    isEdit &&
    existingInvoice &&
    existingInvoice.push_status !== 'none' &&
    existingInvoice.push_status !== 'failed'
  ) {
    return (
      <Card title="Edit Local Invoice">
        <Alert
          type="warning"
          showIcon
          message="Only unpushed invoices can be edited. Open the view page or use lock override workflows for pushed invoices."
        />
        <Link to={`/invoices/view/${invoiceId}`}>Back to invoice</Link>
      </Card>
    );
  }

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card title={isEdit ? 'Edit Local Invoice' : 'Compose Local Invoice'}>
        <Space wrap className="whrep-mb-16">
          <Select
            placeholder="Select Bill.com Customer"
            showSearch
            optionFilterProp="label"
            style={{ width: 260 }}
            disabled={isEdit}
            value={billCustomerId || undefined}
            onChange={setBillCustomerId}
            options={(billCustomers?.items ?? []).map((c) => ({ label: c.name, value: c.id }))}
          />
          <Select
            placeholder="Select Warehouse"
            style={{ width: 200 }}
            disabled={isEdit}
            value={warehouseId}
            onChange={setWarehouseId}
            options={(whData?.items ?? []).map((w) => ({ label: w.name, value: w.id }))}
          />
          <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          <Input
            placeholder="Optional local description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            style={{ width: 260 }}
          />
        </Space>
        <Button
          type="primary"
          disabled={selectedProjects.length + selectedTrucking.length === 0}
          onClick={onSave}
        >
          {isEdit ? 'Save Changes' : 'Save Local Invoice'} ({selectedProjects.length + selectedTrucking.length}{' '}
          selected)
        </Button>
        {isEdit && <Link to={`/invoices/view/${invoiceId}`}>Cancel</Link>}
      </Card>
      <Card title="Eligible Unbilled Projects">
        <Table
          rowKey="id"
          pagination={false}
          rowSelection={{
            selectedRowKeys: selectedProjects,
            onChange: (keys) => setSelectedProjects(keys as number[]),
          }}
          dataSource={eligibleProjects?.items ?? []}
          columns={[
            { title: 'ID', dataIndex: 'id' },
            { title: 'Notes', dataIndex: 'notes' },
            { title: 'Total', dataIndex: 'total', render: formatCurrency },
          ]}
        />
      </Card>
      <Card title="Eligible Unbilled Trucking">
        <Table
          rowKey="id"
          pagination={false}
          rowSelection={{
            selectedRowKeys: selectedTrucking,
            onChange: (keys) => setSelectedTrucking(keys as number[]),
          }}
          dataSource={eligibleTrucking?.items ?? []}
          columns={[
            { title: 'ID', dataIndex: 'id' },
            { title: 'Extensiv ID', dataIndex: 'extensiv_transaction_id' },
            { title: 'Price Billed', dataIndex: 'price_billed', render: formatCurrency },
          ]}
        />
      </Card>
    </Space>
  );
}

export function InvoiceViewPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const [pushOpen, setPushOpen] = useState(false);
  const [selectedDraft, setSelectedDraft] = useState<string>('');

  const { data, isLoading } = useQuery({
    queryKey: ['invoice', id],
    queryFn: () => api.get<InvoiceRow>(`/invoices/${id}`),
  });

  const canPush = hasPermission('invoices.push') && hasPermission('bill.catalog.read');
  const { data: drafts } = useQuery({
    queryKey: ['bill-drafts', data?.bill_customer_id],
    enabled: pushOpen && !!data?.bill_customer_id && canPush,
    queryFn: () => api.get<{ items: BillDraft[] }>('/bill/invoices', { customer_id: data!.bill_customer_id }),
  });

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card
        title={`Invoice #${id}`}
        loading={isLoading}
        extra={
          <Space>
            {hasPermission('invoices.manage') &&
              data &&
              (data.push_status === 'none' || data.push_status === 'failed') && (
                <Link to={`/invoices/edit/${id}`}>
                  <Button>Edit</Button>
                </Link>
              )}
            {canPush && data && (data.push_status === 'none' || data.push_status === 'failed') && (
              <Button type="primary" onClick={() => setPushOpen(true)}>
                Push to Bill.com
              </Button>
            )}
            <Link to="/invoices">Back</Link>
          </Space>
        }
      >
        {data?.push_error && (
          <Alert type="error" showIcon className="whrep-mb-16" message={`Last push error: ${data.push_error}`} />
        )}
        {data && (
          <Descriptions bordered column={2}>
            <Descriptions.Item label="Client">{data.bill_customer_name}</Descriptions.Item>
            <Descriptions.Item label="Warehouse">{data.warehouse_name}</Descriptions.Item>
            <Descriptions.Item label="Date Range">
              {formatDateMMDDYYYY(data.date_from)} – {formatDateMMDDYYYY(data.date_to)}
            </Descriptions.Item>
            <Descriptions.Item label="Total">{formatCurrency(data.total)}</Descriptions.Item>
            <Descriptions.Item label="Push Status"><StatusTag status={data.push_status} /></Descriptions.Item>
            <Descriptions.Item label="Bill.com Invoice #">{data.invoice_number_in_bill || '—'}</Descriptions.Item>
            <Descriptions.Item label="Description" span={2}>{data.description || '—'}</Descriptions.Item>
          </Descriptions>
        )}
      </Card>

      <Card title="Linked Projects">
        <Table
          rowKey="id"
          pagination={false}
          dataSource={data?.projects ?? []}
          columns={[
            { title: 'ID', dataIndex: 'id' },
            { title: 'Notes', dataIndex: 'notes' },
            { title: 'Total', dataIndex: 'total', render: formatCurrency },
          ]}
        />
      </Card>

      <Card title="Linked Trucking">
        <Table
          rowKey="id"
          pagination={false}
          dataSource={data?.trucking ?? []}
          columns={[
            { title: 'ID', dataIndex: 'id' },
            { title: 'Description', dataIndex: 'description' },
            { title: 'Price Billed', dataIndex: 'priceBilled', render: formatCurrency },
          ]}
        />
      </Card>

      <Modal
        title="Push Invoice Lines to Bill.com Draft"
        open={pushOpen}
        onCancel={() => setPushOpen(false)}
        okButtonProps={{ disabled: !selectedDraft }}
        onOk={async () => {
          try {
            await api.post(`/invoices/${id}/push-to-bill`, {
              bill_draft_invoice_id: selectedDraft,
              idempotency_key: `inv-${id}-${selectedDraft}-${Date.now()}`,
            });
            message.success('Invoice pushed to Bill.com draft.');
            setPushOpen(false);
            qc.invalidateQueries({ queryKey: ['invoice', id] });
          } catch (err) {
            message.error(err instanceof Error ? err.message : 'Push failed.');
          }
        }}
      >
        <Select
          placeholder="Choose a Bill.com draft invoice"
          style={{ width: '100%' }}
          value={selectedDraft || undefined}
          onChange={setSelectedDraft}
          options={(drafts?.items ?? []).map((d) => ({
            label: `${d.invoiceNumber} (Date: ${d.invoiceDate}, Due: ${d.dueDate})`,
            value: d.id,
          }))}
        />
      </Modal>
    </Space>
  );
}

// ======================== EXTENSIV CHARGES ========================
export function ExtensivChargesPage() {
  const [form] = Form.useForm();
  return (
    <Card title="Extensiv Charges CSV Export">
      <Form
        form={form}
        layout="vertical"
        style={{ maxWidth: 680 }}
        onFinish={async (vals) => {
          try {
            const payload = {
              ...vals,
              warehouses: vals.warehouses ? String(vals.warehouses).split(',').map((s) => s.trim()).filter(Boolean) : undefined,
              statuses: vals.statuses ? String(vals.statuses).split(',').map((s) => s.trim()).filter(Boolean) : undefined,
              charge_ids: vals.charge_ids ? String(vals.charge_ids).split(',').map((s) => s.trim()).filter(Boolean) : undefined,
            };
            await api.download('/extensiv/charges-csv', {
              method: 'POST',
              body: payload,
              fallbackFilename: 'extensiv-charges.csv',
            });
            message.success('Extensiv CSV exported.');
          } catch (err) {
            message.error(err instanceof Error ? err.message : 'Export failed.');
          }
        }}
      >
        <Space wrap>
          <Form.Item name="warehouses" label="Warehouses (comma-separated)">
            <Input />
          </Form.Item>
          <Form.Item name="transaction_type" label="Transaction Type">
            <Input />
          </Form.Item>
          <Form.Item name="statuses" label="Statuses (comma-separated)">
            <Input />
          </Form.Item>
          <Form.Item name="category" label="Category">
            <Input />
          </Form.Item>
        </Space>
        <Space wrap>
          <Form.Item name="created_from" label="Created From">
            <Input type="date" />
          </Form.Item>
          <Form.Item name="created_to" label="Created To">
            <Input type="date" />
          </Form.Item>
          <Form.Item name="confirmed_from" label="Confirmed From">
            <Input type="date" />
          </Form.Item>
          <Form.Item name="confirmed_to" label="Confirmed To">
            <Input type="date" />
          </Form.Item>
        </Space>
        <Space wrap>
          <Form.Item name="customer_name" label="Customer Name">
            <Input />
          </Form.Item>
          <Form.Item name="customer_id" label="Customer ID">
            <Input />
          </Form.Item>
          <Form.Item name="invoice_number" label="Invoice #">
            <Input />
          </Form.Item>
          <Form.Item name="transaction_id" label="Transaction ID">
            <Input />
          </Form.Item>
        </Space>
        <Button type="primary" htmlType="submit">
          Export Charges CSV
        </Button>
      </Form>
    </Card>
  );
}

// ======================== WMS EVENT STREAM & BILLING CODES ========================
interface WmsConnectionRow {
  id: number;
  name: string;
  provider_type: string;
  status: string;
  config: Record<string, unknown>;
  created_at: string;
}

export function WmsBillingEventsPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const [connectionModalOpen, setConnectionModalOpen] = useState(false);
  const [rotateConn, setRotateConn] = useState<WmsConnectionRow | null>(null);
  const [createConnForm] = Form.useForm();
  const [rotateForm] = Form.useForm();

  const canManageWms = hasPermission('integrations.wms.manage');
  const { data: connectionsData, isLoading: connectionsLoading } = useQuery({
    queryKey: ['wms-connections'],
    enabled: canManageWms,
    queryFn: () => api.get<{ items: WmsConnectionRow[] }>('/wms-connections'),
  });

  const { data: eventsData, isLoading } = useQuery({
    queryKey: ['wms-events'],
    queryFn: () => api.get<ListResponse<Record<string, unknown>, { stream_backlog: number }>>('/wms-events'),
  });
  const { data: categories } = useQuery({
    queryKey: ['billing-categories'],
    enabled: hasPermission('billing.codes.view'),
    queryFn: () => api.get<{ items: Array<{ id: number; code: string; name: string; description: string }> }>('/billing-categories'),
  });
  const { data: codes } = useQuery({
    queryKey: ['billing-codes'],
    enabled: hasPermission('billing.codes.view'),
    queryFn: () =>
      api.get<{
        items: Array<{ id: number; code: string; name: string; category_name: string; default_rate: string; unit_of_measure: string }>;
      }>('/billing-codes'),
  });

  return (
    <Card
      title="WMS Event Stream & Billing Classification"
      extra={
        <Space>
          <Tag color="blue">Stream Backlog: {eventsData?.summary?.stream_backlog ?? 0}</Tag>
          {hasPermission('billing.events.reprocess') && (
            <Button
              onClick={async () => {
                const res = await api.post<{ queued_for_reprocess: number }>('/wms-events/reprocess', {});
                message.success(`Queued ${res.queued_for_reprocess} event(s) for re-classification.`);
                qc.invalidateQueries({ queryKey: ['wms-events'] });
              }}
            >
              Reprocess Unclassified / DLQ
            </Button>
          )}
        </Space>
      }
    >
      <Tabs
        items={[
          {
            key: 'events',
            label: 'Event Stream',
            children: (
              <Table
                rowKey="id"
                loading={isLoading}
                dataSource={eventsData?.items ?? []}
                columns={[
                  { title: 'Event ID', dataIndex: 'externalEventId' },
                  { title: 'Type', dataIndex: 'eventType' },
                  { title: 'Occurred At', dataIndex: 'occurredAt' },
                  { title: 'Status', dataIndex: 'processingStatus', render: (s: string) => <StatusTag status={s} /> },
                  { title: 'Error', dataIndex: 'errorMessage', render: (v) => v || '—' },
                ]}
              />
            ),
          },
          {
            key: 'categories',
            label: 'Billing Categories',
            children: (
              <Table
                rowKey="id"
                pagination={false}
                dataSource={categories?.items ?? []}
                columns={[
                  { title: 'Code', dataIndex: 'code' },
                  { title: 'Name', dataIndex: 'name' },
                  { title: 'Description', dataIndex: 'description' },
                ]}
              />
            ),
          },
          {
            key: 'codes',
            label: 'Billing Codes',
            children: (
              <Table
                rowKey="id"
                pagination={false}
                dataSource={codes?.items ?? []}
                columns={[
                  { title: 'Code', dataIndex: 'code' },
                  { title: 'Name', dataIndex: 'name' },
                  { title: 'Category', dataIndex: 'category_name' },
                  { title: 'UOM', dataIndex: 'unit_of_measure' },
                  { title: 'Default Rate', dataIndex: 'default_rate', render: formatCurrency },
                ]}
              />
            ),
          },
          ...(canManageWms
            ? [
                {
                  key: 'connections',
                  label: 'WMS Connections',
                  children: (
                    <>
                      <Space className="whrep-mb-16">
                        <Button type="primary" onClick={() => setConnectionModalOpen(true)}>
                          New Connection
                        </Button>
                        <Typography.Text type="secondary">
                          Rotate webhook signing secrets here for connections created before the HMAC fix.
                        </Typography.Text>
                      </Space>
                      <Table
                        rowKey="id"
                        loading={connectionsLoading}
                        dataSource={connectionsData?.items ?? []}
                        columns={[
                          { title: 'ID', dataIndex: 'id', width: 72 },
                          { title: 'Name', dataIndex: 'name' },
                          { title: 'Provider', dataIndex: 'provider_type' },
                          { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
                          {
                            title: 'Ingest URL',
                            render: (_, r) => (
                              <Typography.Text code style={{ fontSize: 11 }}>
                                POST /api/v1/integrations/wms/{r.id}/events
                              </Typography.Text>
                            ),
                          },
                          {
                            title: 'Actions',
                            render: (_, r) => (
                              <Button
                                size="small"
                                onClick={() => {
                                  setRotateConn(r);
                                  rotateForm.resetFields();
                                }}
                              >
                                Rotate webhook secret
                              </Button>
                            ),
                          },
                        ]}
                      />
                    </>
                  ),
                },
              ]
            : []),
        ]}
      />

      <Modal
        title="New WMS Connection"
        open={connectionModalOpen}
        onCancel={() => {
          setConnectionModalOpen(false);
          createConnForm.resetFields();
        }}
        footer={null}
        destroyOnClose
      >
        <Form
          form={createConnForm}
          layout="vertical"
          initialValues={{ status: 'active', provider_type: 'extensiv' }}
          onFinish={async (vals) => {
            await api.post('/wms-connections', vals);
            message.success('WMS connection created.');
            setConnectionModalOpen(false);
            createConnForm.resetFields();
            qc.invalidateQueries({ queryKey: ['wms-connections'] });
          }}
        >
          <Form.Item name="name" label="Name" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="provider_type" label="Provider Type" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="webhook_secret" label="Webhook Signing Secret (min 16 chars)" rules={[{ min: 16 }]}>
            <Input.Password placeholder="Optional — required for HMAC webhooks" />
          </Form.Item>
          <Form.Item name="status" label="Status" rules={[{ required: true }]}>
            <Select options={[{ label: 'Active', value: 'active' }, { label: 'Inactive', value: 'inactive' }]} />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            Create
          </Button>
        </Form>
      </Modal>

      <Modal
        title={rotateConn ? `Rotate webhook secret — ${rotateConn.name}` : 'Rotate webhook secret'}
        open={Boolean(rotateConn)}
        onCancel={() => setRotateConn(null)}
        footer={null}
        destroyOnClose
      >
        <Alert
          type="info"
          showIcon
          className="whrep-mb-16"
          message="Set a new raw signing secret. Existing integrations must update their HMAC signature to match."
        />
        <Form
          form={rotateForm}
          layout="vertical"
          onFinish={async (vals) => {
            if (!rotateConn) return;
            await api.patch(`/wms-connections/${rotateConn.id}`, { webhook_secret: vals.webhook_secret });
            message.success('Webhook signing secret updated.');
            setRotateConn(null);
            qc.invalidateQueries({ queryKey: ['wms-connections'] });
          }}
        >
          <Form.Item
            name="webhook_secret"
            label="New webhook signing secret"
            rules={[{ required: true, min: 16, max: 256 }]}
          >
            <Input.Password />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            Save secret
          </Button>
        </Form>
      </Modal>
    </Card>
  );
}
