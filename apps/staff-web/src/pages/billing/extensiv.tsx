import React from 'react';
import { Button, Card, Form, Input, Space, message } from 'antd';
import { api } from '@whrep/api-client';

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

