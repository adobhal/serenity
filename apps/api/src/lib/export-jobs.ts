import type { Database } from '@whrep/db';
import { jobRuns } from '@whrep/db';
import type { Redis } from 'ioredis';
import { Errors } from './errors.js';
import { getScheduledQueue } from './scheduled-queue.js';

export {
  EXPORT_ASYNC_MIN_RANGE_DAYS,
  countDaysInclusive,
  shouldUseAsyncExport,
} from './export-async-policy.js';

export type AsyncExportJobName =
  | 'async_export_inbounds'
  | 'async_export_outbounds'
  | 'async_export_extensiv';

export async function enqueueAsyncExportJob(
  db: Database,
  redis: Redis,
  input: {
    jobName: AsyncExportJobName;
    requestedByUserId: number | null;
    requestedByApiKeyId?: number | null;
    filters: Record<string, unknown>;
    filename: string;
  },
): Promise<{ job_run_id: number; status: string }> {
  const [run] = await db
    .insert(jobRuns)
    .values({
      jobName: input.jobName,
      status: 'running',
      details: {
        requested_by: input.requestedByUserId,
        requested_by_api_key: input.requestedByApiKeyId ?? null,
        filters: input.filters,
        filename: input.filename,
      },
    })
    .returning();
  if (!run) throw Errors.badGateway('Failed to create export job run.');

  const queue = getScheduledQueue(redis);
  await queue.add(
    input.jobName,
    {
      jobRunId: run.id,
      requestedByUserId: input.requestedByUserId,
      requestedByApiKeyId: input.requestedByApiKeyId ?? null,
      filters: input.filters,
      filename: input.filename,
    },
    { jobId: `${input.jobName}-${run.id}` },
  );

  return { job_run_id: run.id, status: 'running' };
}