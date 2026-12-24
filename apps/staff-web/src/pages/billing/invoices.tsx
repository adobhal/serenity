import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Descriptions, Input, Modal, Popconfirm, Select, Space, Table, message } from 'antd';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { StatusTag, formatCurrency, formatDateMMDDYYYY, useAuth } from '@whrep/ui';
import { useWarehousesLookup } from '../../hooks/useLookups.js';

import type { BillCustomer, BillDraft } from './types.js';
import type { ProjectRow } from './projects.js';
import type { TruckingRow } from './trucking.js';

// ======================== INVOICES ========================
interface InvoiceRow {
  id: number;
  bill_customer_id: string;
  bill_customer_name: string;
  warehouse_id: number;
  warehouse_name: string;
  date_from: string;
  date_to: string;
  description: string | null;
  total: string;
  push_status: string;
  push_error?: string | null;
  invoice_in_bill: string | null;
  invoice_number_in_bill: string | null;
  version: number;
  projects?: ProjectRow[];
  trucking?: TruckingRow[];
}

export function InvoicesListPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const warehouseId = params.get('warehouse_id') ?? '';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);
  const { data: whData } = useWarehousesLookup(true);

  const { data, isLoading } = useQuery({
    queryKey: ['invoices', warehouseId, q, page],
    queryFn: () =>
      api.get<ListResponse<InvoiceRow>>('/invoices', {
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
      title="Local Invoices"
      extra={
        hasPermission('invoices.manage') && (
          <Link to="/invoices/create">
            <Button type="primary">Compose Invoice</Button>
          </Link>
        )
      }
    >
      <Space wrap className="whrep-mb-16">
        <Select
          placeholder="All Warehouses"
          allowClear
          value={warehouseId || undefined}
          onChange={(v) => setParam('warehouse_id', v ? String(v) : '')}
          style={{ width: 180 }}
          options={(whData?.items ?? []).map((w) => ({ label: w.name, value: String(w.id) }))}
        />
        <Input.Search placeholder="Client or description" defaultValue={q} onSearch={(v) => setParam('q', v)} allowClear style={{ width: 240 }} />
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
          { title: 'ID', dataIndex: 'id', render: (v) => `#${v}` },
          { title: 'Client', dataIndex: 'bill_customer_name' },
          { title: 'Warehouse', dataIndex: 'warehouse_name' },
          { title: 'Range', render: (_, r) => `${formatDateMMDDYYYY(r.date_from)} – ${formatDateMMDDYYYY(r.date_to)}` },
          { title: 'Total', dataIndex: 'total', render: formatCurrency },
          { title: 'Push Status', dataIndex: 'push_status', render: (s) => <StatusTag status={s} /> },
          { title: 'Bill Invoice #', dataIndex: 'invoice_number_in_bill', render: (v) => v || '—' },
          {
            title: 'Actions',
            render: (_, r) => {
              const locked = r.push_status === 'pushed';
              const canEdit =
                hasPermission('invoices.manage') &&
                (r.push_status === 'none' || r.push_status === 'failed');
              const canMutate = hasPermission('invoices.manage') && (!locked || hasPermission('billing.lock.override'));
              return (
                <Space size="small">
                  <Link to={`/invoices/view/${r.id}`}>View</Link>
                  {canEdit && <Link to={`/invoices/edit/${r.id}`}>Edit</Link>}
                  {canMutate && (
                    <Popconfirm
                      title="Delete this local invoice?"
                      onConfirm={async () => {
                        await api.delete(`/invoices/${r.id}`);
                        message.success('Invoice deleted.');
                        qc.invalidateQueries({ queryKey: ['invoices'] });
                      }}
                    >
                      <Button size="small" type="link" danger>Delete</Button>
                    </Popconfirm>
                  )}
                </Space>
              );
            },
          },
        ]}
      />
    </Card>
  );
}

