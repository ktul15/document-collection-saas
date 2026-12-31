import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import net from 'node:net';
import { parseEnv } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import {
  S3Client,
  HeadBucketCommand,
  CreateBucketCommand,
  DeleteBucketPolicyCommand,
} from '@aws-sdk/client-s3';

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const release = 'RELEASE.2025-09-07T16-13-09Z';
const artifacts = {
  'darwin-arm64': [
    'darwin-arm64',
    '7c3b3039b76e55a1b80935848ed83998d5e8d317374f87851f46a019ff5c0aa4',
  ],
  'linux-x64': [
    'linux-amd64',
    '7c5bd8512c6e966455b1d198209358b2d191c77a83ab377c4073281065fb855f',
  ],
};
const commandMessages = {
  STORAGE_INVALID_LANE: 'Use the development, test or demo lane.',
  STORAGE_INVALID_PATH: 'Managed storage path is invalid.',
  STORAGE_SYMLINK_REFUSED:
    'Remove the symlink from managed storage paths after inspecting its ownership.',
  STORAGE_PRODUCTION_REFUSED:
    'Local storage management is disabled in production.',
  STORAGE_FOREIGN_STATE:
    'Storage belongs to another checkout or lane; inspect owner metadata privately.',
  STORAGE_UNMARKED_STATE:
    'Storage ownership metadata is missing; run setup only for a new lane.',
  STORAGE_INVALID_STATE:
    'Storage ownership metadata is invalid; inspect it privately.',
  STORAGE_PORT_OCCUPIED:
    'A reserved storage port is occupied; do not stop an unknown listener.',
  STORAGE_PRIVACY_FAILED: 'Anonymous storage access was not denied.',
  STORAGE_INVALID_ARGUMENTS:
    'Use install, setup, start, check or reset and a valid lane.',
  STORAGE_PLATFORM_UNSUPPORTED:
    'No pinned storage binary exists for this platform.',
  STORAGE_CHECKSUM_MISMATCH:
    'Storage binary checksum mismatch; inspect the local binary before reinstalling.',
  STORAGE_DOWNLOAD_FAILED: 'The pinned storage binary download failed.',
  STORAGE_STARTUP_FAILED:
    'Storage startup failed; inspect the private server log.',
  STORAGE_PROCESS_FAILED:
    'The native storage process failed or required forced shutdown.',
  STORAGE_RESET_CONFIRMATION_REQUIRED:
    'Only reset development --confirm=dcs-development-storage is supported.',
  STORAGE_LOCKED:
    'Storage is locked by another operation or a stale lock; verify ownership before recovery.',
  STORAGE_PREREQUISITE_MISSING:
    'Storage prerequisite is missing; run storage:install and storage:setup.',
  STORAGE_OPERATION_FAILED:
    'Storage operation failed; inspect prerequisites and private logs.',
};
export class StorageCommandError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
export function commandFailure(error) {
  const code =
    error instanceof StorageCommandError &&
    Object.hasOwn(commandMessages, error.code)
      ? error.code
      : error?.code === 'EEXIST'
        ? 'STORAGE_LOCKED'
        : error?.code === 'ENOENT'
          ? 'STORAGE_PREREQUISITE_MISSING'
          : 'STORAGE_OPERATION_FAILED';
  return `${code}: ${commandMessages[code]}`;
}
// Stop starts its deadline when requested, including while main awaits child exit.
export function createChildLifecycle(child, graceMs = 5000) {
  let ended = false;
  let stopping;
  const completion = new Promise((resolve) => {
    child.once('exit', (code) => {
      ended = true;
      resolve(code);
    });
    child.once('error', () => {
      ended = true;
      resolve(1);
    });
  });
  return {
    completion,
    get ended() {
      return ended;
    },
    get stopping() {
      return Boolean(stopping);
    },
    stop() {
      if (stopping) return stopping;
      if (ended) return completion;
      child.kill('SIGTERM');
      const timer = setTimeout(() => {
        if (!ended) child.kill('SIGKILL');
      }, graceMs);
      stopping = completion.finally(() => clearTimeout(timer));
      return stopping;
    },
  };
}
export function createStorageManagement(projectRoot, dependencies = {}) {
  const root = realpathSync(projectRoot);
  // Trusted test fixtures can probe isolated ports; CLI construction always uses real lane ports.
  const probePort = dependencies.probePort ?? portFree;
  function location(lane = 'development') {
    const index = ['development', 'test', 'demo'].indexOf(lane);
    if (index < 0) throw new StorageCommandError('STORAGE_INVALID_LANE');
    return {
      lane,
      directory: join(root, '.local', 'storage', lane),
      port: 19000 + index * 10,
      bucket: `dcs-${lane}`,
      endpoint: `http://127.0.0.1:${19000 + index * 10}`,
    };
  }
  function safe(path) {
    if (!path.startsWith(join(root, '.local') + '/'))
      throw new StorageCommandError('STORAGE_INVALID_PATH');
    let current = root;
    for (const segment of path.slice(root.length + 1).split('/')) {
      current = join(current, segment);
      try {
        if (lstatSync(current).isSymbolicLink())
          throw new StorageCommandError('STORAGE_SYMLINK_REFUSED');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }
  function guard() {
    const file = join(root, '.env');
    if (
      process.env.NODE_ENV === 'production' ||
      (existsSync(file) &&
        parseEnv(readFileSync(file, 'utf8')).NODE_ENV === 'production')
    )
      throw new StorageCommandError('STORAGE_PRODUCTION_REFUSED');
  }
  function state(options) {
    safe(options.directory);
    safe(join(options.directory, 'owner.json'));
    const marker = join(options.directory, 'owner.json');
    if (!existsSync(marker))
      throw new StorageCommandError('STORAGE_UNMARKED_STATE');
    let value;
    try {
      value = JSON.parse(readFileSync(marker, 'utf8'));
    } catch {
      throw new StorageCommandError('STORAGE_INVALID_STATE');
    }
    if (!value || typeof value !== 'object')
      throw new StorageCommandError('STORAGE_INVALID_STATE');
    if (
      value.root !== realpathSync(root) ||
      value.lane !== options.lane ||
      value.port !== options.port ||
      value.bucket !== options.bucket ||
      !/^[a-f0-9]{32}$/.test(value.accessKey) ||
      !/^[a-f0-9]{64}$/.test(value.secretKey)
    )
      throw new StorageCommandError('STORAGE_FOREIGN_STATE');
    return value;
  }
  async function portFree(port) {
    await new Promise((resolve, reject) => {
      const server = net.createServer();
      server.once('error', () =>
        reject(new StorageCommandError('STORAGE_PORT_OCCUPIED')),
      );
      server.listen(port, '127.0.0.1', () => server.close(resolve));
    });
  }
  function configuration(lane = 'development') {
    const options = location(lane);
    const value = state(options);
    return {
      enabled: true,
      endpoint: options.endpoint,
      bucket: options.bucket,
      region: 'us-east-1',
      accessKey: value.accessKey,
      secretKey: value.secretKey,
      timeoutMs: 30000,
      maxFileBytes: 20971520,
    };
  }
  async function initialize(options) {
    const config = configuration(options.lane);
    const client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.accessKey,
        secretAccessKey: config.secretKey,
      },
      maxAttempts: 1,
    });
    try {
      try {
        await client.send(new HeadBucketCommand({ Bucket: options.bucket }), {
          abortSignal: AbortSignal.timeout(1000),
        });
      } catch (error) {
        if (error.$metadata?.httpStatusCode !== 404) throw error;
        await client.send(new CreateBucketCommand({ Bucket: options.bucket }), {
          abortSignal: AbortSignal.timeout(2000),
        });
      }
      await client.send(
        new DeleteBucketPolicyCommand({ Bucket: options.bucket }),
        { abortSignal: AbortSignal.timeout(2000) },
      );
      for (const path of [
        `/${options.bucket}`,
        `/${options.bucket}/privacy-probe`,
      ]) {
        const response = await fetch(options.endpoint + path, {
          signal: AbortSignal.timeout(1000),
        });
        await response.body?.cancel();
        if (response.status !== 403)
          throw new StorageCommandError('STORAGE_PRIVACY_FAILED');
      }
    } finally {
      client.destroy();
    }
  }
  async function main(args = process.argv.slice(2)) {
    guard();
    const [command, lane = 'development', confirmation] = args;
    if (args.length > 3)
      throw new StorageCommandError('STORAGE_INVALID_ARGUMENTS');
    if (!['install', 'setup', 'start', 'check', 'reset'].includes(command))
      throw new StorageCommandError('STORAGE_INVALID_ARGUMENTS');
    const options = location(lane);
    const base = join(root, '.local', 'storage');
    const binary = join(base, 'bin', 'minio');
    safe(base);
    safe(binary);
    safe(options.directory);
    mkdirSync(base, { recursive: true, mode: 0o700 });
    const locks =
      command === 'start'
        ? [join(options.directory, 'service.lock')]
        : command === 'reset'
          ? [
              join(base, 'management.lock'),
              join(options.directory, 'service.lock'),
            ]
          : [join(base, 'management.lock')];
    const held = [];
    // Start owns its lane lock until the child has exited; reset must own that same lock.
    try {
      for (const lock of locks) {
        safe(lock);
        const descriptor = openSync(lock, 'wx', 0o600);
        held.push({ lock, descriptor });
      }
      if (command === 'install') {
        const artifact = artifacts[`${process.platform}-${process.arch}`];
        if (!artifact)
          throw new StorageCommandError('STORAGE_PLATFORM_UNSUPPORTED');
        const [platform, checksum] = artifact;
        if (existsSync(binary)) {
          if (
            createHash('sha256').update(readFileSync(binary)).digest('hex') !==
            checksum
          )
            throw new StorageCommandError('STORAGE_CHECKSUM_MISMATCH');
          return;
        }
        const response = await fetch(
          `https://github.com/minio/minio/releases/download/${release}/minio.${platform}.${release}`,
          { signal: AbortSignal.timeout(120000) },
        );
        if (!response.ok)
          throw new StorageCommandError('STORAGE_DOWNLOAD_FAILED');
        const bytes = Buffer.from(await response.arrayBuffer());
        if (createHash('sha256').update(bytes).digest('hex') !== checksum)
          throw new StorageCommandError('STORAGE_CHECKSUM_MISMATCH');
        mkdirSync(dirname(binary), { recursive: true, mode: 0o700 });
        writeFileSync(binary, bytes, { flag: 'wx', mode: 0o700 });
      } else if (command === 'setup') {
        if (!existsSync(options.directory)) {
          mkdirSync(options.directory, { mode: 0o700 });
          writeFileSync(
            join(options.directory, 'owner.json'),
            JSON.stringify({
              root: realpathSync(root),
              lane,
              port: options.port,
              bucket: options.bucket,
              accessKey: randomBytes(16).toString('hex'),
              secretKey: randomBytes(32).toString('hex'),
            }),
            { flag: 'wx', mode: 0o600 },
          );
        }
        const value = state(options);
        if (!existsSync(join(options.directory, 'data')))
          mkdirSync(join(options.directory, 'data'), { mode: 0o700 });
        safe(join(options.directory, 'data'));
        const env = {
          STORAGE_ENABLED: 'true',
          STORAGE_ENDPOINT: options.endpoint,
          STORAGE_REGION: 'us-east-1',
          STORAGE_BUCKET: options.bucket,
          STORAGE_ACCESS_KEY: value.accessKey,
          STORAGE_SECRET_KEY: value.secretKey,
        };
        const envPath = join(options.directory, 'connection.env');
        safe(envPath);
        writeFileSync(
          envPath,
          Object.entries(env)
            .map(([key, v]) => `${key}=${v}`)
            .join('\n') + '\n',
          { mode: 0o600 },
        );
        chmodSync(envPath, 0o600);
      } else if (command === 'start') {
        state(options);
        safe(join(options.directory, 'data'));
        const artifact = artifacts[`${process.platform}-${process.arch}`];
        if (
          !artifact ||
          createHash('sha256').update(readFileSync(binary)).digest('hex') !==
            artifact[1]
        )
          throw new StorageCommandError('STORAGE_CHECKSUM_MISMATCH');
        await probePort(options.port);
        await probePort(options.port + 1);
        const config = configuration(lane);
        const logPath = join(options.directory, 'server.log');
        safe(logPath);
        const log = openSync(logPath, 'a', 0o600);
        const child = spawn(
          binary,
          [
            'server',
            join(options.directory, 'data'),
            '--address',
            `127.0.0.1:${options.port}`,
            '--console-address',
            `127.0.0.1:${options.port + 1}`,
          ],
          {
            env: {
              PATH: process.env.PATH,
              HOME: options.directory,
              MINIO_ROOT_USER: config.accessKey,
              MINIO_ROOT_PASSWORD: config.secretKey,
              MINIO_BROWSER: 'off',
              MINIO_UPDATE: 'off',
            },
            stdio: ['ignore', log, log],
          },
        );
        closeSync(log);
        const lifecycle = createChildLifecycle(child);
        const stop = () => {
          void lifecycle.stop();
        };
        process.on('SIGINT', stop);
        process.on('SIGTERM', stop);
        try {
          let ready = false;
          for (
            let attempt = 0;
            attempt < 60 && !lifecycle.ended && !lifecycle.stopping;
            attempt++
          ) {
            try {
              await initialize(options);
              ready = true;
              break;
            } catch {
              await delay(250);
            }
          }
          if (lifecycle.stopping) {
            if ((await lifecycle.stop()) !== 0)
              throw new StorageCommandError('STORAGE_PROCESS_FAILED');
            return;
          }
          if (!ready) throw new StorageCommandError('STORAGE_STARTUP_FAILED');
          console.info('storage.ready');
          const code = await lifecycle.completion;
          if (code !== 0)
            throw new StorageCommandError('STORAGE_PROCESS_FAILED');
        } finally {
          await lifecycle.stop();
          process.off('SIGINT', stop);
          process.off('SIGTERM', stop);
        }
      } else if (command === 'check') {
        state(options);
        await initialize(options);
        console.info('storage.ready');
      } else if (command === 'reset') {
        state(options);
        if (
          confirmation !== `--confirm=dcs-${lane}-storage` ||
          lane !== 'development'
        )
          throw new StorageCommandError('STORAGE_RESET_CONFIRMATION_REQUIRED');
        const data = join(options.directory, 'data');
        safe(data);
        // Refuse symlinks anywhere in the managed object tree before recursive removal.
        const inspect = (path) => {
          for (const item of readdirSync(path, { withFileTypes: true })) {
            const child = join(path, item.name);
            if (item.isSymbolicLink())
              throw new StorageCommandError('STORAGE_SYMLINK_REFUSED');
            if (item.isDirectory()) inspect(child);
          }
        };
        inspect(data);
        await probePort(options.port);
        await probePort(options.port + 1);
        rmSync(data, { recursive: true });
        mkdirSync(data, { mode: 0o700 });
      } else throw new StorageCommandError('STORAGE_INVALID_ARGUMENTS');
    } finally {
      for (const { lock, descriptor } of held.reverse()) {
        closeSync(descriptor);
        rmSync(lock);
      }
    }
  }
  return { location, configuration, main, portFree };
}
const management = createStorageManagement(defaultRoot);
export const { location, configuration, main, portFree } = management;

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((error) => {
    console.error(commandFailure(error));
    process.exitCode = 1;
  });
}
