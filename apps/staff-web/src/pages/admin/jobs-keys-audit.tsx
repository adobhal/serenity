import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Form, Input, Modal, Popconfirm, Select, Space, Table, Tag, Typography, message } from 'antd';
import { useSearchParams } from 'react-router-dom';
import { api, type ListResponse } from '@whrep/api-client';
import { STAFF_PERMISSION_CODES } from '@whrep/contracts';
import { StatusTag, useAuth } from '@whrep/ui';

// ======================== JOBS & INTEGRATION HEALTH ========================
interface JobRunRow {
  id: number;
  jobName: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  errorMessage: string | null;
  details: Record<string, unknown>;
}

export function JobsHealthPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const jobName = params.get('job_name') ?? '';
  const page = Number(params.get('page') ?? 1);

  const canViewAudit = hasPermission('audit.view');
  const { data: health, refetch: refetchHealth, isFetching: healthLoading } = useQuery({
    queryKey: ['integrations-health'],
    enabled: canViewAudit,
    queryFn: () =>
      api.get<{
        bill_com: { ok: boolean; message: string; customer_count?: number };
        extensiv: { ok: boolean; message: string };
        checked_at: string;
      }>('/integrations/health'),
  });

  const { data: runs, isLoading } = useQuery({
    queryKey: ['job-runs', jobName, page],
    queryFn: () =>
      api.get<ListResponse<JobRunRow>>('/jobs/runs', {
        job_name: jobName || undefined,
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
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      {canViewAudit && (
        <Card
          title="Integration Health"
          extra={
            <Button loading={healthLoading} onClick={() => refetchHealth()}>
              Re-test
            </Button>
          }
        >
          <Space direction="vertical">
            <Space>
              <Tag color={health?.bill_com.ok ? 'green' : 'red'}>Bill.com</Tag>
              <span>{health?.bill_com.message}</span>
              {health?.bill_com.customer_count !== undefined && (
                <Typography.Text type="secondary">({health.bill_com.customer_count} customers cached)</Typography.Text>
              )}
            </Space>
            <Space>
              <Tag color={health?.extensiv.ok ? 'green' : 'red'}>Extensiv</Tag>
              <span>{health?.extensiv.message}</span>
            </Space>
            {health?.checked_at && (
              <Typography.Text type="secondary">Last checked {health.checked_at}</Typography.Text>
            )}
          </Space>
        </Card>
      )}

      <Card
        title="Background Jobs"
        extra={
          hasPermission('jobs.backup.trigger') ? (
            <Button
              type="primary"
              onClick={async () => {
                try {
                  await api.post('/jobs/backup/trigger', {});
                  message.success('Nightly backup queued.');
                  qc.invalidateQueries({ queryKey: ['job-runs'] });
                } catch (err) {
                  message.error(err instanceof Error ? err.message : 'Failed to queue backup.');
                }
              }}
            >
              Queue manual Dropbox backup
            </Button>
          ) : null
        }
      >
        <Space className="whrep-mb-16">
          <Select
            allowClear
            placeholder="All job types"
            style={{ width: 280 }}
            value={jobName || undefined}
            onChange={(v) => setParam('job_name', v ?? '')}
            options={[
              { label: 'Nightly Dropbox backup', value: 'nightly_dropbox_backup' },
              { label: 'Async inbounds export', value: 'async_export_inbounds' },
              { label: 'Async outbounds export', value: 'async_export_outbounds' },
              { label: 'Async Extensiv export', value: 'async_export_extensiv' },
              { label: 'Orphan POD cleanup', value: 'orphan_pod_cleanup' },
            ]}
          />
        </Space>
        <Table
          rowKey="id"
          loading={isLoading}
          dataSource={runs?.items ?? []}
          pagination={{
            current: runs?.pagination.page ?? 1,
            pageSize: runs?.pagination.page_size ?? 50,
            total: runs?.pagination.total_items ?? 0,
            onChange: (p) => setParam('page', String(p)),
          }}
          columns={[
            { title: 'ID', dataIndex: 'id', width: 72 },
            { title: 'Job', dataIndex: 'jobName' },
            { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusTag status={s} /> },
            { title: 'Started', dataIndex: 'startedAt' },
            { title: 'Finished', dataIndex: 'finishedAt', render: (v) => v ?? '—' },
            { title: 'Error', dataIndex: 'errorMessage', render: (v) => v || '—' },
            {
              title: 'Actions',
              render: (_, r) =>
                r.status === 'succeeded' && r.details?.storage_key ? (
                  <Button
                    size="small"
                    type="link"
                    onClick={async () => {
                      try {
                        await api.download(`/jobs/runs/${r.id}/download`, {
                          fallbackFilename: String(r.details.filename ?? `export-${r.id}.csv`),
                        });
                      } catch (err) {
                        message.error(err instanceof Error ? err.message : 'Download failed.');
                      }
                    }}
                  >
                    Download
                  </Button>
                ) : null,
            },
          ]}
        />
      </Card>
    </Space>
  );
}

// ======================== SCOPED API KEYS ========================
interface ApiKeyRow {
  id: number;
  name: string;
  prefix: string;
  permissions: string[];
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
}

export function ApiKeysPage() {
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [form] = Form.useForm();

  const { data, isLoading } = useQuery({
    queryKey: ['api-keys'],
    queryFn: () => api.get<{ items: ApiKeyRow[] }>('/api-keys'),
  });

  return (
  <>
    <Card
      title="Scoped Machine API Keys"
      extra={
        <Button type="primary" onClick={() => setCreateOpen(true)}>
          Create API Key
        </Button>
      }
    >
      <Typography.Paragraph type="secondary">
        Keys authenticate integration traffic via <code>Authorization: Bearer &lt;key&gt;</code>. The full secret is
        shown only once at creation; rotate by revoking and creating a new key.
      </Typography.Paragraph>
      <Table
        rowKey="id"
        loading={isLoading}
        dataSource={data?.items ?? []}
        columns={[
          { title: 'Name', dataIndex: 'name' },
          { title: 'Prefix', dataIndex: 'prefix', render: (v: string) => <Typography.Text code>{v}…</Typography.Text> },
          {
            title: 'Permissions',
            dataIndex: 'permissions',
            render: (perms: string[]) => (
              <Space size={[4, 4]} wrap>
                {perms.map((p) => (
                  <Tag key={p}>{p}</Tag>
                ))}
              </Space>
            ),
          },
          { title: 'Last Used', dataIndex: 'last_used_at', render: (v) => v ?? '—' },
          {
            title: 'Status',
            key: 'status',
            render: (_, r) =>
              r.revoked_at ? <Tag color="red">Revoked</Tag> : <Tag color="green">Active</Tag>,
          },
          {
            title: 'Actions',
            render: (_, r) =>
              r.revoked_at ? (
                '—'
              ) : (
                <Popconfirm
                  title="Revoke this API key?"
                  onConfirm={async () => {
                    try {
                      await api.delete(`/api-keys/${r.id}`);
                      message.success('API key revoked.');
                      qc.invalidateQueries({ queryKey: ['api-keys'] });
                    } catch (err) {
                      message.error(err instanceof Error ? err.message : 'Failed to revoke API key.');
                    }
                  }}
                >
                  <Button size="small" danger>
                    Revoke
                  </Button>
                </Popconfirm>
              ),
          },
        ]}
      />
    </Card>

    <Modal
      title="Create API Key"
      open={createOpen}
      onCancel={() => {
        setCreateOpen(false);
        form.resetFields();
      }}
      footer={null}
      destroyOnClose
    >
      <Form
        form={form}
        layout="vertical"
        onFinish={async (vals) => {
          try {
            const res = await api.post<{ api_key: string; name: string }>('/api-keys', {
              name: vals.name,
              permissions: vals.permissions,
              expires_at: typeof vals.expires_at === 'string' && vals.expires_at.trim() ? vals.expires_at.trim() : null,
            });
            setRevealedKey(res.api_key);
            setCreateOpen(false);
            form.resetFields();
            qc.invalidateQueries({ queryKey: ['api-keys'] });
            message.success(`Created key "${res.name}". Copy the secret now — it will not be shown again.`);
          } catch (err) {
            message.error(err instanceof Error ? err.message : 'Create failed.');
          }
        }}
      >
        <Form.Item name="name" label="Name" rules={[{ required: true }]}>
          <Input placeholder="e.g. WMS production ingest" />
        </Form.Item>
        <Form.Item name="permissions" label="Permissions" rules={[{ required: true, type: 'array', min: 1 }]}>
          <Select
            mode="multiple"
            showSearch
            optionFilterProp="label"
            options={STAFF_PERMISSION_CODES.filter((code) => code !== 'account.self').map((code) => ({
              label: code,
              value: code,
            }))}
          />
        </Form.Item>
        <Form.Item name="expires_at" label="Expires At (optional, UTC ISO)">
          <Input placeholder="2027-01-01T00:00:00.000Z" />
        </Form.Item>
        <Button type="primary" htmlType="submit" block>
          Create
        </Button>
      </Form>
    </Modal>

    <Modal
      title="API key secret (copy now)"
      open={Boolean(revealedKey)}
      onCancel={() => setRevealedKey(null)}
      footer={[
        <Button key="close" type="primary" onClick={() => setRevealedKey(null)}>
          I copied it
        </Button>,
      ]}
    >
      <Typography.Paragraph type="warning">This value is shown once. Store it in your secrets manager.</Typography.Paragraph>
      <Input.TextArea readOnly value={revealedKey ?? ''} rows={3} />
    </Modal>
  </>
  );
}

export function AuditLogPage() {
  const [params, setParams] = useSearchParams();
  const action = params.get('action') ?? '';
  const actor = params.get('actor') ?? '';
  const page = Number(params.get('page') ?? 1);

  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.set('page', '1');
    setParams(next);
  };

  const { data: backupData } = useQuery({
    queryKey: ['backup-latest'],
    queryFn: () => api.get<{ latest: { status: string; startedAt: string; finishedAt: string | null; errorMessage: string | null } | null }>('/jobs/backup/latest'),
  });
  const { data, isLoading } = useQuery({
    queryKey: ['audit-logs', action, actor, page],
    queryFn: () =>
      api.get<ListResponse<Record<string, unknown>>>('/audit-logs', {
        action: action || undefined,
        actor: actor || undefined,
        page,
      }),
  });

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card size="small" title="Latest Nightly Dropbox CSV Backup">
        {backupData?.latest ? (
          <Space>
            <StatusTag status={backupData.latest.status} />
            <span>Started: {backupData.latest.startedAt}</span>
            {backupData.latest.errorMessage && <Typography.Text type="danger">{backupData.latest.errorMessage}</Typography.Text>}
          </Space>
        ) : (
          <Typography.Text type="secondary">No backup runs recorded yet.</Typography.Text>
        )}
      </Card>
      <Card title="Audit Log">
        <Space className="whrep-mb-16">
          <Input.Search placeholder="Filter action" defaultValue={action} onSearch={(v) => setParam('action', v)} allowClear />
          <Input.Search placeholder="Filter actor email" defaultValue={actor} onSearch={(v) => setParam('actor', v)} allowClear />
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
            { title: 'Timestamp', dataIndex: 'createdAt' },
            { title: 'Actor', dataIndex: 'actorEmail' },
            { title: 'Action', dataIndex: 'action' },
            { title: 'Target', render: (_, r) => `${r.targetType ?? ''} #${r.targetId ?? ''}` },
          ]}
        />
      </Card>
    </Space>
  );
}

