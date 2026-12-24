import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, Descriptions, Input, Select, Space, Table } from 'antd';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { StatusTag, formatDateMMDDYYYY, formatDayOfWeek, formatTime12h } from '@whrep/ui';

interface PortalInbound {
  id: number;
  warehouse_name: string | null;
  date: string;
  start_time: string;
  end_time: string;
  door: string | null;
  container: string;
  carrier: string;
  po: string | null;
  status: string;
  pallets: number;
  notes: string | null;
}

export function PortalInboundsList() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'All';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);

  const { data, isLoading } = useQuery({
    queryKey: ['portal-inbounds', status, q, page],
    queryFn: () =>
      api.get<ListResponse<PortalInbound>>('/portal/inbounds', {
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
    <Card title="My Inbound Appointments">
      <Space wrap className="whrep-mb-16">
        <Select
          value={status}
          onChange={(v) => updateParam('status', v)}
          style={{ width: 140 }}
          options={['All', 'Open', 'Closed', 'Canceled'].map((v) => ({ label: v, value: v }))}
        />
        <Input.Search
          placeholder="Search container, PO, carrier"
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
          {
            title: 'Date',
            render: (_, r) => `${formatDayOfWeek(r.date)} ${formatDateMMDDYYYY(r.date)}`,
          },
          {
            title: 'Time',
            render: (_, r) => `${formatTime12h(r.start_time)} – ${formatTime12h(r.end_time)}`,
          },
          { title: 'Warehouse', dataIndex: 'warehouse_name', render: (v) => v || '—' },
          { title: 'Container', dataIndex: 'container' },
          { title: 'Carrier', dataIndex: 'carrier' },
          { title: 'PO #', dataIndex: 'po', render: (v) => v || '—' },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          {
            title: 'Action',
            render: (_, r) => <Link to={`/inbounds/${r.id}`}>View</Link>,
          },
        ]}
      />
    </Card>
  );
}

export function PortalInboundDetail() {
  const { id } = useParams();
  const { data, isLoading } = useQuery({
    queryKey: ['portal-inbound', id],
    queryFn: () => api.get<PortalInbound>(`/portal/inbounds/${id}`),
  });
  return (
    <Card title={`Inbound Appointment #${id}`} loading={isLoading} extra={<Link to="/inbounds">Back</Link>}>
      {data && (
        <Descriptions bordered column={{ xs: 1, sm: 2 }}>
          <Descriptions.Item label="Date">{formatDateMMDDYYYY(data.date)}</Descriptions.Item>
          <Descriptions.Item label="Time">
            {formatTime12h(data.start_time)} – {formatTime12h(data.end_time)}
          </Descriptions.Item>
          <Descriptions.Item label="Warehouse">{data.warehouse_name || '—'}</Descriptions.Item>
          <Descriptions.Item label="Status">
            <StatusTag status={data.status} />
          </Descriptions.Item>
          <Descriptions.Item label="Container">{data.container}</Descriptions.Item>
          <Descriptions.Item label="Carrier">{data.carrier}</Descriptions.Item>
          <Descriptions.Item label="PO #">{data.po || '—'}</Descriptions.Item>
          <Descriptions.Item label="Pallets">{data.pallets}</Descriptions.Item>
          <Descriptions.Item label="Notes" span={2}>
            {data.notes || '—'}
          </Descriptions.Item>
        </Descriptions>
      )}
    </Card>
  );
}

