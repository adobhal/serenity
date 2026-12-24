import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Upload,
  message,
} from 'antd';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import {
  CONTAINER_SIZES,
  FBA_STANDARD_BOX_SIZES,
  LOAD_TYPE_LABELS,
  LOADING_LABELS,
  type LoadType,
  type LoadingType,
} from '@whrep/contracts';
import {
  StatusTag,
  formatCurrency,
  formatDateMMDDYYYY,
  formatDayOfWeek,
  formatTime12h,
  useAuth,
} from '@whrep/ui';
import { useCustomersLookup, useWarehousesLookup } from '../hooks/useLookups.js';

// ======================== INBOUNDS ========================
interface InboundRow {
  id: number;
  customer_id: number;
  customer_name: string;
  warehouse_id: number | null;
  warehouse_name: string | null;
  date: string;
  start_time: string;
  end_time: string;
  door: string | null;
  container: string;
  carrier: string;
  load_number: string | null;
  loading: LoadingType;
  load_type: LoadType;
  po: string | null;
  notes: string | null;
  status: string;
  container_size: string | null;
  pallets: number;
  charges: string;
  version: number;
}

export function InboundsListPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') ?? 'today';
  const warehouseId = params.get('warehouse_id') ?? '';
  const dateFrom = params.get('date_from') ?? '';
  const dateTo = params.get('date_to') ?? '';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);

  const [closeTarget, setCloseTarget] = useState<InboundRow | null>(null);
  const [cancelTarget, setCancelTarget] = useState<InboundRow | null>(null);
  const [closeForm] = Form.useForm();
  const [cancelForm] = Form.useForm();

  const { data: whData } = useWarehousesLookup(true);
  const { data, isLoading } = useQuery({
    queryKey: ['inbounds', view, warehouseId, dateFrom, dateTo, q, page],
    queryFn: () =>
      api.get<ListResponse<InboundRow>>('/inbounds', {
        view,
        warehouse_id: warehouseId || undefined,
        date_from: view !== 'today' ? dateFrom || undefined : undefined,
        date_to: view !== 'today' ? dateTo || undefined : undefined,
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
      title="Inbound Appointments"
      extra={
        <Space>
          {hasPermission('inbounds.export') && (
            <Button
              onClick={() =>
                api.download('/inbounds/export', {
                  query: { view, warehouse_id: warehouseId, date_from: dateFrom, date_to: dateTo, q },
                  fallbackFilename: 'inbounds.csv',
                })
              }
            >
              Export CSV
            </Button>
          )}
          {hasPermission('inbounds.create') && (
            <Link to="/inbounds/create">
              <Button type="primary">New Inbound</Button>
            </Link>
          )}
        </Space>
      }
    >
      <Space wrap className="whrep-mb-16">
        <Select
          value={view}
          onChange={(v) => setParam('view', v)}
          style={{ width: 130 }}
          options={[
            { label: 'Today', value: 'today' },
            { label: 'Open', value: 'Open' },
            { label: 'Closed', value: 'Closed' },
            { label: 'Canceled', value: 'Canceled' },
            { label: 'All', value: 'all' },
          ]}
        />
        <Select
          placeholder="All Warehouses"
          allowClear
          value={warehouseId || undefined}
          onChange={(v) => setParam('warehouse_id', v ? String(v) : '')}
          style={{ width: 180 }}
          options={(whData?.items ?? []).map((w) => ({ label: w.name, value: String(w.id) }))}
        />
        <Input
          type="date"
          disabled={view === 'today'}
          value={dateFrom}
          onChange={(e) => setParam('date_from', e.target.value)}
          style={{ width: 150 }}
        />
        <Input
          type="date"
          disabled={view === 'today'}
          value={dateTo}
          onChange={(e) => setParam('date_to', e.target.value)}
          style={{ width: 150 }}
        />
        <Input.Search
          placeholder="Customer, container, PO, notes"
          defaultValue={q}
          onSearch={(v) => setParam('q', v)}
          allowClear
          style={{ width: 250 }}
        />
      </Space>

      <Table
        rowKey="id"
        loading={isLoading}
        scroll={{ x: 1100 }}
        dataSource={data?.items ?? []}
        pagination={{
          current: data?.pagination.page ?? 1,
          pageSize: data?.pagination.page_size ?? 50,
          total: data?.pagination.total_items ?? 0,
          onChange: (p) => setParam('page', String(p)),
        }}
        columns={[
          { title: 'Day', render: (_, r) => formatDayOfWeek(r.date), width: 65 },
          { title: 'Date', dataIndex: 'date', render: formatDateMMDDYYYY, width: 110 },
          {
            title: 'Time',
            render: (_, r) => `${formatTime12h(r.start_time)} – ${formatTime12h(r.end_time)}`,
          },
          { title: 'Customer', dataIndex: 'customer_name' },
          { title: 'Warehouse', dataIndex: 'warehouse_name', render: (v) => v || '—' },
          { title: 'Container', dataIndex: 'container' },
          { title: 'Carrier', dataIndex: 'carrier' },
          { title: 'Load Type', dataIndex: 'load_type', render: (v: LoadType) => LOAD_TYPE_LABELS[v] ?? v },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          ...(view !== 'Open' && view !== 'today'
            ? [{ title: 'Pallets', dataIndex: 'pallets', width: 85 }]
            : []),
          {
            title: 'Actions',
            render: (_, r) => (
              <Space size="small">
                <Link to={`/inbounds/view/${r.id}`}>View</Link>
                {hasPermission('inbounds.edit') && <Link to={`/inbounds/edit/${r.id}`}>Edit</Link>}
                {r.status === 'Open' && hasPermission('inbounds.close') && (
                  <Button
                    size="small"
                    type="link"
                    onClick={() => {
                      setCloseTarget(r);
                      closeForm.setFieldsValue({ pallets: 0, notes: r.notes ?? '' });
                    }}
                  >
                    Close
                  </Button>
                )}
                {r.status === 'Open' && hasPermission('inbounds.cancel') && (
                  <Button
                    size="small"
                    type="link"
                    danger
                    onClick={() => {
                      setCancelTarget(r);
                      cancelForm.setFieldsValue({ charges: 0, notes: r.notes ?? '' });
                    }}
                  >
                    Cancel
                  </Button>
                )}
                {hasPermission('inbounds.delete') && (
                  <Popconfirm
                    title="Delete this inbound?"
                    onConfirm={async () => {
                      await api.delete(`/inbounds/${r.id}`);
                      message.success('Inbound deleted.');
                      qc.invalidateQueries({ queryKey: ['inbounds'] });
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
        title={`Close Inbound #${closeTarget?.id}`}
        open={!!closeTarget}
        onCancel={() => setCloseTarget(null)}
        onOk={() => closeForm.submit()}
      >
        <Form
          form={closeForm}
          layout="vertical"
          onFinish={async (vals) => {
            if (!closeTarget) return;
            await api.post(`/inbounds/${closeTarget.id}/close`, {
              ...vals,
              version: closeTarget.version,
            });
            message.success('Inbound closed.');
            setCloseTarget(null);
            qc.invalidateQueries({ queryKey: ['inbounds'] });
          }}
        >
          <Form.Item name="pallets" label="Number of Pallets" rules={[{ required: true }]}>
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="notes" label="Notes">
            <Input.TextArea rows={3} maxLength={1000} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`Cancel Inbound #${cancelTarget?.id}`}
        open={!!cancelTarget}
        onCancel={() => setCancelTarget(null)}
        onOk={() => cancelForm.submit()}
      >
        <Form
          form={cancelForm}
          layout="vertical"
          onFinish={async (vals) => {
            if (!cancelTarget) return;
            await api.post(`/inbounds/${cancelTarget.id}/cancel`, {
              ...vals,
              version: cancelTarget.version,
            });
            message.success('Inbound canceled.');
            setCancelTarget(null);
            qc.invalidateQueries({ queryKey: ['inbounds'] });
          }}
        >
          <Form.Item name="charges" label="Cancellation Charges ($)" rules={[{ required: true }]}>
            <InputNumber min={0} precision={2} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="notes" label="Notes">
            <Input.TextArea rows={3} maxLength={1000} />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}

export function InboundFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { me, hasPermission } = useAuth();
  const [form] = Form.useForm();
  const { data: custData } = useCustomersLookup(true);
  const { data: whData } = useWarehousesLookup(true);

  const { data: existing, isLoading } = useQuery({
    queryKey: ['inbound', id],
    enabled: mode === 'edit' && !!id,
    queryFn: () => api.get<InboundRow>(`/inbounds/${id}`),
  });

  React.useEffect(() => {
    if (existing) {
      form.setFieldsValue({
        ...existing,
        start_time: existing.start_time.slice(0, 5),
        end_time: existing.end_time.slice(0, 5),
        charges: Number(existing.charges),
      });
    } else if (mode === 'create' && me?.warehouse_scope === 'restricted' && me.assigned_warehouses.length === 1) {
      form.setFieldValue('warehouse_id', me.assigned_warehouses[0]!.id);
    }
  }, [existing, form, me, mode]);

  const whId = Form.useWatch('warehouse_id', form);
  const door = Form.useWatch('door', form);
  const apptDate = Form.useWatch('date', form);
  const startTime = Form.useWatch('start_time', form);
  const endTime = Form.useWatch('end_time', form);
  const { data: dockConflicts } = useQuery({
    queryKey: ['inbound-dock-conflicts', whId, door, apptDate, startTime, endTime, mode, id],
    enabled: Boolean(whId && door?.trim() && apptDate && startTime && endTime),
    queryFn: () =>
      api.get<{
        conflicts: Array<{ id: number; container: string; start_time: string; end_time: string }>;
      }>('/inbounds/dock-conflicts', {
        warehouse_id: whId,
        door,
        date: apptDate,
        start_time: startTime,
        end_time: endTime,
        exclude_id: mode === 'edit' && id ? id : undefined,
      }),
  });

  const onFinish = async (vals: Record<string, unknown>) => {
    try {
      if (mode === 'create') {
        await api.post('/inbounds', vals);
        message.success('Inbound appointment created.');
      } else {
        await api.patch(`/inbounds/${id}`, { ...vals, version: existing?.version ?? 1 });
        message.success('Inbound appointment updated.');
      }
      navigate('/inbounds');
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Save failed.');
    }
  };

  return (
    <Card title={mode === 'create' ? 'New Inbound Appointment' : `Edit Inbound #${id}`} loading={isLoading}>
      <Form
        form={form}
        layout="vertical"
        initialValues={{ loading: 'live_unload', load_type: 'floor_loaded' }}
        onFinish={onFinish}
        style={{ maxWidth: 720 }}
      >
        {dockConflicts?.conflicts?.length ? (
          <Alert
            type="warning"
            showIcon
            className="whrep-mb-16"
            message="Possible dock overlap"
            description={
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {dockConflicts.conflicts.map((c) => (
                  <li key={c.id}>
                    Open appointment #{c.id} ({c.container}) {c.start_time}–{c.end_time}
                  </li>
                ))}
              </ul>
            }
          />
        ) : null}
        <Form.Item name="customer_id" label="Customer" rules={[{ required: true }]}>
          <Select
            showSearch
            optionFilterProp="label"
            options={(custData?.items ?? []).map((c) => ({ label: c.name, value: c.id }))}
          />
        </Form.Item>
        <Form.Item name="warehouse_id" label="Warehouse / Location">
          <Select
            allowClear={me?.warehouse_scope === 'all'}
            disabled={me?.warehouse_scope === 'restricted' && me.assigned_warehouses.length === 1}
            options={(whData?.items ?? []).map((w) => ({ label: w.name, value: w.id }))}
          />
        </Form.Item>
        <Space wrap>
          <Form.Item name="date" label="Date" rules={[{ required: true }]}>
            <Input type="date" />
          </Form.Item>
          <Form.Item name="start_time" label="Start Time" rules={[{ required: true }]}>
            <Input type="time" step={900} />
          </Form.Item>
          <Form.Item name="end_time" label="End Time" rules={[{ required: true }]}>
            <Input type="time" step={900} />
          </Form.Item>
          <Form.Item name="door" label="Door #">
            <Input />
          </Form.Item>
        </Space>
        <Space wrap>
          <Form.Item name="container" label="Container #" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="carrier" label="Carrier" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="container_size" label="Container Size">
            <Select allowClear style={{ width: 120 }} options={CONTAINER_SIZES.map((s) => ({ label: s, value: s }))} />
          </Form.Item>
          <Form.Item name="load_number" label="Load #">
            <Input />
          </Form.Item>
        </Space>
        <Space wrap>
          <Form.Item name="loading" label="Loading">
            <Select
              style={{ width: 160 }}
              options={Object.entries(LOADING_LABELS).map(([k, v]) => ({ label: v, value: k }))}
            />
          </Form.Item>
          <Form.Item name="load_type" label="Load Type">
            <Select
              style={{ width: 160 }}
              options={Object.entries(LOAD_TYPE_LABELS).map(([k, v]) => ({ label: v, value: k }))}
            />
          </Form.Item>
          <Form.Item name="po" label="PO #">
            <Input />
          </Form.Item>
        </Space>
        {mode === 'edit' && existing?.status === 'Closed' && hasPermission('inbounds.close') && (
          <Form.Item name="pallets" label="Pallets (Audited Correction)">
            <InputNumber min={0} />
          </Form.Item>
        )}
        {mode === 'edit' && existing?.status === 'Canceled' && hasPermission('inbounds.cancel') && (
          <Form.Item name="charges" label="Charges (Audited Correction)">
            <InputNumber min={0} precision={2} />
          </Form.Item>
        )}
        <Form.Item name="notes" label="Notes">
          <Input.TextArea rows={3} maxLength={1000} />
        </Form.Item>
        <Space>
          <Button type="primary" htmlType="submit">
            Save
          </Button>
          <Button onClick={() => navigate('/inbounds')}>Cancel</Button>
        </Space>
      </Form>
    </Card>
  );
}

export function InboundViewPage() {
  const { id } = useParams();
  const { data, isLoading } = useQuery({
    queryKey: ['inbound', id],
    queryFn: () => api.get<InboundRow>(`/inbounds/${id}`),
  });
  return (
    <Card title={`Inbound Appointment #${id}`} loading={isLoading} extra={<Link to="/inbounds">Back</Link>}>
      {data && (
        <Descriptions bordered column={2}>
          <Descriptions.Item label="Customer">{data.customer_name}</Descriptions.Item>
          <Descriptions.Item label="Warehouse">{data.warehouse_name || '—'}</Descriptions.Item>
          <Descriptions.Item label="Date">{formatDateMMDDYYYY(data.date)}</Descriptions.Item>
          <Descriptions.Item label="Time">
            {formatTime12h(data.start_time)} – {formatTime12h(data.end_time)}
          </Descriptions.Item>
          <Descriptions.Item label="Status">
            <StatusTag status={data.status} />
          </Descriptions.Item>
          <Descriptions.Item label="Container">{data.container}</Descriptions.Item>
          <Descriptions.Item label="Carrier">{data.carrier}</Descriptions.Item>
          <Descriptions.Item label="Container Size">{data.container_size || '—'}</Descriptions.Item>
          <Descriptions.Item label="Loading">{LOADING_LABELS[data.loading] ?? data.loading}</Descriptions.Item>
          <Descriptions.Item label="Load Type">{LOAD_TYPE_LABELS[data.load_type] ?? data.load_type}</Descriptions.Item>
          <Descriptions.Item label="Pallets">{data.pallets}</Descriptions.Item>
          <Descriptions.Item label="Charges">{formatCurrency(data.charges)}</Descriptions.Item>
          <Descriptions.Item label="PO #">{data.po || '—'}</Descriptions.Item>
          <Descriptions.Item label="Door #">{data.door || '—'}</Descriptions.Item>
          <Descriptions.Item label="Notes" span={2}>
            {data.notes || '—'}
          </Descriptions.Item>
        </Descriptions>
      )}
    </Card>
  );
}

// ======================== OUTBOUNDS ========================
interface OutboundRow {
  id: number;
  customer_id: number;
  customer_name: string;
  warehouse_id: number | null;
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
  version: number;
}

export function OutboundsListPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'Pending';
  const warehouseId = params.get('warehouse_id') ?? '';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);

  const { data: whData } = useWarehousesLookup(true);
  const { data, isLoading } = useQuery({
    queryKey: ['outbounds', status, warehouseId, q, page],
    queryFn: () =>
      api.get<ListResponse<OutboundRow, { pending_pallets: number }>>('/outbounds', {
        status: status === 'All' ? undefined : status,
        warehouse_id: warehouseId || undefined,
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
      title="Outbound Shipments"
      extra={
        <Space>
          {hasPermission('outbounds.export') && (
            <Button
              onClick={() =>
                api.download('/outbounds/export', {
                  query: { status: status === 'All' ? undefined : status, warehouse_id: warehouseId, q },
                  fallbackFilename: 'outbounds.csv',
                })
              }
            >
              Export CSV
            </Button>
          )}
          {hasPermission('outbounds.create') && (
            <Link to="/outbounds/create">
              <Button type="primary">New Outbound</Button>
            </Link>
          )}
        </Space>
      }
    >
      <Space wrap align="center" className="whrep-toolbar-row">
        <Space wrap>
          <Select
            value={status}
            onChange={(v) => setParam('status', v)}
            style={{ width: 130 }}
            options={['Pending', 'Shipped', 'Canceled', 'All'].map((s) => ({ label: s, value: s }))}
          />
          <Select
            placeholder="All Warehouses"
            allowClear
            value={warehouseId || undefined}
            onChange={(v) => setParam('warehouse_id', v ? String(v) : '')}
            style={{ width: 180 }}
            options={(whData?.items ?? []).map((w) => ({ label: w.name, value: String(w.id) }))}
          />
          <Input.Search
            placeholder="Customer, FBA ID, ARN"
            defaultValue={q}
            onSearch={(v) => setParam('q', v)}
            allowClear
            style={{ width: 240 }}
          />
        </Space>
        <Statistic title="Filtered Pending Pallets" value={data?.summary?.pending_pallets ?? 0} />
      </Space>

      <Table
        rowKey="id"
        loading={isLoading}
        scroll={{ x: 1100 }}
        dataSource={data?.items ?? []}
        pagination={{
          current: data?.pagination.page ?? 1,
          pageSize: data?.pagination.page_size ?? 50,
          total: data?.pagination.total_items ?? 0,
          onChange: (p) => setParam('page', String(p)),
        }}
        columns={[
          {
            title: 'FBA ID',
            dataIndex: 'fba_id',
            render: (v: string) => (
              <Space>
                <span>{v}</span>
                <Button
                  size="small"
                  type="text"
                  onClick={() => {
                    navigator.clipboard?.writeText(v);
                    message.success('Copied FBA ID');
                  }}
                >
                  Copy
                </Button>
              </Space>
            ),
          },
          { title: 'Customer', dataIndex: 'customer_name' },
          { title: 'Warehouse', dataIndex: 'warehouse_name', render: (v) => v || '—' },
          { title: 'ARN', dataIndex: 'arn', render: (v) => v || '—' },
          { title: 'Pick Up', dataIndex: 'pick_up_date', render: formatDateMMDDYYYY },
          { title: 'Pallets', dataIndex: 'pallets' },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          {
            title: 'POD',
            render: (_, r) =>
              r.has_delivery_file ? <Tag color="green">Attached</Tag> : <Tag>None</Tag>,
          },
          {
            title: 'Actions',
            render: (_, r) => (
              <Space size="small">
                <Link to={`/outbounds/view/${r.id}`}>View</Link>
                {hasPermission('outbounds.edit') && <Link to={`/outbounds/edit/${r.id}`}>Edit</Link>}
                {r.status === 'Pending' && hasPermission('outbounds.ship') && (
                  <Popconfirm
                    title="Mark this shipment as Shipped?"
                    onConfirm={async () => {
                      await api.post(`/outbounds/${r.id}/ship`);
                      message.success('Marked Shipped.');
                      qc.invalidateQueries({ queryKey: ['outbounds'] });
                    }}
                  >
                    <Button size="small" type="link">
                      Ship
                    </Button>
                  </Popconfirm>
                )}
                {hasPermission('outbounds.delete') && (
                  <Popconfirm
                    title="Delete this outbound?"
                    onConfirm={async () => {
                      await api.delete(`/outbounds/${r.id}`);
                      message.success('Outbound deleted.');
                      qc.invalidateQueries({ queryKey: ['outbounds'] });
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
    </Card>
  );
}

export function OutboundFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { me } = useAuth();
  const [form] = Form.useForm();
  const { data: custData } = useCustomersLookup(true);
  const { data: whData } = useWarehousesLookup(true);

  const { data: existing, isLoading } = useQuery({
    queryKey: ['outbound', id],
    enabled: mode === 'edit' && !!id,
    queryFn: () => api.get<OutboundRow>(`/outbounds/${id}`),
  });

  React.useEffect(() => {
    if (existing) form.setFieldsValue(existing);
    else if (mode === 'create' && me?.warehouse_scope === 'restricted' && me.assigned_warehouses.length === 1) {
      form.setFieldValue('warehouse_id', me.assigned_warehouses[0]!.id);
    }
  }, [existing, form, me, mode]);

  const onFinish = async (vals: Record<string, unknown>) => {
    try {
      if (mode === 'create') {
        await api.post('/outbounds', vals);
        message.success('Outbound shipment created.');
      } else {
        await api.patch(`/outbounds/${id}`, { ...vals, version: existing?.version ?? 1 });
        message.success('Outbound shipment updated.');
      }
      navigate('/outbounds');
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Save failed.');
    }
  };

  return (
    <Card title={mode === 'create' ? 'New Outbound Shipment' : `Edit Outbound #${id}`} loading={isLoading}>
      <Form form={form} layout="vertical" initialValues={{ status: 'Pending', pallets: 0 }} onFinish={onFinish} style={{ maxWidth: 680 }}>
        <Form.Item name="customer_id" label="Customer" rules={[{ required: true }]}>
          <Select showSearch optionFilterProp="label" options={(custData?.items ?? []).map((c) => ({ label: c.name, value: c.id }))} />
        </Form.Item>
        <Form.Item name="warehouse_id" label="Warehouse / Location">
          <Select
            allowClear={me?.warehouse_scope === 'all'}
            disabled={me?.warehouse_scope === 'restricted' && me.assigned_warehouses.length === 1}
            options={(whData?.items ?? []).map((w) => ({ label: w.name, value: w.id }))}
          />
        </Form.Item>
        <Space wrap>
          <Form.Item name="fba_id" label="FBA ID" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="arn" label="ARN">
            <Input />
          </Form.Item>
          <Form.Item name="carrier" label="Carrier">
            <Input />
          </Form.Item>
        </Space>
        <Space wrap>
          <Form.Item name="pick_done_date" label="Pick Done Date" rules={[{ required: true }]}>
            <Input type="date" />
          </Form.Item>
          <Form.Item name="pick_up_date" label="Pick Up Date" rules={[{ required: true }]}>
            <Input type="date" />
          </Form.Item>
          <Form.Item name="pallets" label="Pallets" rules={[{ required: true }]}>
            <InputNumber min={0} />
          </Form.Item>
          <Form.Item name="status" label="Status">
            <Select style={{ width: 130 }} options={['Pending', 'Shipped', 'Canceled'].map((s) => ({ label: s, value: s }))} />
          </Form.Item>
        </Space>
        <Form.Item name="notes" label="Notes">
          <Input.TextArea rows={3} maxLength={1000} />
        </Form.Item>
        <Space>
          <Button type="primary" htmlType="submit">Save</Button>
          <Button onClick={() => navigate('/outbounds')}>Cancel</Button>
        </Space>
      </Form>
    </Card>
  );
}

export function OutboundViewPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ['outbound', id],
    queryFn: () => api.get<OutboundRow>(`/outbounds/${id}`),
  });

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card title={`Outbound Shipment #${id}`} loading={isLoading} extra={<Link to="/outbounds">Back</Link>}>
        {data && (
          <Descriptions bordered column={2}>
            <Descriptions.Item label="FBA ID">{data.fba_id}</Descriptions.Item>
            <Descriptions.Item label="Customer">{data.customer_name}</Descriptions.Item>
            <Descriptions.Item label="Warehouse">{data.warehouse_name || '—'}</Descriptions.Item>
            <Descriptions.Item label="Status"><StatusTag status={data.status} /></Descriptions.Item>
            <Descriptions.Item label="Pick Done">{formatDateMMDDYYYY(data.pick_done_date)}</Descriptions.Item>
            <Descriptions.Item label="Pick Up">{formatDateMMDDYYYY(data.pick_up_date)}</Descriptions.Item>
            <Descriptions.Item label="Pallets">{data.pallets}</Descriptions.Item>
            <Descriptions.Item label="Carrier">{data.carrier || '—'}</Descriptions.Item>
          </Descriptions>
        )}
      </Card>

      {data && (
        <Card title="Proof of Delivery">
          <Space wrap>
            {data.has_delivery_file && hasPermission('outbounds.files.download') && (
              <Button
                type="primary"
                onClick={() =>
                  api.download(`/outbounds/${data.id}/delivery`, {
                    fallbackFilename: data.delivery_original_name ?? 'pod.pdf',
                  })
                }
              >
                Download ({data.delivery_original_name})
              </Button>
            )}
            {hasPermission('outbounds.files.manage') && data.status !== 'Canceled' && (
              <Upload
                showUploadList={false}
                customRequest={async ({ file, onSuccess, onError }) => {
                  try {
                    const fd = new FormData();
                    fd.append('file', file as Blob);
                    await api.post(`/outbounds/${data.id}/delivery`, fd);
                    message.success('Proof of delivery uploaded.');
                    qc.invalidateQueries({ queryKey: ['outbound', id] });
                    onSuccess?.({});
                  } catch (err) {
                    message.error(err instanceof Error ? err.message : 'Upload failed.');
                    onError?.(err as Error);
                  }
                }}
              >
                <Button>{data.has_delivery_file ? 'Replace File' : 'Upload POD'}</Button>
              </Upload>
            )}
            {data.has_delivery_file && hasPermission('outbounds.files.manage') && data.status !== 'Canceled' && (
              <Popconfirm
                title="Remove proof of delivery?"
                onConfirm={async () => {
                  await api.delete(`/outbounds/${data.id}/delivery`);
                  message.success('Proof of delivery removed.');
                  qc.invalidateQueries({ queryKey: ['outbound', id] });
                }}
              >
                <Button danger>Remove File</Button>
              </Popconfirm>
            )}
          </Space>
        </Card>
      )}
    </Space>
  );
}

// ======================== FBA REMOVALS ========================
interface FbaRemovalRow {
  id: number;
  customer_id: number;
  customer_name: string;
  warehouse_id: number;
  warehouse_name: string;
  reference: string;
  status: string;
  version: number;
  skus?: Array<{
    id: number;
    sku: string;
    quantity: number;
    box_size: string;
    box_weight_lb: number;
    qty_per_box: number;
    boxes: number;
    boxes_mismatch_warning: boolean;
    total_received_qty: number;
    is_complete_match: boolean;
  }>;
  receipts?: Array<{
    id: number;
    sku_id: number;
    received_date: string;
    tracking: string;
    amazon_barcode: string;
    stated_qty: number;
    received_qty: number;
    damaged_qty: number;
    missing_qty: number;
    qty_mismatch_warning: boolean;
  }>;
}

export function FbaListPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'Open';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);

  const { data, isLoading } = useQuery({
    queryKey: ['fba-removals', status, q, page],
    queryFn: () =>
      api.get<ListResponse<FbaRemovalRow>>('/fba-removals', {
        status: status === 'All' ? undefined : status,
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
      title="FBA Removals"
      extra={
        <Space>
          {hasPermission('fba.receipts.manage') && (
            <Link to="/fba-removals/receipts/create">
              <Button>New Receipt</Button>
            </Link>
          )}
          {hasPermission('fba.create') && (
            <Link to="/fba-removals/create">
              <Button type="primary">New Removal</Button>
            </Link>
          )}
        </Space>
      }
    >
      <Space wrap className="whrep-mb-16">
        <Select
          value={status}
          onChange={(v) => setParam('status', v)}
          style={{ width: 130 }}
          options={['Open', 'Complete', 'Canceled', 'All'].map((s) => ({ label: s, value: s }))}
        />
        <Input.Search
          placeholder="Reference, customer, warehouse"
          defaultValue={q}
          onSearch={(v) => setParam('q', v)}
          allowClear
          style={{ width: 260 }}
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
          { title: 'Reference', dataIndex: 'reference' },
          { title: 'Customer', dataIndex: 'customer_name' },
          { title: 'Warehouse', dataIndex: 'warehouse_name' },
          { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag status={s} /> },
          {
            title: 'Actions',
            render: (_, r) => (
              <Space size="small">
                <Link to={`/fba-removals/view/${r.id}`}>View</Link>
                {r.status === 'Open' && hasPermission('fba.edit') && (
                  <Link to={`/fba-removals/edit/${r.id}`}>Edit</Link>
                )}
                {r.status === 'Open' && hasPermission('fba.complete') && (
                  <Popconfirm
                    title="Mark this FBA removal Complete?"
                    onConfirm={async () => {
                      await api.post(`/fba-removals/${r.id}/complete`);
                      message.success('Marked Complete.');
                      qc.invalidateQueries({ queryKey: ['fba-removals'] });
                    }}
                  >
                    <Button size="small" type="link">
                      Complete
                    </Button>
                  </Popconfirm>
                )}
                {r.status === 'Open' && hasPermission('fba.delete') && (
                  <Popconfirm
                    title="Delete this FBA removal?"
                    onConfirm={async () => {
                      await api.delete(`/fba-removals/${r.id}`);
                      message.success('FBA removal deleted.');
                      qc.invalidateQueries({ queryKey: ['fba-removals'] });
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
    </Card>
  );
}

export function FbaFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [form] = Form.useForm();
  const { data: custData } = useCustomersLookup(true);
  const { data: whData } = useWarehousesLookup(true);
  const { data: existing, isLoading } = useQuery({
    queryKey: ['fba-removal', id],
    enabled: mode === 'edit' && !!id,
    queryFn: () => api.get<FbaRemovalRow>(`/fba-removals/${id}`),
  });

  React.useEffect(() => {
    if (existing) form.setFieldsValue(existing);
  }, [existing, form]);

  const onFinish = async (vals: Record<string, unknown>) => {
    try {
      if (mode === 'create') {
        await api.post('/fba-removals', vals);
        message.success('FBA removal created.');
      } else {
        await api.patch(`/fba-removals/${id}`, { ...vals, version: existing?.version ?? 1 });
        message.success('FBA removal updated.');
      }
      navigate('/fba-removals');
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Save failed.');
    }
  };

  return (
    <Card title={mode === 'create' ? 'New FBA Removal' : `Edit FBA Removal #${id}`} loading={isLoading}>
      <Form
        form={form}
        layout="vertical"
        initialValues={{
          skus: [{ sku: '', quantity: 1, box_size: FBA_STANDARD_BOX_SIZES[0], box_weight_lb: 1, qty_per_box: 1, boxes: 1 }],
        }}
        onFinish={onFinish}
      >
        <Space wrap>
          <Form.Item name="customer_id" label="Customer" rules={[{ required: true }]}>
            <Select style={{ width: 240 }} options={(custData?.items ?? []).map((c) => ({ label: c.name, value: c.id }))} />
          </Form.Item>
          <Form.Item name="warehouse_id" label="Warehouse" rules={[{ required: true }]}>
            <Select style={{ width: 200 }} options={(whData?.items ?? []).map((w) => ({ label: w.name, value: w.id }))} />
          </Form.Item>
          <Form.Item name="reference" label="Reference" rules={[{ required: true }]}>
            <Input style={{ width: 220 }} />
          </Form.Item>
        </Space>

        <Form.List name="skus">
          {(fields, { add, remove }) => (
            <Card size="small" title="SKUs" className="whrep-mb-16">
              {fields.map(({ key, name }) => (
                <Space key={key} wrap align="baseline" style={{ display: 'flex', marginBottom: 8 }}>
                  <Form.Item name={[name, 'sku']} label="SKU" rules={[{ required: true }]}>
                    <Input placeholder="SKU" />
                  </Form.Item>
                  <Form.Item name={[name, 'quantity']} label="Qty" rules={[{ required: true }]}>
                    <InputNumber
                      min={1}
                      onChange={(qty) => {
                        const qpb = form.getFieldValue(['skus', name, 'qty_per_box']) || 1;
                        if (qty && qpb) form.setFieldValue(['skus', name, 'boxes'], Math.ceil(Number(qty) / Number(qpb)));
                      }}
                    />
                  </Form.Item>
                  <Form.Item name={[name, 'qty_per_box']} label="Qty/Box" rules={[{ required: true }]}>
                    <InputNumber
                      min={1}
                      onChange={(qpb) => {
                        const qty = form.getFieldValue(['skus', name, 'quantity']) || 1;
                        if (qty && qpb) form.setFieldValue(['skus', name, 'boxes'], Math.ceil(Number(qty) / Number(qpb)));
                      }}
                    />
                  </Form.Item>
                  <Form.Item name={[name, 'boxes']} label="Boxes" rules={[{ required: true }]}>
                    <InputNumber min={1} />
                  </Form.Item>
                  <Form.Item name={[name, 'box_size']} label="Box Size" rules={[{ required: true }]}>
                    <Select style={{ width: 120 }} options={FBA_STANDARD_BOX_SIZES.map((s) => ({ label: s, value: s }))} />
                  </Form.Item>
                  <Form.Item name={[name, 'box_weight_lb']} label="Weight (lb)" rules={[{ required: true }]}>
                    <InputNumber min={0} />
                  </Form.Item>
                  {fields.length > 1 && (
                    <Button danger onClick={() => remove(name)}>
                      Remove
                    </Button>
                  )}
                </Space>
              ))}
              <Button onClick={() => add({ box_size: FBA_STANDARD_BOX_SIZES[0], quantity: 1, qty_per_box: 1, boxes: 1, box_weight_lb: 1 })}>
                Add SKU
              </Button>
            </Card>
          )}
        </Form.List>

        <Space>
          <Button type="primary" htmlType="submit">Save</Button>
          <Button onClick={() => navigate('/fba-removals')}>Cancel</Button>
        </Space>
      </Form>
    </Card>
  );
}

export function FbaViewPage() {
  const { id } = useParams();
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['fba-removal', id],
    queryFn: () => api.get<FbaRemovalRow>(`/fba-removals/${id}`),
  });

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card
        title={`FBA Removal #${id} — ${data?.reference ?? ''}`}
        loading={isLoading}
        extra={
          <Space>
            {data?.status === 'Open' && hasPermission('fba.receipts.manage') && (
              <Link to={`/fba-removals/receipts/create?removalId=${id}`}>
                <Button type="primary">Add Receipt</Button>
              </Link>
            )}
            <Link to="/fba-removals">Back</Link>
          </Space>
        }
      >
        {data && (
          <Descriptions bordered column={2}>
            <Descriptions.Item label="Customer">{data.customer_name}</Descriptions.Item>
            <Descriptions.Item label="Warehouse">{data.warehouse_name}</Descriptions.Item>
            <Descriptions.Item label="Reference">{data.reference}</Descriptions.Item>
            <Descriptions.Item label="Status"><StatusTag status={data.status} /></Descriptions.Item>
          </Descriptions>
        )}
      </Card>
      <Card title="SKUs">
        <Table
          rowKey="id"
          pagination={false}
          dataSource={data?.skus ?? []}
          columns={[
            { title: 'SKU', dataIndex: 'sku' },
            { title: 'Qty', dataIndex: 'quantity' },
            { title: 'Received + Damaged', dataIndex: 'total_received_qty' },
            { title: 'Boxes', dataIndex: 'boxes' },
            {
              title: 'Status',
              render: (_, s) => (
                <Space>
                  {s.is_complete_match ? <Tag color="green">Complete Match</Tag> : <Tag color="orange">Variance</Tag>}
                  {s.boxes_mismatch_warning && <Tag color="red">Box Count Warning</Tag>}
                </Space>
              ),
            },
          ]}
        />
      </Card>
      <Card title="Receipts">
        <Table
          rowKey="id"
          pagination={false}
          dataSource={data?.receipts ?? []}
          columns={[
            { title: 'Date', dataIndex: 'received_date', render: formatDateMMDDYYYY },
            { title: 'Tracking', dataIndex: 'tracking' },
            { title: 'Barcode', dataIndex: 'amazon_barcode' },
            { title: 'Stated', dataIndex: 'stated_qty' },
            { title: 'Received', dataIndex: 'received_qty' },
            { title: 'Damaged', dataIndex: 'damaged_qty' },
            { title: 'Missing', dataIndex: 'missing_qty' },
            {
              title: 'Actions',
              render: (_, r) =>
                data?.status === 'Open' && hasPermission('fba.receipts.manage') ? (
                  <Space size="small">
                    <Link to={`/fba-removals/edit/${id}/receipts/${r.id}`}>Edit</Link>
                    <Popconfirm
                      title="Delete receipt?"
                      onConfirm={async () => {
                        await api.delete(`/fba-removals/${id}/receipts/${r.id}`);
                        message.success('Receipt deleted.');
                        qc.invalidateQueries({ queryKey: ['fba-removal', id] });
                      }}
                    >
                      <Button size="small" type="link" danger>
                        Delete
                      </Button>
                    </Popconfirm>
                  </Space>
                ) : null,
            },
          ]}
        />
      </Card>
    </Space>
  );
}

export function FbaReceiptCreatePage() {
  const [searchParams] = useSearchParams();
  const { removalId: routeRemovalId, id: receiptId } = useParams<{
    removalId?: string;
    id?: string;
  }>();
  const isEdit = Boolean(routeRemovalId && receiptId);
  const initialRemovalId = routeRemovalId
    ? Number(routeRemovalId)
    : searchParams.get('removalId')
      ? Number(searchParams.get('removalId'))
      : undefined;
  const [selectedRemovalId, setSelectedRemovalId] = useState<number | undefined>(initialRemovalId);
  const navigate = useNavigate();
  const [form] = Form.useForm();

  const { data: openRemovals } = useQuery({
    queryKey: ['fba-open-list'],
    enabled: !isEdit,
    queryFn: () => api.get<ListResponse<FbaRemovalRow>>('/fba-removals', { status: 'Open', page_size: 200 }),
  });
  const { data: removalDetail, isLoading: loadingRemoval } = useQuery({
    queryKey: ['fba-removal', selectedRemovalId],
    enabled: !!selectedRemovalId,
    queryFn: () => api.get<FbaRemovalRow>(`/fba-removals/${selectedRemovalId}`),
  });

  React.useEffect(() => {
    if (!isEdit || !removalDetail || !receiptId) return;
    const receipt = removalDetail.receipts?.find((r) => r.id === Number(receiptId));
    if (!receipt) return;
    const receivedDate =
      typeof receipt.received_date === 'string'
        ? receipt.received_date.slice(0, 10)
        : String(receipt.received_date).slice(0, 10);
    form.setFieldsValue({
      sku_id: receipt.sku_id,
      received_date: receivedDate,
      tracking: receipt.tracking,
      amazon_barcode: receipt.amazon_barcode,
      stated_qty: receipt.stated_qty,
      received_qty: receipt.received_qty,
      damaged_qty: receipt.damaged_qty,
      missing_qty: receipt.missing_qty,
    });
  }, [form, isEdit, receiptId, removalDetail]);

  const stated = Form.useWatch('stated_qty', form) ?? 0;
  const received = Form.useWatch('received_qty', form) ?? 0;
  const damaged = Form.useWatch('damaged_qty', form) ?? 0;
  const missing = Form.useWatch('missing_qty', form) ?? 0;
  const mismatch = stated !== received + damaged + missing;

  if (isEdit && loadingRemoval) {
    return <Card loading title="Edit FBA Removal Receipt" />;
  }

  return (
    <Card title={isEdit ? 'Edit FBA Removal Receipt' : 'New FBA Removal Receipt'}>
      {isEdit && removalDetail && (
        <Descriptions bordered size="small" column={2} className="whrep-mb-16">
          <Descriptions.Item label="Removal">{removalDetail.reference}</Descriptions.Item>
          <Descriptions.Item label="Customer">{removalDetail.customer_name}</Descriptions.Item>
          <Descriptions.Item label="Warehouse">{removalDetail.warehouse_name}</Descriptions.Item>
          <Descriptions.Item label="Status">{removalDetail.status}</Descriptions.Item>
        </Descriptions>
      )}
      <Form
        form={form}
        layout="vertical"
        style={{ maxWidth: 600 }}
        initialValues={{ stated_qty: 0, received_qty: 0, damaged_qty: 0, missing_qty: 0 }}
        onFinish={async (vals) => {
          if (!selectedRemovalId) return;
          try {
            if (isEdit && receiptId) {
              await api.patch(`/fba-removals/${selectedRemovalId}/receipts/${receiptId}`, vals);
              message.success('Receipt updated.');
            } else {
              await api.post(`/fba-removals/${selectedRemovalId}/receipts`, vals);
              message.success('Receipt saved.');
            }
            navigate(`/fba-removals/view/${selectedRemovalId}`);
          } catch (err) {
            message.error(err instanceof Error ? err.message : 'Failed to save receipt.');
          }
        }}
      >
        {!isEdit && (
          <Form.Item label="Open FBA Removal" required>
            <Select
              value={selectedRemovalId}
              onChange={(v) => {
                setSelectedRemovalId(v);
                form.setFieldValue('sku_id', undefined);
              }}
              options={(openRemovals?.items ?? []).map((r) => ({
                label: `${r.reference} (${r.customer_name} — ${r.warehouse_name})`,
                value: r.id,
              }))}
            />
          </Form.Item>
        )}
        <Form.Item name="sku_id" label="SKU" rules={[{ required: true }]}>
          <Select
            options={(removalDetail?.skus ?? []).map((s) => ({
              label: `${s.sku} (Expected: ${s.quantity})`,
              value: s.id,
            }))}
          />
        </Form.Item>
        <Space wrap>
          <Form.Item name="received_date" label="Received Date" rules={[{ required: true }]}>
            <Input type="date" />
          </Form.Item>
          <Form.Item name="tracking" label="Tracking #" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="amazon_barcode" label="Amazon Barcode" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
        </Space>
        <Space wrap>
          <Form.Item name="stated_qty" label="Stated Qty" rules={[{ required: true }]}>
            <InputNumber
              min={0}
              onChange={(s) =>
                form.setFieldValue('missing_qty', Math.max(0, Number(s ?? 0) - received - damaged))
              }
            />
          </Form.Item>
          <Form.Item name="received_qty" label="Received Qty" rules={[{ required: true }]}>
            <InputNumber
              min={0}
              onChange={(r) =>
                form.setFieldValue('missing_qty', Math.max(0, stated - Number(r ?? 0) - damaged))
              }
            />
          </Form.Item>
          <Form.Item name="damaged_qty" label="Damaged Qty" rules={[{ required: true }]}>
            <InputNumber
              min={0}
              onChange={(d) =>
                form.setFieldValue('missing_qty', Math.max(0, stated - received - Number(d ?? 0)))
              }
            />
          </Form.Item>
          <Form.Item name="missing_qty" label="Missing Qty" rules={[{ required: true }]}>
            <InputNumber min={0} />
          </Form.Item>
        </Space>
        {mismatch && (
          <Alert
            type="warning"
            showIcon
            className="whrep-mb-16"
            message="Stated quantity does not equal Received + Damaged + Missing."
          />
        )}
        <Space>
          <Button type="primary" htmlType="submit" disabled={!selectedRemovalId || (isEdit && removalDetail?.status !== 'Open')}>
            {isEdit ? 'Save Changes' : 'Save Receipt'}
          </Button>
          <Button onClick={() => navigate('/fba-removals')}>Cancel</Button>
        </Space>
      </Form>
    </Card>
  );
}