export function InvoiceComposePage() {
  const navigate = useNavigate();
  const { id: invoiceIdParam } = useParams();
  const isEdit = Boolean(invoiceIdParam);
  const invoiceId = invoiceIdParam ? Number(invoiceIdParam) : undefined;

  const [billCustomerId, setBillCustomerId] = useState<string>('');
  const [warehouseId, setWarehouseId] = useState<number | undefined>();
  const [dateFrom, setDateFrom] = useState('2026-12-01');
  const [dateTo, setDateTo] = useState('2026-12-31');
  const [description, setDescription] = useState('');
  const [selectedProjects, setSelectedProjects] = useState<number[]>([]);
  const [selectedTrucking, setSelectedTrucking] = useState<number[]>([]);
  const [invoiceVersion, setInvoiceVersion] = useState(1);

  const { data: existingInvoice, isLoading: loadingInvoice } = useQuery({
    queryKey: ['invoice', invoiceId],
    enabled: isEdit && !!invoiceId,
    queryFn: () => api.get<InvoiceRow>(`/invoices/${invoiceId}`),
  });

  React.useEffect(() => {
    if (!existingInvoice) return;
    setBillCustomerId(existingInvoice.bill_customer_id);
    setWarehouseId(existingInvoice.warehouse_id);
    setDateFrom(existingInvoice.date_from);
    setDateTo(existingInvoice.date_to);
    setDescription(existingInvoice.description ?? '');
    setInvoiceVersion(existingInvoice.version);
    setSelectedProjects((existingInvoice.projects ?? []).map((p) => p.id));
    setSelectedTrucking((existingInvoice.trucking ?? []).map((t) => t.id));
  }, [existingInvoice]);

  const { data: whData } = useWarehousesLookup(true);
  const { data: billCustomers } = useQuery({
    queryKey: ['bill-customers'],
    queryFn: () => api.get<{ items: BillCustomer[] }>('/bill/customers'),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
  });

  const eligibleEnabled = !!billCustomerId && !!warehouseId;
  const { data: eligibleProjects } = useQuery({
    queryKey: ['eligible-projects', billCustomerId, warehouseId, dateFrom, dateTo, isEdit, invoiceId],
    enabled: eligibleEnabled,
    queryFn: () =>
      api.get<ListResponse<ProjectRow>>('/projects', {
        bill_customer_id: billCustomerId,
        warehouse_id: warehouseId,
        date_from: dateFrom,
        date_to: dateTo,
        unbilled_only: 'true',
        include_invoice_id: isEdit && invoiceId ? invoiceId : undefined,
        page_size: 200,
      }),
  });
  const { data: eligibleTrucking } = useQuery({
    queryKey: ['eligible-trucking', billCustomerId, warehouseId, dateFrom, dateTo, isEdit, invoiceId],
    enabled: eligibleEnabled,
    queryFn: () =>
      api.get<ListResponse<TruckingRow>>('/trucking', {
        bill_customer_id: billCustomerId,
        warehouse_id: warehouseId,
        date_from: dateFrom,
        date_to: dateTo,
        unbilled_only: 'true',
        include_invoice_id: isEdit && invoiceId ? invoiceId : undefined,
        page_size: 200,
      }),
  });

  React.useEffect(() => {
    if (isEdit) return;
    setSelectedProjects((eligibleProjects?.items ?? []).map((p) => p.id));
  }, [eligibleProjects, isEdit]);
  React.useEffect(() => {
    if (isEdit) return;
    setSelectedTrucking((eligibleTrucking?.items ?? []).map((t) => t.id));
  }, [eligibleTrucking, isEdit]);

  const onSave = async () => {
    if (!billCustomerId || !warehouseId) return;
    if (selectedProjects.length + selectedTrucking.length === 0) {
      message.error('Select at least one project or trucking row.');
      return;
    }
    try {
      if (isEdit && invoiceId) {
        await api.patch(`/invoices/${invoiceId}`, {
          version: invoiceVersion,
          date_from: dateFrom,
          date_to: dateTo,
          description: description || null,
          project_ids: selectedProjects,
          trucking_ids: selectedTrucking,
          billable_charge_ids: [],
        });
        message.success('Invoice updated.');
        navigate(`/invoices/view/${invoiceId}`);
        return;
      }
      const custName = billCustomers?.items.find((c) => c.id === billCustomerId)?.name ?? billCustomerId;
      const created = await api.post<{ id: number }>('/invoices', {
        bill_customer_id: billCustomerId,
        bill_customer_name: custName,
        warehouse_id: warehouseId,
        date_from: dateFrom,
        date_to: dateTo,
        description,
        project_ids: selectedProjects,
        trucking_ids: selectedTrucking,
      });
      message.success('Local invoice composed.');
      navigate(`/invoices/view/${created.id}`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Failed to save invoice.');
    }
  };

  if (isEdit && loadingInvoice) {
    return <Card loading title="Edit Local Invoice" />;
  }

  if (
    isEdit &&
    existingInvoice &&
    existingInvoice.push_status !== 'none' &&
    existingInvoice.push_status !== 'failed'
  ) {
    return (
      <Card title="Edit Local Invoice">
        <Alert
          type="warning"
          showIcon
          message="Only unpushed invoices can be edited. Open the view page or use lock override workflows for pushed invoices."
        />
        <Link to={`/invoices/view/${invoiceId}`}>Back to invoice</Link>
      </Card>
    );
  }

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card title={isEdit ? 'Edit Local Invoice' : 'Compose Local Invoice'}>
        <Space wrap className="whrep-mb-16">
          <Select
            placeholder="Select Bill.com Customer"
            showSearch
            optionFilterProp="label"
            style={{ width: 260 }}
            disabled={isEdit}
            value={billCustomerId || undefined}
            onChange={setBillCustomerId}
            options={(billCustomers?.items ?? []).map((c) => ({ label: c.name, value: c.id }))}
          />
          <Select
            placeholder="Select Warehouse"
            style={{ width: 200 }}
            disabled={isEdit}
            value={warehouseId}
            onChange={setWarehouseId}
            options={(whData?.items ?? []).map((w) => ({ label: w.name, value: w.id }))}
          />
          <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          <Input
            placeholder="Optional local description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            style={{ width: 260 }}
          />
        </Space>
        <Button
          type="primary"
          disabled={selectedProjects.length + selectedTrucking.length === 0}
          onClick={onSave}
        >
          {isEdit ? 'Save Changes' : 'Save Local Invoice'} ({selectedProjects.length + selectedTrucking.length}{' '}
          selected)
        </Button>
        {isEdit && <Link to={`/invoices/view/${invoiceId}`}>Cancel</Link>}
      </Card>
      <Card title="Eligible Unbilled Projects">
        <Table
          rowKey="id"
          pagination={false}
          rowSelection={{
            selectedRowKeys: selectedProjects,
            onChange: (keys) => setSelectedProjects(keys as number[]),
          }}
          dataSource={eligibleProjects?.items ?? []}
          columns={[
            { title: 'ID', dataIndex: 'id' },
            { title: 'Notes', dataIndex: 'notes' },
            { title: 'Total', dataIndex: 'total', render: formatCurrency },
          ]}
        />
      </Card>
      <Card title="Eligible Unbilled Trucking">
        <Table
          rowKey="id"
          pagination={false}
          rowSelection={{
            selectedRowKeys: selectedTrucking,
            onChange: (keys) => setSelectedTrucking(keys as number[]),
          }}
          dataSource={eligibleTrucking?.items ?? []}
          columns={[
            { title: 'ID', dataIndex: 'id' },
            { title: 'Extensiv ID', dataIndex: 'extensiv_transaction_id' },
            { title: 'Price Billed', dataIndex: 'price_billed', render: formatCurrency },
          ]}
        />
      </Card>
    </Space>
  );
}

