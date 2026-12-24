import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Form, Input, InputNumber, Select, Space, Steps, Table, Typography, message } from 'antd';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { PROSPECT_BUSINESS_TYPES } from '@whrep/contracts';
import { useAuth } from '@whrep/ui';
import { useWarehousesLookup } from '../../hooks/useLookups.js';
import { queueExportJob, shouldQueueAsyncExport } from '../../lib/async-export.js';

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
          onClick={async () => {
            try {
              await api.download('/fba-removals/report-by-sku', {
                query: { date_from: dateFrom || undefined, date_to: dateTo || undefined, warehouse_id: warehouseId || undefined },
                fallbackFilename: 'fba-removals-by-sku.csv',
              });
            } catch (err) {
              message.error(err instanceof Error ? err.message : 'Download failed.');
            }
          }}
        >
          Download FBA SKU CSV
        </Button>
      </Card>

      <Card title="Inbound Appointments CSV Export">
        <Button
          type="primary"
          disabled={!hasPermission('inbounds.export')}
          onClick={async () => {
            try {
              const filters = {
                view: 'all',
                date_from: dateFrom || undefined,
                date_to: dateTo || undefined,
                warehouse_id: warehouseId || undefined,
              };
              if (shouldQueueAsyncExport(dateFrom, dateTo, false, 'all')) {
                await queueExportJob('inbounds', filters);
                return;
              }
              await api.download('/inbounds/export', {
                query: filters,
                fallbackFilename: 'inbounds-report.csv',
              });
            } catch (err) {
              message.error(err instanceof Error ? err.message : 'Export failed.');
            }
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
            try {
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
            } catch (err) {
              message.error(err instanceof Error ? err.message : 'Export failed.');
            }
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
          {step < 3 && (
            <Button
              type="primary"
              onClick={async () => {
                const stepFields: Record<number, string[]> = {
                  0: ['business_type', 'contract_period', 'required_start_date'],
                  1: ['pallets_per_month', 'stackable_or_rack', 'total_skus'],
                  2: [
                    'monthly_inbound_amount',
                    'monthly_inbound_units',
                    'outbound_orders_per_month',
                    'skus_per_order',
                    businessType === 'B2B' ? 'wholesale_carton_size' : 'retail_each_size',
                  ],
                };
                try {
                  await form.validateFields(stepFields[step] ?? []);
                  setStep((s) => s + 1);
                } catch {
                  // Ant Design renders inline validation messages
                }
              }}
            >
              Next
            </Button>
          )}
          {step === 3 && <Button type="primary" htmlType="submit">Submit Evaluation</Button>}
        </Space>
      </Form>
    </Card>
  );
}

export function ProspectsListPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);
  const { data, isLoading } = useQuery({
    queryKey: ['prospects', q, page],
    queryFn: () =>
      api.get<ListResponse<{ id: number; business_type: string; submitted_by_name: string; created_at: string }>>(
        '/prospects',
        { q: q || undefined, page },
      ),
  });
  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.set('page', '1');
    setParams(next);
  };
  return (
    <Card title="Prospect Submissions">
      <Space className="whrep-mb-16">
        <Input.Search
          placeholder="Search type, submitter, answers"
          defaultValue={q}
          onSearch={(v) => setParam('q', v)}
          allowClear
          style={{ width: 280 }}
        />
      </Space>
      <Table
        rowKey="id"
        loading={isLoading}
        pagination={{
          current: data?.pagination.page ?? 1,
          pageSize: data?.pagination.page_size ?? 50,
          total: data?.pagination.total_items ?? 0,
          onChange: (p) => setParam('page', String(p)),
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

