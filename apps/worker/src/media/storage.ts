import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { WorkerConfig } from '../config.js';

/** The worker's view of object storage: read originals, write and delete derivatives. */
export interface MediaStore {
  /** SHA-256 (hex) and size of an object, streamed so large videos never sit in memory. */
  hash(key: string): Promise<{ sha256: string; size: number }>;
  read(key: string): Promise<Buffer>;
  write(key: string, body: Buffer, contentType: string): Promise<void>;
  /** Deletes an object; deleting one that is already gone is not an error. */
  remove(key: string): Promise<void>;
}

export function createS3MediaStore(config: WorkerConfig['storage']): MediaStore & {
  destroy(): void;
} {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  const get = async (key: string) => {
    const res = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
    if (!res.Body) throw new Error('empty object body');
    return res.Body as Readable;
  };
  return {
    async hash(key) {
      const digest = createHash('sha256');
      let size = 0;
      for await (const chunk of await get(key)) {
        const buf = chunk as Buffer;
        size += buf.length;
        digest.update(buf);
      }
      return { sha256: digest.digest('hex'), size };
    },
    async read(key) {
      const chunks: Buffer[] = [];
      for await (const chunk of await get(key)) chunks.push(chunk as Buffer);
      return Buffer.concat(chunks);
    },
    async write(key, body, contentType) {
      await client.send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
        }),
      );
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }));
    },
    destroy() {
      client.destroy();
    },
  };
}
