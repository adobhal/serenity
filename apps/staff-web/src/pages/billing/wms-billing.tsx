import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Form, Input, InputNumber, Modal, Select, Space, Table, Tabs, Tag, Typography, message } from 'antd';
import { api, type ListResponse } from '@whrep/api-client';
import { StatusTag, formatCurrency, useAuth } from '@whrep/ui';

// ======================== WMS EVENT STREAM & BILLING CODES ========================
interface WmsConnectionRow {
  id: number;
  name: string;
  provider_type: string;
  status: string;
  config: Record<string, unknown>;
  created_at: string;
}

interface WmsEventRow {
  id: number;
  wms_connection_id: number;
  external_event_id: string;
  event_type: string;
  occurred_at: string;
  processing_status: string;
  error_message: string | null;
}

interface BillingCategoryRow {
  id: number;
  code: string;
  name: string;
  description: string | null;
  is_active: boolean;
}

interface BillingCodeRow {
  id: number;
  category_id: number;
  category_name: string;
  code: string;
  name: string;
  unit_of_measure: string;
  default_rate: string;
  is_active: boolean;
}

interface BillingRuleRow {
  id: number;
  name: string;
  priority: number;
  event_type: string;
  billing_category_name: string;
  billing_code: string;
  billing_code_name: string;
  quantity_field: string;
  rate_override: string | null;
  is_active: boolean;
}

