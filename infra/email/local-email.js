import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  fstatSync,
  openSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const version = 'v1.35.1';
const releases = {
  'darwin-arm64': [
    'mailpit-darwin-arm64.tar.gz',
    'b4a10f859ceaef30f19aa320571a4ea0c885d127e67dcede2bb4da66dd15443a',
  ],
  'linux-x64': [
    'mailpit-linux-amd64.tar.gz',
    'f4c0d62fcb32faa9747037990dc7667a255224055c9ed482511448fd85e94e20',
  ],
};
function safePath(path) {
  const relative = resolve(path)
    .slice(root.length + 1)
    .split('/');
  if (!resolve(path).startsWith(root + '/') || relative[0] !== '.local')
    throw new Error('Invalid mail state path.');
  let part = root;
  for (const segment of relative) {
    part = join(part, segment);
    try {
      if (lstatSync(part).isSymbolicLink())
        throw new Error('Symlinked mail state refused.');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}
export function settings(test = false) {
  return {
    directory: join(
      root,
      '.local',
      test ? `email-test-${process.pid}` : 'email',
    ),
    smtpPort: test ? 11025 : 1025,
    uiPort: test ? 18025 : 8025,
  };
}
function validate(options) {
  safePath(options.directory);
  if (
    dirname(options.directory) !== join(root, '.local') ||
    !/^email(?:-test-\d+)?$/.test(options.directory.split('/').at(-1))
  )
    throw new Error('Invalid mail state path.');
  for (const port of [options.smtpPort, options.uiPort])
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw new Error('Invalid mail port.');
  if (options.smtpPort === options.uiPort)
    throw new Error('Mail ports must differ.');
}
function marker(options) {
  validate(options);
  const path = join(options.directory, 'owner.json');
  if (!existsSync(path) || lstatSync(path).isSymbolicLink())
    throw new Error('Unmarked mail directory refused.');
  const state = JSON.parse(readFileSync(path, 'utf8'));
  if (
    state.root !== realpathSync(root) ||
    state.smtpPort !== options.smtpPort ||
    state.uiPort !== options.uiPort
  )
    throw new Error('Foreign mail directory refused.');
  return state;
}
function identity(pid) {
  if (!Number.isInteger(pid) || pid < 2) return null;
  try {
    return execFileSync(
      'ps',
      ['-p', String(pid), '-o', 'lstart=', '-o', 'command='],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
  } catch {
    return null;
  }
}
function ownedProcess(options, state) {
  if (!state.pid) return false;
  const current = identity(state.pid);
  if (!current) return false;
  if (
    current !== state.identity ||
    !current.includes(join(options.directory, 'messages.db'))
  )
    throw new Error('Mail process ownership mismatch.');
  return true;
}
export async function portFree(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', () => reject(new Error('Mail port occupied.')));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve()));
  });
}
export async function smtpReady(port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    let settled = false;
    const timer = setTimeout(() => settle(new Error('SMTP timeout.')), 500);
    function settle(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeAllListeners('data');
      socket.removeAllListeners('end');
      socket.removeAllListeners('close');
      // Keep the error listener until the destroyed socket is fully closed.
      socket.destroy();
      if (error) reject(error);
      else resolve();
    }
    socket.once('data', (data) =>
      settle(
        data.toString().startsWith('220')
          ? undefined
          : new Error('SMTP unavailable.'),
      ),
    );
    socket.once('error', () => settle(new Error('SMTP unavailable.')));
    socket.once('end', () => settle(new Error('SMTP unavailable.')));
    socket.once('close', () => settle(new Error('SMTP unavailable.')));
  });
}

async function ready(options) {
  await smtpReady(options.smtpPort);
  const response = await fetch(`http://127.0.0.1:${options.uiPort}/readyz`, {
    signal: AbortSignal.timeout(500),
  });
  if (!response.ok) throw new Error('Mail UI unavailable.');
}
export async function install() {
  const release = releases[`${process.platform}-${process.arch}`];
  if (!release) throw new Error('Unsupported native Mailpit platform.');
  const directory = join(root, '.local', 'email-bin');
  safePath(directory);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const response = await fetch(
    `https://github.com/axllent/mailpit/releases/download/${version}/${release[0]}`,
    { signal: AbortSignal.timeout(120000) },
  );
  if (!response.ok) throw new Error('Mailpit download failed.');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== release[1])
    throw new Error('Mailpit checksum mismatch.');
  const archive = join(directory, 'mailpit.tar.gz');
  safePath(archive);
  writeFileSync(archive, bytes, { mode: 0o600 });
  // Extract the one known binary; never arbitrary archive paths.
  const binary = join(directory, 'mailpit');
  safePath(binary);
  const contents = execFileSync('tar', ['-xOf', archive, 'mailpit'], {
    maxBuffer: 100 * 1024 * 1024,
  });
  writeFileSync(binary, contents, { mode: 0o700 });
  chmodSync(binary, 0o700);
  rmSync(archive);
}
// Lock lives outside the removable sink directory. A stale/foreign lock fails closed;
// operators must verify the recorded owner has stopped before deliberate recovery.
async function withLifecycleLock(options, action) {
  validate(options);
  const path = options.directory + '.lock';
  safePath(path);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  let fd;
  const deadline = Date.now() + 15000;
  while (fd === undefined) {
    safePath(path);
    try {
      fd = openSync(path, 'wx', 0o600);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() >= deadline)
        throw new Error(
          'Mail lifecycle lock busy; verify recorded owner before recovery.',
          { cause: error },
        );
      await delay(50);
    }
  }
  const held = fstatSync(fd);
  try {
    writeFileSync(
      fd,
      JSON.stringify({
        root: realpathSync(root),
        pid: process.pid,
        token: randomUUID(),
      }),
    );
    return await action();
  } finally {
    releaseLifecycleLock(path, fd, held);
  }
}
function releaseLifecycleLock(path, fd, held) {
  closeSync(fd);
  const current = lstatSync(path);
  if (
    current.isSymbolicLink() ||
    current.dev !== held.dev ||
    current.ino !== held.ino
  )
    throw new Error('Mail lifecycle lock ownership mismatch.');
  rmSync(path);
}

