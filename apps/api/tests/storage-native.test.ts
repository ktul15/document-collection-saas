import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  configuration,
  location,
} from '../../../infra/storage/local-storage.js';
import {
  createObjectStorage,
  newStorageKey,
} from '../src/infrastructure/storage/object-storage.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const script = fileURLToPath(
  new URL('../../../infra/storage/local-storage.js', import.meta.url),
);
let child: ChildProcess | undefined;
let storage: ReturnType<typeof createObjectStorage>;
const keys: string[] = [];
function command(...args: string[]) {
  execFileSync(process.execPath, [script, ...args], {
    cwd: root,
    stdio: 'pipe',
  });
}
async function start() {
  child = spawn(process.execPath, [script, 'start', 'test'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const started = child;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      started.kill('SIGTERM');
      reject(new Error('Storage readiness timeout.'));
    }, 25000);
    started.once('exit', () => {
      clearTimeout(timeout);
      reject(new Error('Storage startup exited.'));
    });
    started.once('error', () => {
      clearTimeout(timeout);
      reject(new Error('Storage startup failed.'));
    });
    started.stdout?.on('data', (data: Buffer) => {
      if (data.toString().includes('storage.ready')) {
        clearTimeout(timeout);
        resolve();
      }
    });
  });
}
async function stop() {
  if (!child || child.exitCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  await exited;
  child = undefined;
}
beforeAll(async () => {
  command('setup', 'test');
  command('setup', 'demo');
  await start();
  storage = createObjectStorage(configuration('test'));
});
afterAll(async () => {
  try {
    if (storage) {
      for (const key of keys) await storage.delete(key);
    }
  } finally {
    storage?.close();
    await stop();
  }
});
it('persists real private streams through idempotent setup and restart; rejects anonymous and foreign credentials', async () => {
  const key = newStorageKey();
  keys.push(key);
  const bytes = Buffer.from(
    '%PDF-1.4\nDEMO — NOT REAL FINANCIAL DATA\n%%EOF\n',
  );
  await storage.put(
    key,
    Readable.from([bytes]),
    bytes.length,
    'application/pdf',
  );
  const read = await storage.get(key);
  expect(
    Buffer.from(
      await read.body
        .toArray()
        .then((chunks: Buffer[]) => Buffer.concat(chunks)),
    ),
  ).toEqual(bytes);
  await expect(
    storage.put(key, Readable.from([bytes]), bytes.length, 'application/pdf'),
  ).rejects.toMatchObject({ code: 'STORAGE_CONFLICT' });
  for (const path of [
    `/${location('test').bucket}`,
    `/${location('test').bucket}/${key}`,
  ]) {
    const response = await fetch(location('test').endpoint + path);
    expect(response.status).toBe(403);
    await response.body?.cancel();
  }
  const foreign = createObjectStorage({
    ...configuration('test'),
    accessKey: configuration('demo').accessKey,
    secretKey: configuration('demo').secretKey,
  });
  try {
    await expect(foreign.get(key)).rejects.toMatchObject({
      code: 'STORAGE_FAILED',
    });
  } finally {
    foreign.close();
  }
  command('check', 'test');
  command('setup', 'test');
  await stop();
  await start();
  const restarted = await storage.get(key);
  expect(Buffer.concat((await restarted.body.toArray()) as Buffer[])).toEqual(
    bytes,
  );
  await storage.delete(key);
  await storage.delete(key);
  await expect(storage.get(key)).rejects.toMatchObject({
    code: 'STORAGE_NOT_FOUND',
  });
});
it('rejects failed streams and bounds unavailable storage without false success', async () => {
  const key = newStorageKey();
  keys.push(key);
  await expect(
    storage.put(key, Readable.from([Buffer.alloc(8)]), 4, 'application/pdf'),
  ).rejects.toBeDefined();
  await expect(storage.get(key)).rejects.toMatchObject({
    code: 'STORAGE_NOT_FOUND',
  });
  const unavailable = createObjectStorage({
    ...configuration('test'),
    endpoint: 'http://127.0.0.1:1',
    timeoutMs: 200,
  });
  try {
    await expect(unavailable.check()).rejects.toMatchObject({
      code: 'STORAGE_FAILED',
    });
  } finally {
    unavailable.close();
  }
});
it('rejects reset while the real service owns the shared lane lock', () => {
  try {
    command('reset', 'test', '--confirm=dcs-test-storage');
    throw new Error('Expected storage lock refusal.');
  } catch (error) {
    expect((error as { stderr?: Buffer }).stderr?.toString()).toContain(
      'STORAGE_LOCKED:',
    );
  }
});

it('cancels stalled upload sources and sanitizes download deadline failures', async () => {
  const bounded = createObjectStorage({
    ...configuration('test'),
    timeoutMs: 200,
  });
  const key = newStorageKey();
  keys.push(key);
  const stalled = new Readable({ read() {} });
  try {
    await expect(
      bounded.put(key, stalled, 1, 'application/pdf'),
    ).rejects.toMatchObject({ code: 'STORAGE_FAILED' });
    expect(stalled.destroyed).toBe(true);
    await expect(storage.get(key)).rejects.toMatchObject({
      code: 'STORAGE_NOT_FOUND',
    });
  } finally {
    bounded.close();
  }
  const server = createServer((_request, response) => {
    response.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Length': '100',
    });
    response.flushHeaders();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Test listener unavailable.');
  const download = createObjectStorage({
    ...configuration('test'),
    endpoint: `http://127.0.0.1:${address.port}`,
    timeoutMs: 200,
  });
  try {
    const result = await download.get(newStorageKey());
    await expect(result.body.toArray()).rejects.toMatchObject({
      code: 'STORAGE_FAILED',
      message: 'STORAGE_FAILED',
    });
  } finally {
    download.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
it('atomically retires existing or absent keys and blocks later conditional uploads', async () => {
  const bytes = Buffer.from('%PDF-1.7\nDEMO — NOT REAL FINANCIAL DATA');
  for (const existing of [false, true]) {
    const key = newStorageKey();
    keys.push(key);
    if (existing)
      await storage.put(
        key,
        Readable.from([bytes]),
        bytes.length,
        'application/pdf',
      );
    await storage.retire(key);
    await storage.retire(key);
    const retired = await storage.get(key);
    const chunks: Buffer[] = [];
    for await (const chunk of retired.body) chunks.push(chunk as Buffer);
    expect(retired.size).toBe(0);
    expect(Buffer.concat(chunks)).toEqual(Buffer.alloc(0));
    await expect(
      storage.put(key, Readable.from([bytes]), bytes.length, 'application/pdf'),
    ).rejects.toMatchObject({ code: 'STORAGE_CONFLICT' });
  }
});
