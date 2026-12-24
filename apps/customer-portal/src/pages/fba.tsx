import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, Descriptions, Input, Select, Space, Table, Tag } from 'antd';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { StatusTag, formatDateMMDDYYYY } from '@whrep/ui';

interface PortalFbaRemoval {
  id: number;
  warehouse_name: string;
  reference: string;
  status: string;
  skus?: Array<{
    id: number;
    sku: string;
    quantity: number;
    box_size: string;
    boxes: number;
    total_received_qty: number;
    is_complete_match: boolean;
  }>;
  receipts?: Array<{
    id: number;
    received_date: string;
    tracking: string;
    amazon_barcode: string;
    stated_qty: number;
    received_qty: number;
    damaged_qty: number;
    missing_qty: number;
  }>;
}

export function PortalFbaList() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'All';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);

  const { data, isLoading } = useQuery({
    queryKey: ['portal-fba', status, q, page],
    queryFn: () =>
      api.get<ListResponse<PortalFbaRemoval>>('/portal/fba-removals', {
        status: status === 'All' ? undefined : status,
        q,
        page,
      }),
  });

  const updateParam = (key: string, val: string) => {
    const next = new URLSearchParams(params);
    if (val) next.set(key, val);
    else next.delete(key);
    if (key !== 'page') next.set('page', '1');
    setParams(next);
  };

  return (
    <Card title="My FBA Removals">
      <Space wrap className="whrep-mb-16">
        <Select
          value={status}
          onChange={(v) => updateParam('status', v)}
          style={{ width: 140 }}
          options={['All', 'Open', 'Complete', 'Canceled'].map((v) => ({ label: v, value: v }))}
        />
        <Input.Search
          placeholder="Search reference or warehouse"
          defaultValue={q}
          onSearch={(v) => updateParam('q', v)}
          allowClear
          style={{ width: 240 }}
        />
      </Space>
      <Table
        rowKey="id"
        loading={isLoading}
        scroll={{ x: 600 }}
        dataSource={data?.items ?? []}
        pagination={{
          current: data?.pagination.page ?? 1,
          pageSize: data?.pagination.page_size ?? 50,
          total: data?.pagination.total_items ?? 0,
          onChange: (p) => updateParam('page', String(p)),
        }}
        columns={[
          { title: 'Reference', dataIndex: 'reference' },
          { title: 'Warehouse', dataIndex: 'warehouse_name' },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          { title: 'Action', render: (_, r) => <Link to={`/fba-removals/${r.id}`}>View</Link> },
        ]}
      />
    </Card>
  );
}

export function PortalFbaDetail() {
  const { id } = useParams();
  const { data, isLoading } = useQuery({
    queryKey: ['portal-fba-detail', id],
    queryFn: () => api.get<PortalFbaRemoval>(`/portal/fba-removals/${id}`),
  });
  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card title={`FBA Removal: ${data?.reference ?? id}`} loading={isLoading} extra={<Link to="/fba-removals">Back</Link>}>
        {data && (
          <Descriptions bordered column={{ xs: 1, sm: 2 }}>
            <Descriptions.Item label="Reference">{data.reference}</Descriptions.Item>
            <Descriptions.Item label="Warehouse">{data.warehouse_name}</Descriptions.Item>
            <Descriptions.Item label="Status">
              <StatusTag status={data.status} />
            </Descriptions.Item>
          </Descriptions>
        )}
      </Card>
      <Card title="SKUs & Receipt Progress">
        <Table
          rowKey="id"
          pagination={false}
          scroll={{ x: 600 }}
          dataSource={data?.skus ?? []}
          columns={[
            { title: 'SKU', dataIndex: 'sku' },
            { title: 'Expected Qty', dataIndex: 'quantity' },
            { title: 'Received + Damaged', dataIndex: 'total_received_qty' },
            { title: 'Box Size', dataIndex: 'box_size' },
            { title: 'Boxes', dataIndex: 'boxes' },
            {
              title: 'Progress',
              render: (_, s) =>
                s.is_complete_match ? (
                  <Tag color="green">Matched</Tag>
                ) : (
                  <Tag color="orange">In Progress / Mismatch</Tag>
                ),
            },
          ]}
        />
      </Card>
      <Card title="Receipts">
        <Table
          rowKey="id"
          pagination={false}
          scroll={{ x: 600 }}
          dataSource={data?.receipts ?? []}
          columns={[
            { title: 'Received Date', dataIndex: 'received_date', render: formatDateMMDDYYYY },
            { title: 'Tracking', dataIndex: 'tracking' },
            { title: 'Amazon Barcode', dataIndex: 'amazon_barcode' },
            { title: 'Stated', dataIndex: 'stated_qty' },
            { title: 'Received', dataIndex: 'received_qty' },
            { title: 'Damaged', dataIndex: 'damaged_qty' },
            { title: 'Missing', dataIndex: 'missing_qty' },
          ]}
        />
      </Card>
    </Space>
  );
}

