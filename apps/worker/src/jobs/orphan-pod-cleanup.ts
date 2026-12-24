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

interface StoredObjectEntry {
  key: string;
  lastModified: Date | undefined;
}

const DEFAULT_ORPHAN_GRACE_MS = 60 * 60 * 1000;

async function listPodKeys(
  client: S3Client,
  bucket: string,
  prefix: string,
): Promise<StoredObjectEntry[]> {
  const entries: StoredObjectEntry[] = [];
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
      if (obj.Key) entries.push({ key: obj.Key, lastModified: obj.LastModified });
    }
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (token);
  return entries;
}

/**
 * Section 17.1: periodic orphan POD cleanup — remove object-storage files not referenced by outbounds.delivery_storage_key.
 * Skips objects modified within the grace window to avoid racing with in-flight uploads.
 */
export async function runOrphanPodCleanupJob(
  db: Database,
  config: WorkerConfig = loadWorkerConfig(),
  options: { gracePeriodMs?: number; now?: Date } = {},
): Promise<{ scanned: number; deleted: number; skippedRecent: number; errors: number }> {
  const bucket = config.S3_BUCKET;
  const prefix = 'customers/';
  const client = createS3Client(config);
  const graceMs = options.gracePeriodMs ?? DEFAULT_ORPHAN_GRACE_MS;
  const cutoffMs = (options.now ?? new Date()).getTime() - graceMs;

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
    const storedObjects = await listPodKeys(client, bucket, prefix);

    let deleted = 0;
    let skippedRecent = 0;
    let errors = 0;
    for (const obj of storedObjects) {
      if (referenced.has(obj.key)) continue;
      if (obj.lastModified && obj.lastModified.getTime() > cutoffMs) {
        skippedRecent += 1;
        continue;
      }
      try {
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: obj.key }));
        deleted += 1;
      } catch {
        errors += 1;
      }
    }

    const result = { scanned: storedObjects.length, deleted, skippedRecent, errors };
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