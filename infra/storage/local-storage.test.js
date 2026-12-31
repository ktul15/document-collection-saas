import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  closeSync,
  mkdtempSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import {
  commandFailure,
  createChildLifecycle,
  createStorageManagement,
  portFree,
  StorageCommandError,
} from './local-storage.js';

const directories = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});
async function fixture(probePort = () => portFree(0)) {
  const root = mkdtempSync(join(tmpdir(), 'dcs-storage-guards-'));
  directories.push(root);
  const probedPorts = [];
  const management = createStorageManagement(root, {
    probePort: async (port) => {
      probedPorts.push(port);
      await probePort(port);
    },
  });
  await management.main(['setup', 'development']);
  const { directory } = management.location();
  const protectedFile = join(directory, 'data', 'synthetic.txt');
  writeFileSync(protectedFile, 'DEMO — NOT REAL FINANCIAL DATA');
  return {
    root,
    management,
    probedPorts,
    directory,
    protectedFile,
    assertPreserved() {
      assert.equal(
        readFileSync(protectedFile, 'utf8'),
        'DEMO — NOT REAL FINANCIAL DATA',
      );
    },
  };
}
const reset = ['reset', 'development', '--confirm=dcs-development-storage'];
const code = (expected) => (error) =>
  error instanceof StorageCommandError && error.code === expected;

test('reset requires exact confirmation on valid marked storage and refuses other lanes', async () => {
  const f = await fixture();
  for (const args of [
    ['reset', 'development'],
    ['reset', 'development', '--confirm=wrong'],
  ]) {
    await assert.rejects(
      f.management.main(args),
      code('STORAGE_RESET_CONFIRMATION_REQUIRED'),
    );
    f.assertPreserved();
  }
  await f.management.main(['setup', 'test']);
  await assert.rejects(
    f.management.main(['reset', 'test', '--confirm=dcs-test-storage']),
    code('STORAGE_RESET_CONFIRMATION_REQUIRED'),
  );
  f.assertPreserved();
});

test('foreign and missing ownership metadata refuse destructive reset without changing data', async () => {
  const f = await fixture();
  const marker = join(f.directory, 'owner.json');
  const original = JSON.parse(readFileSync(marker, 'utf8'));
  writeFileSync(
    marker,
    JSON.stringify({ ...original, root: join(f.root, 'foreign-checkout') }),
  );
  await assert.rejects(f.management.main(reset), code('STORAGE_FOREIGN_STATE'));
  f.assertPreserved();
  rmSync(marker);
  await assert.rejects(
    f.management.main(reset),
    code('STORAGE_UNMARKED_STATE'),
  );
  f.assertPreserved();
});

test('reset refuses managed, descendant and dangling symlinks and preserves their targets', async () => {
  const f = await fixture();
  const outside = join(f.root, 'outside');
  mkdirSync(outside);
  const target = join(outside, 'protected.txt');
  writeFileSync(target, 'protected target');
  const data = join(f.directory, 'data');
  const nested = join(data, 'nested');
  mkdirSync(nested);
  for (const [path, destination] of [
    [join(nested, 'link'), target],
    [join(nested, 'dangling'), join(outside, 'missing')],
  ]) {
    symlinkSync(destination, path);
    await assert.rejects(
      f.management.main(reset),
      code('STORAGE_SYMLINK_REFUSED'),
    );
    f.assertPreserved();
    assert.equal(readFileSync(target, 'utf8'), 'protected target');
    rmSync(path);
  }
  const marker = join(f.directory, 'owner.json');
  const contents = readFileSync(marker);
  rmSync(marker);
  symlinkSync(target, marker);
  await assert.rejects(
    f.management.main(reset),
    code('STORAGE_SYMLINK_REFUSED'),
  );
  f.assertPreserved();
  assert.equal(readFileSync(target, 'utf8'), 'protected target');
  rmSync(marker);
  writeFileSync(marker, contents);
  const lock = join(f.directory, 'service.lock');
  symlinkSync(join(outside, 'missing'), lock);
  await assert.rejects(
    f.management.main(reset),
    code('STORAGE_SYMLINK_REFUSED'),
  );
  f.assertPreserved();
});

