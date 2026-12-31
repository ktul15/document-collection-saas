import { randomUUID } from 'node:crypto';
import { Readable, Transform, PassThrough } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
} from '@aws-sdk/client-s3';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import type { StorageConfig } from '../../config/storage.js';

export class StorageError extends Error {
  constructor(
    readonly code:
      | 'STORAGE_UNAVAILABLE'
      | 'STORAGE_FAILED'
      | 'STORAGE_CONFLICT'
      | 'STORAGE_NOT_FOUND'
      | 'STORAGE_INVALID_INPUT',
  ) {
    super(code);
  }
}
// Opaque keys contain no filenames, customer names or caller-controlled paths.
export function newStorageKey() {
  return `objects/${randomUUID()}`;
}
export function validateStorageKey(key: string) {
  if (
    !/^objects\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      key,
    )
  )
    throw new StorageError('STORAGE_INVALID_INPUT');
}
export function createObjectStorage(config: StorageConfig) {
  const client = config.enabled
    ? new S3Client({
        endpoint: config.endpoint,
        region: config.region,
        forcePathStyle: true,
        credentials: {
          accessKeyId: config.accessKey,
          secretAccessKey: config.secretKey,
        },
        maxAttempts: 1,
        requestChecksumCalculation: 'WHEN_REQUIRED',
        requestHandler: new NodeHttpHandler({
          // An early conditional rejection can leave an aborted streaming socket
          // unsafe to reuse. Bound sockets and close them after each operation.
          httpAgent: { keepAlive: false, maxSockets: 8 },
          httpsAgent: { keepAlive: false, maxSockets: 8 },
          connectionTimeout: Math.min(config.timeoutMs, 2000),
          socketTimeout: config.timeoutMs,
        }),
      })
    : undefined;
  function enabled() {
    if (!config.enabled || !client)
      throw new StorageError('STORAGE_UNAVAILABLE');
    return { config, client };
  }
  async function operation<T>(
    run: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const { config } = enabled();
    try {
      return await run(AbortSignal.timeout(config.timeoutMs));
    } catch (error) {
      if (error instanceof StorageError) throw error;
      const status = (error as { $metadata?: { httpStatusCode?: number } })
        .$metadata?.httpStatusCode;
      throw new StorageError(
        status === 412 || status === 409
          ? 'STORAGE_CONFLICT'
          : status === 404
            ? 'STORAGE_NOT_FOUND'
            : 'STORAGE_FAILED',
      );
    }
  }
  return {
    async check() {
      const { config, client } = enabled();
      await operation((abortSignal) =>
        client.send(new HeadBucketCommand({ Bucket: config.bucket }), {
          abortSignal,
        }),
      );
    },
    async put(
      key: string,
      body: Readable,
      size: number,
      mediaType: 'application/pdf' | 'image/jpeg' | 'image/png',
    ) {
      const { config, client } = enabled();
      validateStorageKey(key);
      if (
        !Number.isSafeInteger(size) ||
        size < 1 ||
        size > config.maxFileBytes ||
        !['application/pdf', 'image/jpeg', 'image/png'].includes(mediaType)
      )
        throw new StorageError('STORAGE_INVALID_INPUT');
      let bytes = 0;
      const bounded = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          bytes += chunk.length;
          callback(
            bytes > size ? new StorageError('STORAGE_INVALID_INPUT') : null,
            chunk,
          );
        },
        flush(callback) {
          callback(
            bytes !== size ? new StorageError('STORAGE_INVALID_INPUT') : null,
          );
        },
      });
      // Stream and request share a deadline. Wait for both settlements before returning.
      await operation(async (abortSignal) => {
        const controller = new AbortController();
        const signal = AbortSignal.any([abortSignal, controller.signal]);
        const cancel = (error: unknown): never => {
          controller.abort();
          bounded.destroy();
          throw error;
        };
        const sending = client
          .send(
            new PutObjectCommand({
              Bucket: config.bucket,
              Key: key,
              Body: bounded,
              ContentLength: size,
              ContentType: mediaType,
              IfNoneMatch: '*',
            }),
            { abortSignal: signal },
          )
          .catch(cancel);
        const copying = pipeline(body, bounded, { signal }).catch(cancel);
        const results = await Promise.allSettled([
          sending.finally(() => bounded.destroy()),
          copying,
        ]);
        for (const result of results)
          if (result.status === 'rejected') throw result.reason;
      });
    },
    async get(key: string) {
      const { config, client } = enabled();
      validateStorageKey(key);
      return operation(async (abortSignal) => {
        const result = await client.send(
          new GetObjectCommand({ Bucket: config.bucket, Key: key }),
          { abortSignal },
        );
        if (!(result.Body instanceof Readable))
          throw new StorageError('STORAGE_FAILED');
        const body = new PassThrough();
        // Keep transport errors private, including failures after response headers.
        const source = result.Body;
        source.on('error', () =>
          body.destroy(new StorageError('STORAGE_FAILED')),
        );
        const abort = () => {
          source.destroy();
          body.destroy(new StorageError('STORAGE_FAILED'));
        };
        abortSignal.addEventListener('abort', abort, { once: true });
        body.once('close', () => {
          abortSignal.removeEventListener('abort', abort);
          source.destroy();
        });
        source.pipe(body);
        return {
          body,
          size: result.ContentLength,
          mediaType: result.ContentType,
        };
      });
    },
    // Cleanup must fence late conditional PUTs, not merely delete an absent key.
    // This unconditional atomic write wins over an earlier file commit; a later
    // If-None-Match file commit sees this permanent zero-byte marker and fails.
    // Only durably claimed, unreferenced intents may call this operation.
    async retire(key: string) {
      const { config, client } = enabled();
      validateStorageKey(key);
      await operation((abortSignal) =>
        client.send(
          new PutObjectCommand({
            Bucket: config.bucket,
            Key: key,
            Body: Buffer.alloc(0),
            ContentLength: 0,
            ContentType: 'application/octet-stream',
            Metadata: { 'dcs-retired': 'true' },
          }),
          { abortSignal },
        ),
      );
    },
    async delete(key: string) {
      const { config, client } = enabled();
      validateStorageKey(key);
      await operation((abortSignal) =>
        client.send(
          new DeleteObjectCommand({ Bucket: config.bucket, Key: key }),
          { abortSignal },
        ),
      );
    },
    close() {
      client?.destroy();
    },
  };
}
