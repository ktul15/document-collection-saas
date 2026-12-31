import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import {
  createObjectStorage,
  newStorageKey,
} from '../src/infrastructure/storage/object-storage.js';

it('fences a remote file commit after its PUT timed out, without waiting for remote settling', async () => {
  const key = newStorageKey();
  const objects = new Map<string, Buffer>();
  let entered: () => void = () => undefined;
  let release: () => void = () => undefined;
  let committed: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const finished = new Promise<void>((resolve) => {
    committed = resolve;
  });
  let lateStatus = 0;
  const server = createServer((req, res) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const bytes = Buffer.concat(chunks);
      if (bytes.length) {
        entered();
        await gate;
      }
      // Model S3's atomic conditional creation at object commit, not request arrival.
      const status =
        req.headers['if-none-match'] === '*' && objects.has(key) ? 412 : 200;
      if (status === 200) objects.set(key, bytes);
      res.statusCode = status;
      res.end();
      if (bytes.length) {
        lateStatus = status;
        committed();
      }
    })().catch(() => {
      res.destroy();
      committed();
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Synthetic listener missing');
  const storage = createObjectStorage({
    enabled: true,
    endpoint: `http://127.0.0.1:${address.port}`,
    bucket: 'synthetic-test',
    region: 'us-east-1',
    accessKey: 'SYNTHETIC_ACCESS_KEY',
    secretKey: 'SYNTHETIC_SECRET_KEY_NOT_A_CREDENTIAL',
    timeoutMs: 150,
    maxFileBytes: 256,
  });
  try {
    const bytes = Buffer.from('%PDF-1.7\nDEMO — NOT REAL FINANCIAL DATA');
    const put = storage.put(
      key,
      Readable.from([bytes]),
      bytes.length,
      'application/pdf',
    );
    const failure = expect(put).rejects.toMatchObject({
      code: 'STORAGE_FAILED',
    });
    await started;
    await failure;
    await storage.retire(key);
    expect(objects.get(key)).toEqual(Buffer.alloc(0));
    release();
    await finished;
    expect(lateStatus).toBe(412);
    expect(objects.get(key)).toEqual(Buffer.alloc(0));
    await storage.retire(key);
    expect(objects.get(key)).toEqual(Buffer.alloc(0));
  } finally {
    release();
    storage.close();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});
