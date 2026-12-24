import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Checkbox, Descriptions, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Table, message } from 'antd';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { TRUCKING_DELIVERY_STATUSES } from '@whrep/contracts';
import { formatCurrency, useAuth } from '@whrep/ui';
import { useWarehousesLookup } from '../../hooks/useLookups.js';

import type { BillCustomer } from './types.js';

// ======================== TRUCKING ========================
export interface TruckingRow {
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
  is_locked?: boolean;
  version: number;
}

export function TruckingListPage() {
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
  const canSeeCosts = hasPermission('trucking.costs.view');
  const [markTarget, setMarkTarget] = useState<TruckingRow | null>(null);
  const [markForm] = Form.useForm();

  const { data: whData } = useWarehousesLookup(true);
  const { data, isLoading } = useQuery({
    queryKey: ['trucking', warehouseId, sentToBill, dateFrom, dateTo, allDates, q, page],
    queryFn: () =>
      api.get<ListResponse<TruckingRow>>('/trucking', {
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
      title="Trucking"
      extra={
        hasPermission('trucking.manage') &&
        canSeeCosts && (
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
                {hasPermission('trucking.manage') && canSeeCosts && <Link to={`/trucking/edit/${r.id}`}>Edit</Link>}
                {hasPermission('trucking.manage') && !r.billed_manually && !r.invoice_id && (
                  <Button size="small" type="link" onClick={() => setMarkTarget(r)}>
                    Mark Billed
                  </Button>
                )}
                {hasPermission('trucking.manage') &&
                  canSeeCosts &&
                  hasPermission('billing.lock.override') &&
                  r.billed_manually &&
                  !r.invoice_id && (
                    <Popconfirm
                      title="Unmark this trucking record as billed?"
                      onConfirm={async () => {
                        try {
                          await api.patch(`/trucking/${r.id}`, {
                            version: r.version,
                            unmark_billed: true,
                          });
                          message.success('Trucking record unmarked as billed.');
                          qc.invalidateQueries({ queryKey: ['trucking'] });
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
                {hasPermission('trucking.manage') &&
                  (!r.billed_manually || hasPermission('billing.lock.override')) && (
                    <Popconfirm
                      title="Delete this trucking record?"
                      onConfirm={async () => {
                        try {
                          await api.delete(`/trucking/${r.id}`);
                          message.success('Trucking record deleted.');
                          qc.invalidateQueries({ queryKey: ['trucking'] });
                        } catch (err) {
                          message.error(err instanceof Error ? err.message : 'Failed to delete trucking record.');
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
        title={`Mark Trucking #${markTarget?.id} as Billed`}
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
              await api.post(`/trucking/${markTarget.id}/mark-billed`, vals);
              message.success('Trucking record marked as billed.');
              setMarkTarget(null);
              markForm.resetFields();
              qc.invalidateQueries({ queryKey: ['trucking'] });
            } catch (err) {
              message.error(err instanceof Error ? err.message : 'Failed to mark trucking billed.');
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

export function TruckingFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { me } = useAuth();
  const [form] = Form.useForm();
  const { data: whData } = useWarehousesLookup(true);
  const { data: billCustomers } = useQuery({
    queryKey: ['bill-customers'],
    queryFn: () => api.get<{ items: BillCustomer[] }>('/bill/customers'),
    staleTime: 10 * 60_000,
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
    } else if (mode === 'create' && me?.warehouse_scope === 'restricted' && me.assigned_warehouses.length === 1) {
      form.setFieldValue('warehouse_id', me.assigned_warehouses[0]!.id);
    }
  }, [existing, form, me, mode]);

  return (
    <Card title={mode === 'create' ? 'New Trucking Charge' : `Edit Trucking #${id}`} loading={isLoading}>
      {existing?.is_locked && (
        <Alert
          type="warning"
          showIcon
          className="whrep-mb-16"
          message="This trucking record is billing-locked. Saving requires billing.lock.override and changes are local only (not synced to Bill.com)."
        />
      )}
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