test('the shared lane lock excludes both startup and reset before either can touch data', async () => {
  const f = await fixture();
  const lock = join(f.directory, 'service.lock');
  const descriptor = openSync(lock, 'wx', 0o600);
  try {
    // Model a start/reset critical section already owning this lane, before any port bind.
    const results = await Promise.allSettled([
      f.management.main(reset),
      f.management.main(['start', 'development']),
    ]);
    for (const result of results) {
      assert.equal(result.status, 'rejected');
      assert.match(commandFailure(result.reason), /^STORAGE_LOCKED:/);
    }
    f.assertPreserved();
    // A refusal must not release the other operation's lock.
    assert.throws(() => openSync(lock, 'wx', 0o600), { code: 'EEXIST' });
  } finally {
    closeSync(descriptor);
    rmSync(lock);
  }
  // Reset's failed second-lock acquisition must release only its own management lock.
  await f.management.main(['setup', 'development']);
  f.assertPreserved();
});

test('reset refuses an occupied isolated port without removing objects or stopping its listener', async () => {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert(address && typeof address === 'object');
    const f = await fixture(() => portFree(address.port));
    await assert.rejects(
      f.management.main(reset),
      code('STORAGE_PORT_OCCUPIED'),
    );
    f.assertPreserved();
    assert.equal(server.listening, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('production root configuration refuses management before changing fixture data', async () => {
  const f = await fixture();
  writeFileSync(join(f.root, '.env'), 'NODE_ENV=production\n');
  await assert.rejects(
    f.management.main(reset),
    code('STORAGE_PRODUCTION_REFUSED'),
  );
  f.assertPreserved();
});

test(
  'signal shutdown escalates an unresponsive child and repeated stop requests share the deadline',
  { timeout: 5000 },
  async () => {
    const child = spawn(
      process.execPath,
      [
        '-e',
        "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000);",
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const lifecycle = createChildLifecycle(child, 50);
    try {
      await once(child.stdout, 'data');
      const exited = once(child, 'exit');
      const first = lifecycle.stop();
      assert.equal(lifecycle.stop(), first);
      assert.equal(lifecycle.stopping, true);
      const [, signal] = await exited;
      await first;
      assert.equal(signal, 'SIGKILL');
      assert.equal(lifecycle.ended, true);
    } finally {
      if (!lifecycle.ended) child.kill('SIGKILL');
      await lifecycle.completion;
    }
  },
);

test('CLI diagnostics allowlist actionable causes and never echo raw errors or values', () => {
  for (const [error, expected] of [
    [
      new StorageCommandError('STORAGE_CHECKSUM_MISMATCH'),
      'STORAGE_CHECKSUM_MISMATCH',
    ],
    [
      new StorageCommandError('STORAGE_PLATFORM_UNSUPPORTED'),
      'STORAGE_PLATFORM_UNSUPPORTED',
    ],
    [Object.assign(new Error('SECRET'), { code: 'EEXIST' }), 'STORAGE_LOCKED'],
    [
      Object.assign(new Error('SECRET'), { code: 'ENOENT' }),
      'STORAGE_PREREQUISITE_MISSING',
    ],
    [new Error('SECRET'), 'STORAGE_OPERATION_FAILED'],
    [new StorageCommandError('SECRET'), 'STORAGE_OPERATION_FAILED'],
  ]) {
    assert.match(commandFailure(error), new RegExp(`^${expected}:`));
    assert.equal(commandFailure(error).includes('SECRET'), false);
  }
});

test('exactly confirmed reset clears only isolated fixture objects and preserves credentials and unrelated data', async () => {
  const f = await fixture();
  const owner = readFileSync(join(f.directory, 'owner.json'), 'utf8');
  const unrelated = join(f.root, 'unrelated.txt');
  writeFileSync(unrelated, 'preserve');
  await f.management.main(reset);
  assert.deepEqual(readdirSync(join(f.directory, 'data')), []);
  assert.equal(readFileSync(join(f.directory, 'owner.json'), 'utf8'), owner);
  assert.equal(readFileSync(unrelated, 'utf8'), 'preserve');
  assert.deepEqual(f.probedPorts, [19000, 19001]);
  assert.equal(f.management.location().endpoint, 'http://127.0.0.1:19000');
});
