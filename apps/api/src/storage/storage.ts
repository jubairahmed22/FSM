import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { AppConfig } from '../config.js';

export const STORAGE = Symbol('STORAGE');

/**
 * `Content-Disposition: attachment` for a user-supplied file name (RFC 6266): a plain ASCII
 * fallback without quotes or control characters, plus the exact name encoded as UTF-8.
 */
export function attachmentDisposition(fileName: string): string {
  const fallback =
    fileName
      .normalize('NFKD')
      .replace(/[^\x20-\x7e]/g, '')
      .replace(/["\\;]/g, '')
      .trim() || 'download';
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export interface StoredObject {
  contentType: string | undefined;
  size: number;
}

/**
 * Object storage behind presigned URLs: browsers upload and download directly, the API only
 * signs requests and inspects what arrived. Keys are always organization-prefixed.
 */
export class ObjectStorage {
  private readonly client: S3Client;
  /** Signs URLs with the browser-facing host; the signature covers it. */
  private readonly publicClient: S3Client;

  constructor(private readonly config: AppConfig['storage']) {
    const base = {
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      // Only send checksums S3 requires, so presigned PUTs from browsers stay simple.
      requestChecksumCalculation: 'WHEN_REQUIRED' as const,
      responseChecksumValidation: 'WHEN_REQUIRED' as const,
    };
    this.client = new S3Client({ ...base, endpoint: config.endpoint });
    this.publicClient =
      config.publicEndpoint === config.endpoint
        ? this.client
        : new S3Client({ ...base, endpoint: config.publicEndpoint });
  }

  /**
   * Local/test only: create the bucket and let the web origin upload to it directly. Production
   * buckets are provisioned with the same CORS rule by infrastructure (see the runbook).
   */
  async ensureBucket(webOrigin: string): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.config.bucket }));
    } catch {
      await this.client.send(new CreateBucketCommand({ Bucket: this.config.bucket }));
    }
    await this.client.send(
      new PutBucketCorsCommand({
        Bucket: this.config.bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedOrigins: [webOrigin],
              AllowedMethods: ['GET', 'PUT'],
              AllowedHeaders: ['content-type'],
              MaxAgeSeconds: 600,
            },
          ],
        },
      }),
    );
  }

  /** A PUT URL bound to an exact content type and length, so the upload cannot be swapped. */
  presignUpload(
    key: string,
    contentType: string,
    sizeBytes: number,
    expiresInSeconds = 300,
  ): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        ContentType: contentType,
        ContentLength: sizeBytes,
      }),
      { expiresIn: expiresInSeconds, signableHeaders: new Set(['content-type', 'content-length']) },
    );
  }

  /**
   * A GET URL for an object. With `downloadName` the response asks the browser to save the file
   * under that name instead of showing it.
   */
  presignDownload(
    key: string,
    expiresInSeconds = 900,
    options: { downloadName?: string } = {},
  ): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new GetObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        ...(options.downloadName
          ? { ResponseContentDisposition: attachmentDisposition(options.downloadName) }
          : {}),
      }),
      { expiresIn: expiresInSeconds },
    );
  }

  async head(key: string): Promise<StoredObject | null> {
    try {
      const res = await this.client.send(
        new HeadObjectCommand({ Bucket: this.config.bucket, Key: key }),
      );
      return { contentType: res.ContentType, size: res.ContentLength ?? 0 };
    } catch (error) {
      if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404)
        return null;
      throw error;
    }
  }

  /** The first bytes of an object, for checking that its content matches its declared type. */
  async readPrefix(key: string, bytes: number): Promise<Uint8Array> {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: this.config.bucket, Key: key, Range: `bytes=0-${bytes - 1}` }),
    );
    return res.Body ? await res.Body.transformToByteArray() : new Uint8Array();
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }));
  }

  /** Server-side write, used by tests and seeds. */
  async put(key: string, body: Uint8Array, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  destroy() {
    this.client.destroy();
    if (this.publicClient !== this.client) this.publicClient.destroy();
  }
}
