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

export function shouldQueueAsyncExport(
  dateFrom?: string,
  dateTo?: string,
  forceAsync?: boolean,
  listView?: string,
): boolean {
  if (forceAsync) return true;
  const days = countInclusiveDays(dateFrom, dateTo);
  if (days !== null && days > ASYNC_MIN_DAYS) return true;
  const view = listView?.trim().toLowerCase();
  if (view === 'today') return false;
  if (!dateFrom || !dateTo) return true;
  return false;
}

export async function runSyncOrQueueExport(
  kind: 'inbounds' | 'outbounds',
  filters: Record<string, unknown>,
  downloadPath: string,
  fallbackFilename: string,
): Promise<void> {
  try {
    const dateFrom = filters.date_from as string | undefined;
    const dateTo = filters.date_to as string | undefined;
    const view = filters.view as string | undefined;
    if (shouldQueueAsyncExport(dateFrom, dateTo, false, view)) {
      await queueExportJob(kind, filters);
      return;
    }
    await api.download(downloadPath, {
      query: filters as Record<string, string | number | boolean | null | undefined>,
      fallbackFilename,
    });
  } catch (err) {
    message.error(err instanceof Error ? err.message : 'Export failed.');
  }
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