import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

export const SCHEDULED_QUEUE_NAME = 'whrep-scheduled';

let queue: Queue | null = null;

export function getScheduledQueue(redis: Redis): Queue {
  if (!queue) {
    queue = new Queue(SCHEDULED_QUEUE_NAME, {
      connection: redis.duplicate({ maxRetriesPerRequest: null }),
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