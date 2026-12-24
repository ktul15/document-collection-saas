import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'node:net';
import {
  cleanEnvironment,
  sanitized,
  startProcess,
  assertFreePort,
} from './test-processes.js';

test('test child environment excludes inherited database/proxy debug overrides and redacts URLs/passwords', () => {
  const env = cleanEnvironment({
    DATABASE_URL: 'postgresql://test:synthetic-secret@127.0.0.1/test',
    CSRF_SECRET: 'synthetic-csrf-secret',
  });
  assert.equal(
    sanitized(`url ${env.DATABASE_URL} password synthetic-secret`, env),
    'url [REDACTED] password [REDACTED]',
  );
  assert.equal(
    sanitized('secret synthetic-csrf-secret', env),
    'secret [REDACTED]',
  );
  assert.equal(env.PWDEBUG, undefined);
  assert.equal(env.PGHOST, undefined);
});
test('test subprocess failures retain a nonzero result', async () => {
  const child = startProcess(process.execPath, ['-e', 'process.exit(7)'], {
    cwd: process.cwd(),
    env: {},
  });
  try {
    assert.equal(await child.completed, 7);
  } finally {
    await child.stop();
  }
});
test('test subprocess interruption terminates a running child and reports failure', async () => {
  const abort = new AbortController();
  const child = startProcess(
    process.execPath,
    ['-e', "console.log('READY');setInterval(()=>{},1000)"],
    { cwd: process.cwd(), env: {}, signal: abort.signal },
  );
  try {
    for (let i = 0; i < 100 && !child.output.includes('READY'); i++)
      await delay(10);
    assert.match(child.output, /READY/);
    abort.abort();
    assert.notEqual(await child.completed, 0);
  } finally {
    await child.stop();
  }
});
test('test subprocess deadline fails rather than hanging', async () => {
  const child = startProcess(
    process.execPath,
    ['-e', 'setInterval(()=>{},1000)'],
    { cwd: process.cwd(), env: {}, timeoutMs: 100 },
  );
  try {
    assert.notEqual(await child.completed, 0);
  } finally {
    await child.stop();
  }
});
test('occupied test ports are rejected without disturbing their listener', async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(assertFreePort(server.address().port), /occupied/);
    assert.equal(server.listening, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('interruption force-kills a child that ignores SIGTERM within the cleanup bound', async () => {
  const abort = new AbortController();
  const child = startProcess(
    process.execPath,
    [
      '-e',
      "process.on('SIGTERM',()=>{});console.log('READY');setInterval(()=>{},1000)",
    ],
    { cwd: process.cwd(), env: {}, signal: abort.signal },
  );
  try {
    for (let i = 0; i < 100 && !child.output.includes('READY'); i++)
      await delay(10);
    assert.match(child.output, /READY/);
    const started = Date.now();
    abort.abort();
    assert.notEqual(await child.completed, 0);
    assert(Date.now() - started < 5000);
  } finally {
    await child.stop();
  }
});

test('inherited CSRF secrets do not reach build/browser subprocesses without explicit API injection', () => {
  const previous = process.env.CSRF_SECRET;
  process.env.CSRF_SECRET = 'inherited-synthetic-secret';
  try {
    assert.equal(cleanEnvironment().CSRF_SECRET, undefined);
    assert.equal(
      cleanEnvironment({ CSRF_SECRET: 'isolated-test-key' }).CSRF_SECRET,
      'isolated-test-key',
    );
  } finally {
    if (previous === undefined) delete process.env.CSRF_SECRET;
    else process.env.CSRF_SECRET = previous;
  }
});

test('email settings cannot leak into browser/build children and explicit key JSON is redacted', () => {
  const previous = process.env.EMAIL_PAYLOAD_KEYS;
  const previousSmtp = process.env.SMTP_HOST;
  process.env.EMAIL_PAYLOAD_KEYS = 'synthetic-private-keys';
  process.env.SMTP_HOST = 'unrelated.example.test';
  try {
    const env = cleanEnvironment();
    assert.equal(env.EMAIL_PAYLOAD_KEYS, undefined);
    assert.equal(env.SMTP_HOST, undefined);
    assert.equal(
      sanitized(
        'synthetic-private-keys',
        cleanEnvironment({ EMAIL_PAYLOAD_KEYS: 'synthetic-private-keys' }),
      ),
      '[REDACTED]',
    );
  } finally {
    if (previous === undefined) delete process.env.EMAIL_PAYLOAD_KEYS;
    else process.env.EMAIL_PAYLOAD_KEYS = previous;
    if (previousSmtp === undefined) delete process.env.SMTP_HOST;
    else process.env.SMTP_HOST = previousSmtp;
  }
});