export function InvoiceViewPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const [pushOpen, setPushOpen] = useState(false);
  const [selectedDraft, setSelectedDraft] = useState<string>('');

  const { data, isLoading } = useQuery({
    queryKey: ['invoice', id],
    queryFn: () => api.get<InvoiceRow>(`/invoices/${id}`),
  });

  const canPush = hasPermission('invoices.push') && hasPermission('bill.catalog.read');
  const { data: drafts } = useQuery({
    queryKey: ['bill-drafts', data?.bill_customer_id],
    enabled: pushOpen && !!data?.bill_customer_id && canPush,
    queryFn: () => api.get<{ items: BillDraft[] }>('/bill/invoices', { customer_id: data!.bill_customer_id }),
  });

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card
        title={`Invoice #${id}`}
        loading={isLoading}
        extra={
          <Space>
            {hasPermission('invoices.manage') &&
              data &&
              (data.push_status === 'none' || data.push_status === 'failed') && (
                <Link to={`/invoices/edit/${id}`}>
                  <Button>Edit</Button>
                </Link>
              )}
            {canPush && data && (data.push_status === 'none' || data.push_status === 'failed') && (
              <Button type="primary" onClick={() => setPushOpen(true)}>
                Push to Bill.com
              </Button>
            )}
            <Link to="/invoices">Back</Link>
          </Space>
        }
      >
        {data?.push_error && (
          <Alert type="error" showIcon className="whrep-mb-16" message={`Last push error: ${data.push_error}`} />
        )}
        {data && (
          <Descriptions bordered column={2}>
            <Descriptions.Item label="Client">{data.bill_customer_name}</Descriptions.Item>
            <Descriptions.Item label="Warehouse">{data.warehouse_name}</Descriptions.Item>
            <Descriptions.Item label="Date Range">
              {formatDateMMDDYYYY(data.date_from)} – {formatDateMMDDYYYY(data.date_to)}
            </Descriptions.Item>
            <Descriptions.Item label="Total">{formatCurrency(data.total)}</Descriptions.Item>
            <Descriptions.Item label="Push Status"><StatusTag status={data.push_status} /></Descriptions.Item>
            <Descriptions.Item label="Bill.com Invoice #">{data.invoice_number_in_bill || '—'}</Descriptions.Item>
            <Descriptions.Item label="Description" span={2}>{data.description || '—'}</Descriptions.Item>
          </Descriptions>
        )}
      </Card>

      <Card title="Linked Projects">
        <Table
          rowKey="id"
          pagination={false}
          dataSource={data?.projects ?? []}
          columns={[
            { title: 'ID', dataIndex: 'id' },
            { title: 'Notes', dataIndex: 'notes' },
            { title: 'Total', dataIndex: 'total', render: formatCurrency },
          ]}
        />
      </Card>

      <Card title="Linked Trucking">
        <Table
          rowKey="id"
          pagination={false}
          dataSource={data?.trucking ?? []}
          columns={[
            { title: 'ID', dataIndex: 'id' },
            { title: 'Description', dataIndex: 'description' },
            { title: 'Price Billed', dataIndex: 'priceBilled', render: formatCurrency },
          ]}
        />
      </Card>

      <Modal
        title="Push Invoice Lines to Bill.com Draft"
        open={pushOpen}
        onCancel={() => setPushOpen(false)}
        okButtonProps={{ disabled: !selectedDraft }}
        onOk={async () => {
          try {
            await api.post(`/invoices/${id}/push-to-bill`, {
              bill_draft_invoice_id: selectedDraft,
              idempotency_key: `inv-${id}-${selectedDraft}-${Date.now()}`,
            });
            message.success('Invoice pushed to Bill.com draft.');
            setPushOpen(false);
            qc.invalidateQueries({ queryKey: ['invoice', id] });
          } catch (err) {
            message.error(err instanceof Error ? err.message : 'Push failed.');
          }
        }}
      >
        <Select
          placeholder="Choose a Bill.com draft invoice"
          style={{ width: '100%' }}
          value={selectedDraft || undefined}
          onChange={setSelectedDraft}
          options={(drafts?.items ?? []).map((d) => ({
            label: `${d.invoiceNumber} (Date: ${d.invoiceDate}, Due: ${d.dueDate})`,
            value: d.id,
          }))}
        />
      </Modal>
    </Space>
  );
}

