import { api } from '@whrep/api-client';
import { message } from 'antd';

const ASYNC_MIN_DAYS = 62;

export function countInclusiveDays(from?: string, to?: string): number | null {
  if (!from || !to) return null;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  return Math.floor((b - a) / 86_400_000) + 1;
}

export function shouldQueueAsyncExport(dateFrom?: string, dateTo?: string, forceAsync?: boolean): boolean {
  if (forceAsync) return true;
  if (!dateFrom || !dateTo) return true;
  const days = countInclusiveDays(dateFrom, dateTo);
  return days !== null && days > ASYNC_MIN_DAYS;
}

export async function queueExportJob(
  kind: 'inbounds' | 'outbounds' | 'extensiv',
  filters: Record<string, unknown>,
): Promise<number> {
  const res = await api.post<{ job_run_id: number }>(`/exports/${kind}`, {
    filters,
    async: true,
  });
  message.success(`Export queued (job #${res.job_run_id}). Download from Jobs & Integrations when complete.`);
  return res.job_run_id;
}