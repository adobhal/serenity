import React from 'react';
import { Button, Card, Form, Input, Space, message } from 'antd';
import { api } from '@whrep/api-client';
import { queueExportJob, shouldQueueAsyncExport } from '../../lib/async-export.js';

function cleanExtensivPayload(vals: Record<string, unknown>): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(vals)) {
    if (key === 'warehouses' || key === 'statuses' || key === 'charge_ids') {
      const arr = raw
        ? String(raw)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
      if (arr.length > 0) payload[key] = arr;
      continue;
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (trimmed) payload[key] = trimmed;
    } else if (raw !== undefined && raw !== null) {
      payload[key] = raw;
    }
  }
  return payload;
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
            const payload = cleanExtensivPayload(vals);
            const createdFrom = payload.created_from as string | undefined;
            const createdTo = payload.created_to as string | undefined;
            const confirmedFrom = payload.confirmed_from as string | undefined;
            const confirmedTo = payload.confirmed_to as string | undefined;
            const hasBoundedCreated = Boolean(createdFrom && createdTo);
            const hasBoundedConfirmed = Boolean(confirmedFrom && confirmedTo);
            const needsAsync =
              (!hasBoundedCreated && !hasBoundedConfirmed) ||
              (hasBoundedCreated && shouldQueueAsyncExport(createdFrom, createdTo)) ||
              (hasBoundedConfirmed && shouldQueueAsyncExport(confirmedFrom, confirmedTo));

            if (needsAsync) {
              await queueExportJob('extensiv', payload);
              return;
            }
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