export function startSink(options = settings()) {
  return withLifecycleLock(options, () => startUnlocked(options));
}
export function stopSink(options = settings()) {
  return withLifecycleLock(options, () => stopUnlocked(options));
}
export function cleanupSink(options = settings()) {
  return withLifecycleLock(options, () => cleanupUnlocked(options));
}
async function startUnlocked(options) {
  validate(options);
  const directory = options.directory;
  if (existsSync(directory)) {
    const state = marker(options);
    if (ownedProcess(options, state)) {
      await ready(options);
      return;
    }
  } else {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(directory, 'owner.json'),
      JSON.stringify({
        root: realpathSync(root),
        smtpPort: options.smtpPort,
        uiPort: options.uiPort,
      }),
      { mode: 0o600 },
    );
  }
  safePath(join(directory, 'messages.db'));
  safePath(join(directory, 'messages.db-wal'));
  safePath(join(directory, 'messages.db-shm'));
  await portFree(options.smtpPort);
  await portFree(options.uiPort);
  const binary = join(root, '.local', 'email-bin', 'mailpit');
  safePath(binary);
  if (!existsSync(binary)) throw new Error('Run npm run email:install first.');
  const output = execFileSync(binary, ['version', '--no-release-check'], {
    encoding: 'utf8',
  });
  if (!output.includes(version)) throw new Error('Unexpected Mailpit version.');
  const child = spawn(
    binary,
    [
      '--database',
      join(directory, 'messages.db'),
      '--smtp',
      `127.0.0.1:${options.smtpPort}`,
      '--listen',
      `127.0.0.1:${options.uiPort}`,
      '--max',
      '100',
      '--max-age',
      '24h',
      '--max-message-size',
      '1',
      '--disable-version-check',
      '--quiet',
    ],
    {
      cwd: directory,
      detached: true,
      stdio: 'ignore',
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: directory },
    },
  );
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  child.unref();
  const state = {
    root: realpathSync(root),
    smtpPort: options.smtpPort,
    uiPort: options.uiPort,
    pid: child.pid,
    identity: identity(child.pid),
  };
  if (!state.identity) throw new Error('Mailpit failed to start.');
  writeFileSync(join(directory, 'owner.json'), JSON.stringify(state), {
    mode: 0o600,
  });
  try {
    for (let attempt = 0; attempt < 50; attempt++) {
      try {
        await ready(options);
        return;
      } catch {
        if (!ownedProcess(options, state)) break;
        await delay(100);
      }
    }
    throw new Error('Mailpit readiness failed.');
  } catch (error) {
    await stopUnlocked(options);
    throw error;
  }
}
async function stopUnlocked(options) {
  const state = marker(options);
  if (!ownedProcess(options, state)) return;
  process.kill(state.pid, 'SIGTERM');
  for (let attempt = 0; attempt < 50; attempt++) {
    if (!ownedProcess(options, state)) return;
    await delay(100);
  }
  throw new Error('Mailpit did not stop; inspect owned process.');
}
async function cleanupUnlocked(options) {
  const state = marker(options);
  if (ownedProcess(options, state))
    throw new Error('Stop Mailpit before cleanup.');
  // Check every descendant: do not traverse even a dangling symlink.
  const { readdirSync } = await import('node:fs');
  function inspect(path) {
    for (const item of readdirSync(path, { withFileTypes: true })) {
      const child = join(path, item.name);
      if (lstatSync(child).isSymbolicLink())
        throw new Error('Symlinked cleanup refused.');
      if (item.isDirectory()) inspect(child);
    }
  }
  inspect(options.directory);
  rmSync(options.directory, { recursive: true });
}
async function main() {
  const command = process.argv[2];
  if (command === 'install') await install();
  else if (command === 'stop-tests') {
    const local = join(root, '.local');
    safePath(local);
    if (existsSync(local))
      for (const name of readdirSync(local))
        if (/^email-test-\d+$/.test(name)) {
          const options = { ...settings(true), directory: join(local, name) };
          await stopSink(options);
          await cleanupSink(options);
        }
  } else if (command === 'start') await startSink();
  else if (command === 'stop') await stopSink();
  else if (command === 'cleanup') await cleanupSink();
  else if (command === 'status') {
    const options = settings();
    if (!ownedProcess(options, marker(options))) {
      process.exitCode = 3;
      console.info('Project Mailpit stopped.');
      return;
    }
    await ready(options);
  } else throw new Error('Unknown mail command.');
  console.info(`Project Mailpit ${command} completed.`);
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
)
  main().catch(() => {
    console.error(
      'Mail lifecycle failed; check marked state, pinned binary and free ports.',
    );
    process.exitCode = 1;
  });
