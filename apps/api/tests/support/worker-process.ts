import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// No token-bearing data or configuration is passed in command arguments/output.
export async function workerProcess(
  compiled: boolean,
  environment: Record<string, string>,
  until: () => Promise<boolean>,
  readyEvent = 'delivery.started',
  expectedExit = 0,
  onStarted?: () => Promise<void>,
) {
  const root = resolve(import.meta.dirname, '../../../..');
  const path = compiled
    ? './apps/api/dist/worker/index.js'
    : './apps/api/src/worker/index.ts';
  const source = `import {startWorker} from '${path}';await startWorker({'tenant:SYNTHETIC':async(_tx,_job,payload)=>payload.recipient==='synthetic@example.test'});`;
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !['DATABASE_URL', 'CSRF_SECRET', 'NODE_OPTIONS', 'DEBUG'].includes(
          key,
        ) &&
        !key.startsWith('EMAIL_') &&
        !key.startsWith('SMTP_') &&
        !key.startsWith('PG'),
    ),
  );
  const child = spawn(
    process.execPath,
    [
      ...(!compiled ? ['--import', 'tsx'] : []),
      '--input-type=module',
      '-e',
      source,
    ],
    {
      cwd: root,
      env: { ...clean, ...environment },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  const exited = once(child, 'close');
  let completed = false;
  void exited.then(() => {
    completed = true;
  });
  try {
    let initialized = false;
    let delivered = false;
    for (let n = 0; n < 200; n++) {
      if (!initialized && output.includes('delivery.started')) {
        initialized = true;
        await onStarted?.();
      }
      if (output.includes(readyEvent) && (await until())) {
        delivered = true;
        break;
      }
      if (completed) break;
      await delay(25);
    }
    if (!delivered)
      throw new Error('Worker process did not deliver synthetic mail.');
    // Failure-path workers terminate themselves. Signaling after their handlers
    // detach can replace the expected failure exit with a platform-dependent signal.
    if (expectedExit === 0) child.kill('SIGTERM');
    const exit = await Promise.race([
      exited,
      delay(6000).then(() => {
        throw new Error('Worker shutdown exceeded deadline.');
      }),
    ]);
    if (exit[0] !== expectedExit || !output.includes('shutdown.completed'))
      throw new Error('Worker shutdown failed.');
    return output;
  } finally {
    if (!completed) child.kill('SIGKILL');
    await exited;
  }
}
