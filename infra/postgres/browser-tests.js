import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withTestDatabase } from './prisma.js';
import { assertNotSymlink } from './local-db.js';
import {
  assertFreePort,
  runProcess,
  startProcess,
  waitForServer,
  cleanEnvironment,
} from './test-processes.js';
const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(
  new URL('../../apps/api/package.json', import.meta.url),
);
const webRequire = createRequire(
  new URL('../../apps/web/package.json', import.meta.url),
);
let ownsOutput = false;
const abort = new AbortController();
const interrupt = () => abort.abort();
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
try {
  if (process.argv.length !== 2)
    throw new Error('Browser target overrides are forbidden.');
  await withTestDatabase(async (env, signal) => {
    assertNotSymlink(join(root, '.local/test-results'));
    assertNotSymlink(join(root, '.local/test-results/playwright'));
    ownsOutput = true;
    await assertFreePort(4318);
    await assertFreePort(4178);
    // Build without exposing test credentials to Vite's bundler.
    await runProcess('npm', ['run', 'build'], {
      cwd: root,
      env: cleanEnvironment({ DCS_TEST_RUNNER: '1', NODE_ENV: 'production' }),
      signal,
    });
    // API/test-process only: no email key enters Vite or browser storage.
    // No worker is started; browser checks inspect durable jobs locally.
    const browserEmail = {
      EMAIL_ENABLED: 'true',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '11025',
      EMAIL_FROM: 'browser@example.test',
      EMAIL_PAYLOAD_KEY_ID: 'browser',
      EMAIL_PAYLOAD_KEYS: JSON.stringify({
        browser: randomBytes(32).toString('hex'),
      }),
    };
    const api = startProcess(process.execPath, ['dist/server.js'], {
      cwd: join(root, 'apps/api'),
      env: {
        ...env,
        CSRF_SECRET: randomBytes(32).toString('hex'),
        API_HOST: '127.0.0.1',
        ...browserEmail,
        API_PORT: '4318',
        APP_ORIGIN: 'http://127.0.0.1:4178',
      },
      signal,
    });
    let web;
    try {
      await waitForServer(
        'http://127.0.0.1:4318/api/v1/health/ready',
        api,
        signal,
        'api.started',
      );
      web = startProcess(
        process.execPath,
        [
          join(dirname(webRequire.resolve('vite/package.json')), 'bin/vite.js'),
          'preview',
          '--config',
          'vite.e2e.config.ts',
          '--host',
          '127.0.0.1',
          '--port',
          '4178',
          '--strictPort',
        ],
        {
          cwd: join(root, 'apps/web'),
          env: cleanEnvironment({
            DCS_TEST_RUNNER: '1',
            NODE_ENV: 'production',
          }),
          signal,
        },
      );
      await waitForServer('http://127.0.0.1:4178/register', web, signal);
      const cli = join(
        dirname(require.resolve('@playwright/test/package.json')),
        'cli.js',
      );
      await runProcess(
        process.execPath,
        [cli, 'test', '--config', 'playwright.config.ts'],
        {
          cwd: join(root, 'apps/api'),
          env: { ...env, ...browserEmail },
          signal,
        },
      );
      if (api.exited || web.exited)
        throw new Error('Browser test server exited unexpectedly.');
    } finally {
      await web?.stop();
      await api.stop();
    }
  }, abort.signal);
  console.info('Browser smoke and test-database cleanup passed.');
} catch {
  console.error(
    'Browser test run failed or was interrupted. Check prerequisites, ports, and sanitized test output.',
  );
  process.exitCode = 1;
} finally {
  if (ownsOutput) {
    assertNotSymlink(join(root, '.local/test-results'));
    assertNotSymlink(join(root, '.local/test-results/playwright'));
    await rm(join(root, '.local/test-results/playwright'), {
      recursive: true,
      force: true,
    });
  }
  process.removeListener('SIGINT', interrupt);
  process.removeListener('SIGTERM', interrupt);
}
