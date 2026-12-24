import {
  DeleteObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import { eq, isNotNull } from 'drizzle-orm';
import type { Database } from '@whrep/db';
import { jobRuns, outbounds } from '@whrep/db';
import { loadWorkerConfig, type WorkerConfig } from '../config.js';

function createS3Client(config: WorkerConfig): S3Client {
  return new S3Client({
    region: config.S3_REGION,
    endpoint: config.S3_ENDPOINT || undefined,
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
    credentials: {
      accessKeyId: config.S3_ACCESS_KEY_ID,
      secretAccessKey: config.S3_SECRET_ACCESS_KEY,
    },
  });
}

async function listPodKeys(client: S3Client, bucket: string, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const res = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: token,
      }),
    );
    for (const obj of res.Contents ?? []) {
      if (obj.Key) keys.push(obj.Key);
    }
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (token);
  return keys;
}

/**
 * Section 17.1: periodic orphan POD cleanup — remove object-storage files not referenced by outbounds.delivery_storage_key.
 */
export async function runOrphanPodCleanupJob(
  db: Database,
  config: WorkerConfig = loadWorkerConfig(),
): Promise<{ scanned: number; deleted: number }> {
  const bucket = config.S3_BUCKET;
  const prefix = 'customers/';
  const client = createS3Client(config);

  const [run] = await db
    .insert(jobRuns)
    .values({ jobName: 'orphan_pod_cleanup', status: 'running' })
    .returning();

  try {
    const rows = await db
      .select({ key: outbounds.deliveryStorageKey })
      .from(outbounds)
      .where(isNotNull(outbounds.deliveryStorageKey));
    const referenced = new Set(rows.map((r) => r.key).filter((k): k is string => !!k));
    const storedKeys = await listPodKeys(client, bucket, prefix);

    let deleted = 0;
    for (const key of storedKeys) {
      if (!referenced.has(key)) {
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })).catch(() => undefined);
        deleted += 1;
      }
    }

    const result = { scanned: storedKeys.length, deleted };
    await db
      .update(jobRuns)
      .set({
        status: 'succeeded',
        finishedAt: new Date(),
        details: result,
      })
      .where(eq(jobRuns.id, run!.id));
    return result;
  } catch (err) {
    await db
      .update(jobRuns)
      .set({
        status: 'failed',
        finishedAt: new Date(),
        errorMessage: err instanceof Error ? err.message : String(err),
      })
      .where(eq(jobRuns.id, run!.id));
    throw err;
  }
}