export function WmsBillingEventsPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const [eventPage, setEventPage] = useState(1);
  const [eventStatusFilter, setEventStatusFilter] = useState<string>('');
  const [connectionModalOpen, setConnectionModalOpen] = useState(false);
  const [rotateConn, setRotateConn] = useState<WmsConnectionRow | null>(null);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [codeModalOpen, setCodeModalOpen] = useState(false);
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [createConnForm] = Form.useForm();
  const [rotateForm] = Form.useForm();
  const [catForm] = Form.useForm();
  const [codeForm] = Form.useForm();
  const [ruleForm] = Form.useForm();

  const canManageWms = hasPermission('integrations.wms.manage');
  const canManageCodes = hasPermission('billing.codes.manage');

  const { data: connectionsData, isLoading: connectionsLoading } = useQuery({
    queryKey: ['wms-connections'],
    enabled: canManageWms,
    queryFn: () => api.get<{ items: WmsConnectionRow[] }>('/wms-connections'),
  });

  const { data: eventsData, isLoading } = useQuery({
    queryKey: ['wms-events', eventPage, eventStatusFilter],
    queryFn: () =>
      api.get<ListResponse<WmsEventRow, { stream_backlog: number }>>('/wms-events', {
        page: eventPage,
        status: eventStatusFilter || undefined,
      }),
  });
  const { data: categories } = useQuery({
    queryKey: ['billing-categories'],
    enabled: hasPermission('billing.codes.view'),
    queryFn: () => api.get<{ items: BillingCategoryRow[] }>('/billing-categories'),
  });
  const { data: codes } = useQuery({
    queryKey: ['billing-codes'],
    enabled: hasPermission('billing.codes.view'),
    queryFn: () => api.get<{ items: BillingCodeRow[] }>('/billing-codes'),
  });
  const { data: rules } = useQuery({
    queryKey: ['billing-rules'],
    enabled: hasPermission('billing.codes.view'),
    queryFn: () => api.get<{ items: BillingRuleRow[] }>('/billing-rules'),
  });

  const selectedRuleCategoryId = Form.useWatch('billing_category_id', ruleForm) as number | undefined;
  const filteredRuleCodes = (codes?.items ?? []).filter(
    (c) => !selectedRuleCategoryId || c.category_id === selectedRuleCategoryId,
  );

  return (
    <Card
      title="WMS Event Stream & Billing Classification"
      extra={
        <Space>
          <Tag color="blue">Stream Backlog: {eventsData?.summary?.stream_backlog ?? 0}</Tag>
          {hasPermission('billing.events.reprocess') && (
            <Button
              onClick={async () => {
                try {
                  const res = await api.post<{ queued_for_reprocess: number }>('/wms-events/reprocess', {});
                  message.success(`Queued ${res.queued_for_reprocess} event(s) for re-classification.`);
                  qc.invalidateQueries({ queryKey: ['wms-events'] });
                } catch (err) {
                  message.error(err instanceof Error ? err.message : 'Failed to reprocess events.');
                }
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
              <>
                <Space className="whrep-mb-16">
                  <Select
                    placeholder="All Statuses"
                    allowClear
                    style={{ width: 180 }}
                    value={eventStatusFilter || undefined}
                    onChange={(v) => {
                      setEventStatusFilter(v ?? '');
                      setEventPage(1);
                    }}
                    options={['received', 'classified', 'unclassified', 'dead_letter', 'billed'].map((s) => ({
                      label: s,
                      value: s,
                    }))}
                  />
                </Space>
                <Table
                  rowKey="id"
                  loading={isLoading}
                  dataSource={eventsData?.items ?? []}
                  pagination={{
                    current: eventsData?.pagination.page ?? 1,
                    pageSize: eventsData?.pagination.page_size ?? 50,
                    total: eventsData?.pagination.total_items ?? 0,
                    onChange: (p) => setEventPage(p),
                  }}
                  columns={[
                    { title: 'Event ID', dataIndex: 'external_event_id' },
                    { title: 'Type', dataIndex: 'event_type' },
                    { title: 'Occurred At', dataIndex: 'occurred_at' },
                    { title: 'Status', dataIndex: 'processing_status', render: (s: string) => <StatusTag status={s} /> },
                    { title: 'Error', dataIndex: 'error_message', render: (v) => v || '—' },
                  ]}
                />
              </>
            ),
          },
          {
            key: 'categories',
            label: 'Billing Categories',
            children: (
              <>
                {canManageCodes && (
                  <Space className="whrep-mb-16">
                    <Button type="primary" onClick={() => setCatModalOpen(true)}>
                      New Category
                    </Button>
                  </Space>
                )}
                <Table
                  rowKey="id"
                  pagination={false}
                  dataSource={categories?.items ?? []}
                  columns={[
                    { title: 'Code', dataIndex: 'code' },
                    { title: 'Name', dataIndex: 'name' },
                    { title: 'Description', dataIndex: 'description', render: (v) => v || '—' },
                  ]}
                />
              </>
            ),
          },
          {
            key: 'codes',
            label: 'Billing Codes',
            children: (
              <>
                {canManageCodes && (
                  <Space className="whrep-mb-16">
                    <Button type="primary" onClick={() => setCodeModalOpen(true)}>
                      New Billing Code
                    </Button>
                  </Space>
                )}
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
              </>
            ),
          },
          {
            key: 'rules',
            label: 'Classification Rules',
            children: (
              <>
                {canManageCodes && (
                  <Space className="whrep-mb-16">
                    <Button type="primary" onClick={() => setRuleModalOpen(true)}>
                      New Rule
                    </Button>
                  </Space>
                )}
                <Table
                  rowKey="id"
                  pagination={false}
                  dataSource={rules?.items ?? []}
                  columns={[
                    { title: 'Priority', dataIndex: 'priority', width: 85 },
                    { title: 'Name', dataIndex: 'name' },
                    { title: 'Event Type', dataIndex: 'event_type' },
                    { title: 'Category', dataIndex: 'billing_category_name' },
                    { title: 'Code', dataIndex: 'billing_code' },
                    { title: 'Qty Field', dataIndex: 'quantity_field' },
                    { title: 'Rate Override', dataIndex: 'rate_override', render: (v) => (v ? formatCurrency(v) : 'Default') },
                  ]}
                />
              </>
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
        title="New Billing Category"
        open={catModalOpen}
        onCancel={() => {
          setCatModalOpen(false);
          catForm.resetFields();
        }}
        footer={null}
        destroyOnClose
      >
        <Form
          form={catForm}
          layout="vertical"
          onFinish={async (vals) => {
            try {
              await api.post('/billing-categories', vals);
              message.success('Billing category created.');
              setCatModalOpen(false);
              catForm.resetFields();
              qc.invalidateQueries({ queryKey: ['billing-categories'] });
            } catch (err) {
              message.error(err instanceof Error ? err.message : 'Failed to create category.');
            }
          }}
        >
          <Form.Item name="code" label="Code" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="name" label="Name" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="description" label="Description">
            <Input.TextArea rows={2} />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            Create Category
          </Button>
        </Form>
      </Modal>

      <Modal
        title="New Billing Code"
        open={codeModalOpen}
        onCancel={() => {
          setCodeModalOpen(false);
          codeForm.resetFields();
        }}
        footer={null}
        destroyOnClose
      >
        <Form
          form={codeForm}
          layout="vertical"
          initialValues={{ unit_of_measure: 'each', default_rate: 0 }}
          onFinish={async (vals) => {
            try {
              await api.post('/billing-codes', vals);
              message.success('Billing code created.');
              setCodeModalOpen(false);
              codeForm.resetFields();
              qc.invalidateQueries({ queryKey: ['billing-codes'] });
            } catch (err) {
              message.error(err instanceof Error ? err.message : 'Failed to create billing code.');
            }
          }}
        >
          <Form.Item name="category_id" label="Category" rules={[{ required: true }]}>
            <Select options={(categories?.items ?? []).map((c) => ({ label: `${c.code} — ${c.name}`, value: c.id }))} />
          </Form.Item>
          <Form.Item name="code" label="Code" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="name" label="Name" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="unit_of_measure" label="Unit of Measure" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="default_rate" label="Default Rate ($)" rules={[{ required: true }]}>
            <InputNumber min={0} precision={2} style={{ width: '100%' }} />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            Create Code
          </Button>
        </Form>
      </Modal>

      <Modal
        title="New Classification Rule"
        open={ruleModalOpen}
        onCancel={() => {
          setRuleModalOpen(false);
          ruleForm.resetFields();
        }}
        footer={null}
        destroyOnClose
      >
        <Form
          form={ruleForm}
          layout="vertical"
          initialValues={{ priority: 100, quantity_field: 'quantity' }}
          onFinish={async (vals) => {
            try {
              await api.post('/billing-rules', vals);
              message.success('Classification rule created.');
              setRuleModalOpen(false);
              ruleForm.resetFields();
              qc.invalidateQueries({ queryKey: ['billing-rules'] });
            } catch (err) {
              message.error(err instanceof Error ? err.message : 'Failed to create rule.');
            }
          }}
        >
          <Form.Item name="name" label="Rule Name" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="priority" label="Priority (lower runs first)" rules={[{ required: true }]}>
            <InputNumber min={1} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="event_type" label="Event Type" rules={[{ required: true }]}>
            <Input placeholder="e.g. order.picked" />
          </Form.Item>
          <Form.Item name="billing_category_id" label="Billing Category" rules={[{ required: true }]}>
            <Select
              onChange={() => ruleForm.setFieldValue('billing_code_id', undefined)}
              options={(categories?.items ?? []).map((c) => ({ label: `${c.code} — ${c.name}`, value: c.id }))}
            />
          </Form.Item>
          <Form.Item name="billing_code_id" label="Billing Code" rules={[{ required: true }]}>
            <Select options={filteredRuleCodes.map((c) => ({ label: `${c.code} — ${c.name}`, value: c.id }))} />
          </Form.Item>
          <Form.Item name="quantity_field" label="Payload Quantity Field" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="rate_override" label="Rate Override ($ optional)">
            <InputNumber min={0} precision={2} style={{ width: '100%' }} />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            Create Rule
          </Button>
        </Form>
      </Modal>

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
            try {
              await api.post('/wms-connections', vals);
              message.success('WMS connection created.');
              setConnectionModalOpen(false);
              createConnForm.resetFields();
              qc.invalidateQueries({ queryKey: ['wms-connections'] });
            } catch (err) {
              message.error(err instanceof Error ? err.message : 'Failed to create connection.');
            }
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
            try {
              await api.patch(`/wms-connections/${rotateConn.id}`, { webhook_secret: vals.webhook_secret });
              message.success('Webhook signing secret updated.');
              setRotateConn(null);
              qc.invalidateQueries({ queryKey: ['wms-connections'] });
            } catch (err) {
              message.error(err instanceof Error ? err.message : 'Failed to update webhook secret.');
            }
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

