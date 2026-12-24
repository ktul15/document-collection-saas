import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import {
  settings,
  startSink,
  stopSink,
  cleanupSink,
  portFree,
} from './local-email.js';

test('mail operations refuse unmarked/foreign paths, symlinks and invalid ports', async () => {
  const options = settings(true);
  try {
    mkdirSync(options.directory, { recursive: true });
    await assert.rejects(startSink(options), /Unmarked/);
    await assert.rejects(stopSink(options), /Unmarked/);
    await assert.rejects(cleanupSink(options), /Unmarked/);
    writeFileSync(
      join(options.directory, 'owner.json'),
      JSON.stringify({
        root: 'foreign',
        smtpPort: options.smtpPort,
        uiPort: options.uiPort,
      }),
    );
    await assert.rejects(cleanupSink(options), /Foreign/);
    await assert.rejects(startSink({ ...options, smtpPort: 0 }), /Invalid/);
    await assert.rejects(
      startSink({ ...options, directory: '/tmp/not-project-mail' }),
      /Invalid/,
    );
    rmSync(options.directory, { recursive: true });
    symlinkSync('/tmp', options.directory);
    await assert.rejects(startSink(options), /Symlinked/);
  } finally {
    rmSync(options.directory, { recursive: true, force: true });
  }
});
test('mail helper refuses an occupied port without disturbing its listener', async () => {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  try {
    await assert.rejects(portFree(address.port), /occupied/);
    assert.ok(server.listening);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('SMTP readiness rejects EOF, invalid greeting and timeout without relying on socket errors', async () => {
  const { smtpReady } = await import('./local-email.js');
  for (const mode of ['eof', 'invalid', 'timeout']) {
    const sockets = new Set();
    const server = net.createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      if (mode === 'eof') socket.end();
      if (mode === 'invalid') socket.end('500 synthetic failure\r\n');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    let guard;
    try {
      await assert.rejects(
        Promise.race([
          smtpReady(server.address().port),
          new Promise((_, reject) => {
            guard = setTimeout(
              () => reject(new Error('readiness did not settle')),
              1500,
            );
          }),
        ]),
        /SMTP (unavailable|timeout)/,
      );
    } finally {
      clearTimeout(guard);
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    }
  }
});

test('cleanup refuses descendant/dangling symlinks and live mismatched PID identity', async () => {
  const { readFileSync, realpathSync } = await import('node:fs');
  const options = settings(true);
  const root = realpathSync(process.cwd());
  try {
    mkdirSync(options.directory, { recursive: true });
    const owner = { root, smtpPort: options.smtpPort, uiPort: options.uiPort };
    const path = join(options.directory, 'owner.json');
    writeFileSync(path, JSON.stringify(owner));
    symlinkSync(
      join(options.directory, 'does-not-exist'),
      join(options.directory, 'dangling'),
    );
    await assert.rejects(cleanupSink(options), /Symlinked cleanup/);
    rmSync(join(options.directory, 'dangling'));
    mkdirSync(join(options.directory, 'nested'));
    symlinkSync('/tmp', join(options.directory, 'nested', 'external'));
    await assert.rejects(cleanupSink(options), /Symlinked cleanup/);
    rmSync(join(options.directory, 'nested'), { recursive: true });
    writeFileSync(
      path,
      JSON.stringify({
        ...owner,
        pid: process.pid,
        identity: 'intentionally wrong synthetic identity',
      }),
    );
    // This process stays alive; neither operation may signal it or remove its state.
    await assert.rejects(stopSink(options), /ownership mismatch/);
    await assert.rejects(cleanupSink(options), /ownership mismatch/);
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).pid, process.pid);
  } finally {
    rmSync(options.directory, { recursive: true, force: true });
  }
});
