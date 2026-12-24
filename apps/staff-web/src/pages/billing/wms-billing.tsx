import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Form, Input, Modal, Select, Space, Table, Tabs, Tag, Typography, message } from 'antd';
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

