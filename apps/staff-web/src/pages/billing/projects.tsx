import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Checkbox, Descriptions, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Table, message } from 'antd';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { BILL_ITEM_TYPES } from '@whrep/contracts';
import { formatCurrency, formatDateMMDDYYYY, useAuth } from '@whrep/ui';
import { useWarehousesLookup } from '../../hooks/useLookups.js';

import type { BillCustomer, BillItem } from './types.js';

// ======================== PROJECTS ========================
export interface ProjectRow {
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
  const dateFrom = params.get('date_from') ?? '';
  const dateTo = params.get('date_to') ?? '';
  const allDates = params.get('all_dates') === 'true';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);
  const [markTarget, setMarkTarget] = useState<ProjectRow | null>(null);
  const [markForm] = Form.useForm();

  const { data: whData } = useWarehousesLookup(true);
  const { data, isLoading } = useQuery({
    queryKey: ['projects', warehouseId, sentToBill, dateFrom, dateTo, allDates, q, page],
    queryFn: () =>
      api.get<ListResponse<ProjectRow>>('/projects', {
        warehouse_id: warehouseId || undefined,
        sent_to_bill: sentToBill || undefined,
        date_from: !allDates ? dateFrom || undefined : undefined,
        date_to: !allDates ? dateTo || undefined : undefined,
        all_dates: allDates ? 'true' : undefined,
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
        <Input
          type="date"
          disabled={allDates}
          value={dateFrom}
          onChange={(e) => setParam('date_from', e.target.value)}
          style={{ width: 150 }}
        />
        <Input
          type="date"
          disabled={allDates}
          value={dateTo}
          onChange={(e) => setParam('date_to', e.target.value)}
          style={{ width: 150 }}
        />
        <Checkbox checked={allDates} onChange={(e) => setParam('all_dates', e.target.checked ? 'true' : '')}>
          All dates
        </Checkbox>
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
                {hasPermission('projects.manage') &&
                  hasPermission('billing.lock.override') &&
                  r.billed_manually &&
                  !r.invoice_id && (
                    <Popconfirm
                      title="Unmark this project as billed?"
                      onConfirm={async () => {
                        try {
                          await api.patch(`/projects/${r.id}`, {
                            version: r.version,
                            unmark_billed: true,
                          });
                          message.success('Project unmarked as billed.');
                          qc.invalidateQueries({ queryKey: ['projects'] });
                        } catch (err) {
                          message.error(err instanceof Error ? err.message : 'Failed to unmark billed.');
                        }
                      }}
                    >
                      <Button size="small" type="link">
                        Unmark Billed
                      </Button>
                    </Popconfirm>
                  )}
                {hasPermission('projects.manage') &&
                  (!r.billed_manually || hasPermission('billing.lock.override')) && (
                    <Popconfirm
                      title="Delete this project?"
                      onConfirm={async () => {
                        try {
                          await api.delete(`/projects/${r.id}`);
                          message.success('Project deleted.');
                          qc.invalidateQueries({ queryKey: ['projects'] });
                        } catch (err) {
                          message.error(err instanceof Error ? err.message : 'Failed to delete project.');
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
            try {
              await api.post(`/projects/${markTarget.id}/mark-billed`, vals);
              message.success('Project marked as billed.');
              setMarkTarget(null);
              markForm.resetFields();
              qc.invalidateQueries({ queryKey: ['projects'] });
            } catch (err) {
              message.error(err instanceof Error ? err.message : 'Failed to mark project billed.');
            }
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
  const { me, hasPermission } = useAuth();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [newItemOpen, setNewItemOpen] = useState(false);
  const [newItemForm] = Form.useForm();

  const canAssignLead = hasPermission('projects.lead.assign');
  const { data: whData } = useWarehousesLookup(true);
  const { data: staffUsers } = useQuery({
    queryKey: ['users-lookup'],
    enabled: canAssignLead,
    queryFn: () => api.get<{ items: Array<{ id: number; name: string; email: string }> }>('/users/lookup'),
  });
  const { data: billCustomers } = useQuery({
    queryKey: ['bill-customers'],
    queryFn: () => api.get<{ items: BillCustomer[] }>('/bill/customers'),
    staleTime: 10 * 60_000,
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
    else if (mode === 'create' && me?.warehouse_scope === 'restricted' && me.assigned_warehouses.length === 1) {
      form.setFieldValue('warehouse_id', me.assigned_warehouses[0]!.id);
    }
  }, [existing, form, me, mode]);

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
          <Button
            onClick={async () => {
              try {
                await api.get('/bill/items', { force_refresh: 'true' });
                await refetchItems();
                message.success('Bill.com items refreshed.');
              } catch (err) {
                message.error(err instanceof Error ? err.message : 'Failed to refresh Bill.com items.');
              }
            }}
          >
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
              disabled={mode === 'edit' && Boolean(existing?.invoice_id)}
              options={(billCustomers?.items ?? []).map((c) => ({ label: c.name, value: c.id }))}
            />
          </Form.Item>
          <Form.Item name="warehouse_id" label="Warehouse" rules={[{ required: true }]}>
            <Select
              style={{ width: 200 }}
              disabled={
                (mode === 'edit' && Boolean(existing?.invoice_id)) ||
                (me?.warehouse_scope === 'restricted' && me.assigned_warehouses.length === 1)
              }
              options={(whData?.items ?? []).map((w) => ({ label: w.name, value: w.id }))}
            />
          </Form.Item>
          {canAssignLead && (
            <Form.Item name="lead_user_id" label="Project Lead">
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                style={{ width: 220 }}
                options={(staffUsers?.items ?? []).map((u) => ({ label: u.name, value: u.id }))}
              />
            </Form.Item>
          )}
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
            try {
              await api.post('/bill/items', vals);
              message.success('Bill.com item created.');
              setNewItemOpen(false);
              newItemForm.resetFields();
              qc.invalidateQueries({ queryKey: ['bill-items'] });
            } catch (err) {
              message.error(err instanceof Error ? err.message : 'Failed to create Bill.com item.');
            }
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

