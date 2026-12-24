import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

export function cleanEnvironment(extra = {}) {
  return {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) =>
          !key.startsWith('PG') &&
          !key.startsWith('EMAIL_') &&
          !key.startsWith('SMTP_') &&
          ![
            'CSRF_SECRET',
            'DATABASE_URL',
            'TEST_DATABASE_URL',
            'SHADOW_DATABASE_URL',
            'NODE_OPTIONS',
            'DEBUG',
            'PWDEBUG',
          ].includes(key),
      ),
    ),
    ...extra,
  };
}
export function sanitized(output, env) {
  let text = output;
  for (const [key, value] of Object.entries(env)) {
    if (['CSRF_SECRET', 'EMAIL_PAYLOAD_KEYS'].includes(key) && value) {
      text = text.replaceAll(value, '[REDACTED]');
      continue;
    }
    if (!key.endsWith('DATABASE_URL') && key !== 'DATABASE_URL') continue;
    if (!value) continue;
    text = text.replaceAll(value, '[REDACTED]');
    try {
      const password = decodeURIComponent(new URL(value).password);
      if (password) text = text.replaceAll(password, '[REDACTED]');
    } catch {
      /* Invalid URLs are redacted in full. */
    }
  }
  return text;
}
export function startProcess(
  command,
  args,
  { cwd, env, signal, timeoutMs = 120000 },
) {
  if (signal?.aborted) throw new Error('Test run interrupted.');
  const child = spawn(command, args, {
    cwd,
    env: cleanEnvironment(env),
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  let failed = false;
  let done = false;
  const completed = new Promise((resolve) => {
    child.once('error', () => {
      failed = true;
      done = true;
      resolve(1);
    });
    child.once('close', (code) => {
      done = true;
      resolve(failed ? 1 : (code ?? 1));
    });
  });
  const kill = (kind) => {
    if (child.pid) {
      try {
        process.kill(-child.pid, kind);
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }
  };
  let force;
  function stopSoon() {
    failed = true;
    kill('SIGTERM');
    force ??= setTimeout(() => kill('SIGKILL'), 3000);
  }
  const timeout = setTimeout(stopSoon, timeoutMs);

  function capture(chunk) {
    output += chunk.toString();
    if (output.length > 1024 * 1024) {
      output = output.slice(0, 1024 * 1024);
      stopSoon();
    }
  }
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  signal?.addEventListener('abort', stopSoon, { once: true });
  async function stop() {
    clearTimeout(timeout);
    clearTimeout(force);
    signal?.removeEventListener('abort', stopSoon);
    kill('SIGTERM');
    await Promise.race([completed, delay(3000, undefined, { ref: false })]);
    // Also kill descendants if the immediate parent exited before its children.
    kill('SIGKILL');
    await completed;
  }
  return {
    completed,
    stop,
    get output() {
      return sanitized(output, env);
    },
    get exited() {
      return done;
    },
  };
}
export async function runProcess(command, args, options) {
  const process = startProcess(command, args, options);
  try {
    const code = await process.completed;
    console.info(process.output);
    if (code !== 0) throw new Error('Test subprocess failed.');
  } finally {
    await process.stop();
  }
}
export async function assertFreePort(port) {
  await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', () =>
      reject(new Error(`Test port ${port} is occupied or unavailable.`)),
    );
    probe.listen(port, '127.0.0.1', () =>
      probe.close((error) => (error ? reject(error) : resolve())),
    );
  });
}
export async function waitForServer(url, service, signal, startedText) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (signal.aborted || service.exited)
      throw new Error('Test server failed or run interrupted.');
    if (!startedText || service.output.includes(startedText)) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(500) });
        if (response.status === 200 && !service.exited) return;
      } catch {
        /* Retry only readiness, never registration. */
      }
    }
    await delay(100);
  }
  throw new Error('Test server readiness timed out.');
}
