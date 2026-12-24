import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Descriptions, Input, Select, Space, Table, message } from 'antd';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { StatusTag, formatDateMMDDYYYY, useAuth } from '@whrep/ui';

interface PortalOutbound {
  id: number;
  warehouse_name: string | null;
  fba_id: string;
  arn: string | null;
  pick_done_date: string;
  pick_up_date: string;
  carrier: string | null;
  pallets: number;
  status: string;
  notes: string | null;
  has_delivery_file: boolean;
  delivery_original_name: string | null;
}

export function PortalOutboundsList() {
  const [params, setParams] = useSearchParams();
  const { hasPermission } = useAuth();
  const status = params.get('status') ?? 'All';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);

  const { data, isLoading } = useQuery({
    queryKey: ['portal-outbounds', status, q, page],
    queryFn: () =>
      api.get<ListResponse<PortalOutbound>>('/portal/outbounds', {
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
    <Card title="My Outbound Shipments">
      <Space wrap className="whrep-mb-16">
        <Select
          value={status}
          onChange={(v) => updateParam('status', v)}
          style={{ width: 140 }}
          options={['All', 'Pending', 'Shipped', 'Canceled'].map((v) => ({ label: v, value: v }))}
        />
        <Input.Search
          placeholder="Search FBA ID, ARN, carrier"
          defaultValue={q}
          onSearch={(v) => updateParam('q', v)}
          allowClear
          style={{ width: 240 }}
        />
      </Space>
      <Table
        rowKey="id"
        loading={isLoading}
        scroll={{ x: 700 }}
        dataSource={data?.items ?? []}
        pagination={{
          current: data?.pagination.page ?? 1,
          pageSize: data?.pagination.page_size ?? 50,
          total: data?.pagination.total_items ?? 0,
          onChange: (p) => updateParam('page', String(p)),
        }}
        columns={[
          { title: 'FBA ID', dataIndex: 'fba_id' },
          { title: 'ARN', dataIndex: 'arn', render: (v) => v || '—' },
          { title: 'Pick Up', dataIndex: 'pick_up_date', render: formatDateMMDDYYYY },
          { title: 'Carrier', dataIndex: 'carrier', render: (v) => v || '—' },
          { title: 'Pallets', dataIndex: 'pallets' },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          {
            title: 'POD',
            render: (_, r) =>
              r.has_delivery_file && hasPermission('portal.outbounds.download') ? (
                <Button
                  size="small"
                  onClick={async () => {
                    try {
                      await api.download(`/portal/outbounds/${r.id}/delivery`, {
                        fallbackFilename: r.delivery_original_name ?? 'pod.pdf',
                      });
                    } catch (err) {
                      message.error(err instanceof Error ? err.message : 'Download failed.');
                    }
                  }}
                >
                  Download
                </Button>
              ) : (
                '—'
              ),
          },
          { title: 'Action', render: (_, r) => <Link to={`/outbounds/${r.id}`}>View</Link> },
        ]}
      />
    </Card>
  );
}

export function PortalOutboundDetail() {
  const { id } = useParams();
  const { hasPermission } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ['portal-outbound', id],
    queryFn: () => api.get<PortalOutbound>(`/portal/outbounds/${id}`),
  });
  return (
    <Card title={`Outbound Shipment #${id}`} loading={isLoading} extra={<Link to="/outbounds">Back</Link>}>
      {data && (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Descriptions bordered column={{ xs: 1, sm: 2 }}>
            <Descriptions.Item label="FBA ID">{data.fba_id}</Descriptions.Item>
            <Descriptions.Item label="ARN">{data.arn || '—'}</Descriptions.Item>
            <Descriptions.Item label="Pick Done">{formatDateMMDDYYYY(data.pick_done_date)}</Descriptions.Item>
            <Descriptions.Item label="Pick Up">{formatDateMMDDYYYY(data.pick_up_date)}</Descriptions.Item>
            <Descriptions.Item label="Warehouse">{data.warehouse_name || '—'}</Descriptions.Item>
            <Descriptions.Item label="Carrier">{data.carrier || '—'}</Descriptions.Item>
            <Descriptions.Item label="Pallets">{data.pallets}</Descriptions.Item>
            <Descriptions.Item label="Status">
              <StatusTag status={data.status} />
            </Descriptions.Item>
          </Descriptions>
          {data.has_delivery_file && hasPermission('portal.outbounds.download') && (
            <Button
              type="primary"
              onClick={async () => {
                try {
                  await api.download(`/portal/outbounds/${data.id}/delivery`, {
                    fallbackFilename: data.delivery_original_name ?? 'pod.pdf',
                  });
                } catch (err) {
                  message.error(err instanceof Error ? err.message : 'Download failed.');
                }
              }}
            >
              Download Proof of Delivery ({data.delivery_original_name})
            </Button>
          )}
        </Space>
      )}
    </Card>
  );
}

