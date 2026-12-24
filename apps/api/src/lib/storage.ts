import crypto from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { MAX_POD_SIZE_BYTES } from '@whrep/contracts';
import { Errors } from './errors.js';
import type { AppConfig } from '../config.js';

export interface DetectedPodFile {
  ext: string;
  contentType: string;
  sha256: string;
  sizeBytes: number;
}

/**
 * Verifies uploaded proof-of-delivery magic bytes (not just filename/MIME).
 * Allowed: PDF, PNG, JPG/JPEG, WEBP, TIF/TIFF up to 25 MB.
 */
export function verifyPodFileBuffer(buffer: Buffer): DetectedPodFile {
  if (buffer.length === 0) {
    throw Errors.badRequest('Uploaded file is empty.');
  }
  if (buffer.length > MAX_POD_SIZE_BYTES) {
    throw Errors.badRequest('Proof of delivery exceeds maximum size of 25 MB.');
  }

  let detected: { ext: string; contentType: string } | null = null;
  // PDF: %PDF-
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    detected = { ext: 'pdf', contentType: 'application/pdf' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  else if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    detected = { ext: 'png', contentType: 'image/png' };
  }
  // JPEG: FF D8 FF
  else if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    detected = { ext: 'jpg', contentType: 'image/jpeg' };
  }
  // WEBP: RIFF....WEBP
  else if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    detected = { ext: 'webp', contentType: 'image/webp' };
  }
  // TIFF: II*\0 or MM\0*
  else if (
    buffer.length >= 4 &&
    ((buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00) ||
      (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a))
  ) {
    detected = { ext: 'tiff', contentType: 'image/tiff' };
  }

  if (!detected) {
    throw Errors.badRequest(
      'Unsupported file type. Allowed formats: PDF, PNG, JPG, JPEG, WEBP, TIF, TIFF.',
    );
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return { ...detected, sha256, sizeBytes: buffer.length };
}

export interface PodStorage {
  putObject(key: string, body: Buffer, contentType: string): Promise<void>;
  getObject(key: string): Promise<{ body: Buffer; contentType: string } | null>;
  deleteObject(key: string): Promise<void>;
  listObjectKeys(prefix: string): Promise<string[]>;
}

export class S3PodStorage implements PodStorage {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: AppConfig) {
    this.bucket = config.S3_BUCKET;
    this.client = new S3Client({
      region: config.S3_REGION,
      endpoint: config.S3_ENDPOINT || undefined,
      forcePathStyle: config.S3_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: config.S3_ACCESS_KEY_ID,
        secretAccessKey: config.S3_SECRET_ACCESS_KEY,
      },
    });
  }

  async putObject(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async getObject(key: string): Promise<{ body: Buffer; contentType: string } | null> {
    try {
      const res = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (!res.Body) return null;
      const bytes = await res.Body.transformToByteArray();
      return {
        body: Buffer.from(bytes),
        contentType: res.ContentType ?? 'application/octet-stream',
      };
    } catch {
      return null;
    }
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async listObjectKeys(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const res = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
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
}

export class InMemoryPodStorage implements PodStorage {
  private readonly objects = new Map<string, { body: Buffer; contentType: string }>();

  async putObject(key: string, body: Buffer, contentType: string): Promise<void> {
    this.objects.set(key, { body: Buffer.from(body), contentType });
  }

  async getObject(key: string): Promise<{ body: Buffer; contentType: string } | null> {
    return this.objects.get(key) ?? null;
  }

  async deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async listObjectKeys(prefix: string): Promise<string[]> {
    return [...this.objects.keys()].filter((k) => k.startsWith(prefix));
  }
}
