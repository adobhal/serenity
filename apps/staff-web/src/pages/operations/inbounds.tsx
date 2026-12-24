import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Descriptions, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Table, message } from 'antd';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { CONTAINER_SIZES, LOAD_TYPE_LABELS, LOADING_LABELS, type LoadType, type LoadingType } from '@whrep/contracts';
import { StatusTag, formatCurrency, formatDateMMDDYYYY, formatDayOfWeek, formatTime12h, useAuth } from '@whrep/ui';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.js';
import { useWarehousesLookup } from '../../hooks/useLookups.js';
import { CustomerLookupSelect } from '../../components/LookupSelect.js';
import { runSyncOrQueueExport } from '../../lib/async-export.js';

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
                runSyncOrQueueExport(
                  'inbounds',
                  {
                    view,
                    warehouse_id: warehouseId || undefined,
                    date_from: view !== 'today' ? dateFrom || undefined : undefined,
                    date_to: view !== 'today' ? dateTo || undefined : undefined,
                    q: q || undefined,
                  },
                  '/inbounds/export',
                  'inbounds.csv',
                )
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
                      try {
                        await api.delete(`/inbounds/${r.id}`);
                        message.success('Inbound deleted.');
                        qc.invalidateQueries({ queryKey: ['inbounds'] });
                      } catch (err) {
                        message.error(err instanceof Error ? err.message : 'Failed to delete inbound.');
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
            try {
              await api.post(`/inbounds/${closeTarget.id}/close`, {
                ...vals,
                version: closeTarget.version,
              });
              message.success('Inbound closed.');
              setCloseTarget(null);
              qc.invalidateQueries({ queryKey: ['inbounds'] });
            } catch (err) {
              message.error(err instanceof Error ? err.message : 'Failed to close inbound.');
            }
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
            try {
              await api.post(`/inbounds/${cancelTarget.id}/cancel`, {
                ...vals,
                version: cancelTarget.version,
              });
              message.success('Inbound canceled.');
              setCancelTarget(null);
              qc.invalidateQueries({ queryKey: ['inbounds'] });
            } catch (err) {
              message.error(err instanceof Error ? err.message : 'Failed to cancel inbound.');
            }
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
  const debouncedWhId = useDebouncedValue(whId);
  const debouncedDoor = useDebouncedValue(door);
  const debouncedDate = useDebouncedValue(apptDate);
  const debouncedStart = useDebouncedValue(startTime);
  const debouncedEnd = useDebouncedValue(endTime);
  const { data: dockConflicts } = useQuery({
    queryKey: [
      'inbound-dock-conflicts',
      debouncedWhId,
      debouncedDoor,
      debouncedDate,
      debouncedStart,
      debouncedEnd,
      mode,
      id,
    ],
    enabled: Boolean(
      debouncedWhId && debouncedDoor?.trim() && debouncedDate && debouncedStart && debouncedEnd,
    ),
    staleTime: 30_000,
    queryFn: () =>
      api.get<{
        conflicts: Array<{ id: number; container: string; start_time: string; end_time: string }>;
      }>('/inbounds/dock-conflicts', {
        warehouse_id: debouncedWhId,
        door: debouncedDoor,
        date: debouncedDate,
        start_time: debouncedStart,
        end_time: debouncedEnd,
        exclude_id: mode === 'edit' && id ? id : undefined,
      }),
  });

  const onFinish = async (vals: Record<string, unknown>) => {
    try {
      const payload = {
        ...vals,
        warehouse_id: vals.warehouse_id ?? null,
        container_size: vals.container_size ?? null,
      };
      if (mode === 'create') {
        await api.post('/inbounds', payload);
        message.success('Inbound appointment created.');
      } else {
        await api.patch(`/inbounds/${id}`, { ...payload, version: existing?.version ?? 1 });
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
          <CustomerLookupSelect />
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

