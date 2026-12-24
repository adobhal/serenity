import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

export const SCHEDULED_QUEUE_NAME = 'whrep-scheduled';

let queue: Queue | null = null;
let queueConnection: Redis | null = null;

export function getScheduledQueue(redis: Redis): Queue {
  if (!queue) {
    queueConnection = redis.duplicate({ maxRetriesPerRequest: null });
    queue = new Queue(SCHEDULED_QUEUE_NAME, {
      connection: queueConnection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: { count: 200 },
        removeOnFail: { count: 500 },
      },
    });
  }
  return queue;
}

export async function closeScheduledQueue(): Promise<void> {
  const q = queue;
  const conn = queueConnection;
  queue = null;
  queueConnection = null;
  if (q) await q.close().catch(() => undefined);
  if (conn) await conn.quit().catch(() => undefined);
}