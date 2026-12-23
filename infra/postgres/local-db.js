import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const projectRoot = realpathSync(
  fileURLToPath(new URL('../../', import.meta.url)),
);
const localRoot = join(projectRoot, '.local', 'postgres');
const dataDir = join(localRoot, 'data');
const stateFile = join(localRoot, 'state.json');
const passFile = join(localRoot, 'admin.pgpass');
const port = 55432;
const admin = 'dcs_local_admin';
const role = 'dcs_dev';
const database = 'document_collection_dev';

// Reset cannot consume a caller-supplied URL, host, database, or data path.
export function validateResetRequest(args, nodeEnv) {
  if (
    nodeEnv === 'production' ||
    args.length !== 1 ||
    args[0] !== '--confirm=document_collection_dev'
  ) {
    throw new Error(
      'Reset refused. For this local development database only, use db:reset -- --confirm=document_collection_dev with NODE_ENV other than production.',
    );
  }
}

export function assertNotSymlink(path) {
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error('Refusing symlinked local PostgreSQL paths.');
  }
}

function guardPaths() {
  for (const path of [
    join(projectRoot, '.local'),
    localRoot,
    dataDir,
    stateFile,
    passFile,
    join(localRoot, 'app.pgpass'),
    join(localRoot, 'admin-password'),
    join(localRoot, 'connection.env'),
  ]) {
    assertNotSymlink(path);
  }
}

function cleanEnvironment() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('PG')),
  );
}

function execute(binary, args, input, extraEnv = {}) {
  return spawnSync(binary, args, {
    input,
    encoding: 'utf8',
    env: { ...cleanEnvironment(), ...extraEnv },
    timeout: 60_000,
    maxBuffer: 1024 * 1024,
  });
}

function requireSuccess(result, description) {
  if (result.error || result.status !== 0) {
    // SQL errors can echo statements containing credentials. Keep diagnostics local.
    throw new Error(
      `${description} failed; check local tool setup and private PostgreSQL logs.`,
    );
  }
  return result.stdout.trim();
}

function tools(bin) {
  if (!bin) {
    const result = execute('pg_config', ['--bindir']);
    bin = requireSuccess(
      result,
      'Finding PostgreSQL (put PostgreSQL 18 tools on PATH or set PG_BIN)',
    );
  }
  const resolved = realpathSync(bin);
  for (const name of ['postgres', 'initdb', 'pg_ctl', 'psql', 'pg_isready']) {
    const version = requireSuccess(
      execute(join(resolved, name), ['--version']),
      `Checking ${name}`,
    );
    if (!/\b18\.\d+/.test(version)) {
      throw new Error(
        'Use matching PostgreSQL 18 tools; do not open this cluster with another major.',
      );
    }
  }
  return resolved;
}

function privateFile(path, contents, exclusive = false) {
  writeFileSync(path, contents, { mode: 0o600, flag: exclusive ? 'wx' : 'w' });
}

function loadState() {
  guardPaths();
  if (!existsSync(stateFile)) throw new Error('Run npm run db:setup first.');
  let state;
  try {
    state = JSON.parse(readFileSync(stateFile, 'utf8'));
  } catch {
    throw new Error('Invalid local PostgreSQL state file; inspect it locally.');
  }
  if (
    state === null ||
    typeof state !== 'object' ||
    state.format !== 1 ||
    state.projectRoot !== projectRoot ||
    state.port !== port ||
    !/^[a-f0-9]{48}$/.test(state.appPassword) ||
    typeof state.bin !== 'string'
  ) {
    throw new Error(
      'Local PostgreSQL ownership marker does not match this checkout.',
    );
  }
  state.bin = tools(state.bin);
  if (
    existsSync(join(dataDir, 'PG_VERSION')) &&
    readFileSync(join(dataDir, 'PG_VERSION'), 'utf8').trim() !== '18'
  ) {
    throw new Error('The project cluster must use PostgreSQL major 18.');
  }
  return state;
}

function sql(state, statement, asApp = false) {
  return requireSuccess(
    execute(
      join(state.bin, 'psql'),
      ['-X', '-w', '-v', 'ON_ERROR_STOP=1', '-qAt'],
      statement,
      {
        PGHOST: '127.0.0.1',
        PGPORT: String(port),
        PGUSER: asApp ? role : admin,
        PGDATABASE: asApp ? database : 'postgres',
        PGCONNECT_TIMEOUT: '5',
        PGPASSFILE: asApp ? join(localRoot, 'app.pgpass') : passFile,
      },
    ),
    'Local SQL command',
  );
}

function running(state) {
  const result = execute(join(state.bin, 'pg_ctl'), ['-D', dataDir, 'status']);
  if (!result.error && result.status === 0) return true;
  if (!result.error && result.status === 3) return false;
  throw new Error(
    'Unable to inspect the project cluster; run db:setup if initialization is incomplete.',
  );
}

function assertOwnedServer(state) {
  const actual = sql(state, 'SHOW data_directory;');
  const address = sql(
    state,
    'SELECT host(inet_server_addr()), inet_server_port(), current_user;',
  );
  if (actual !== dataDir || address !== `127.0.0.1|${port}|${admin}`) {
    throw new Error(
      'Refusing to manage a server outside the marked project cluster.',
    );
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', () =>
      reject(
        new Error(`Port ${port} is occupied; no other service was changed.`),
      ),
    );
    probe.listen(port, '127.0.0.1', () => probe.close(resolve));
  });
}

async function start(state) {
  if (!running(state)) {
    await freePort();
    requireSuccess(
      execute(join(state.bin, 'pg_ctl'), [
        '-D',
        dataDir,
        '-l',
        join(localRoot, 'server.log'),
        '-w',
        '-t',
        '15',
        '-o',
        `-h 127.0.0.1 -p ${port} -c unix_socket_directories=''`,
        'start',
      ]),
      'Starting project PostgreSQL',
    );
  }
  assertOwnedServer(state);
}

function stop(state) {
  if (running(state)) {
    assertOwnedServer(state);
    requireSuccess(
      execute(join(state.bin, 'pg_ctl'), [
        '-D',
        dataDir,
        '-m',
        'fast',
        '-w',
        '-t',
        '15',
        'stop',
      ]),
      'Stopping project PostgreSQL',
    );
  }
}

function check(state) {
  assertOwnedServer(state);
  requireSuccess(
    execute(join(state.bin, 'pg_isready'), [
      '-h',
      '127.0.0.1',
      '-p',
      String(port),
    ]),
    'Readiness',
  );
  const actual = sql(
    state,
    'SELECT current_database(), current_user, 1;',
    true,
  );
  const privileges = sql(
    state,
    `SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles WHERE rolname = '${role}';`,
  );
  if (actual !== `${database}|${role}|1` || privileges !== 'f|f|f|f|f') {
    throw new Error(
      'Project login or role privileges do not match the development setup.',
    );
  }
  console.info(
    `Authenticated SQL and readiness passed on 127.0.0.1:${port} (${database}).`,
  );
}

async function setup() {
  guardPaths();
  let state;
  if (!existsSync(stateFile)) {
    const bin = tools(process.env.PG_BIN);
    if (existsSync(localRoot))
      throw new Error(
        'Existing unmarked local PostgreSQL directory preserved; inspect it before setup.',
      );
    mkdirSync(join(projectRoot, '.local'), { recursive: true, mode: 0o700 });
    mkdirSync(localRoot, { mode: 0o700 });
    const password = randomBytes(24).toString('hex');
    state = {
      format: 1,
      projectRoot,
      port,
      bin,
      appPassword: randomBytes(24).toString('hex'),
    };
    privateFile(join(localRoot, 'admin-password'), `${password}\n`, true);
    privateFile(passFile, `127.0.0.1:${port}:*:${admin}:${password}\n`, true);
    privateFile(stateFile, `${JSON.stringify(state)}\n`, true);
  } else {
    state = loadState();
  }
  if (!existsSync(join(dataDir, 'PG_VERSION'))) {
    requireSuccess(
      execute(join(state.bin, 'initdb'), [
        '-D',
        dataDir,
        '-U',
        admin,
        '--pwfile',
        join(localRoot, 'admin-password'),
        '--auth-host=scram-sha-256',
        '--auth-local=scram-sha-256',
        '--encoding=UTF8',
        '--locale=C',
      ]),
      'Initializing the project cluster',
    );
  }
  await start(state);
  if (
    sql(
      state,
      `SELECT EXISTS (SELECT FROM pg_roles WHERE rolname = '${role}');`,
    ) !== 't'
  ) {
    sql(state, `CREATE ROLE ${role};`);
  }
  sql(
    state,
    `ALTER ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${state.appPassword}';`,
  );
  if (
    sql(
      state,
      `SELECT EXISTS (SELECT FROM pg_database WHERE datname = '${database}');`,
    ) !== 't'
  ) {
    sql(state, `CREATE DATABASE ${database} OWNER ${role};`);
  }
  if (
    sql(
      state,
      `SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = '${database}';`,
    ) !== role
  ) {
    throw new Error(
      'Existing project database has an unexpected owner; it was not reset.',
    );
  }
  sql(state, `REVOKE ALL ON DATABASE ${database} FROM PUBLIC;`);
  const env = `NODE_ENV=development\nDATABASE_URL=postgresql://${role}:${state.appPassword}@127.0.0.1:${port}/${database}\n`;
  privateFile(
    join(localRoot, 'app.pgpass'),
    `127.0.0.1:${port}:${database}:${role}:${state.appPassword}\n`,
  );
  privateFile(join(localRoot, 'connection.env'), env);
  const rootEnv = join(projectRoot, '.env');
  if (!existsSync(rootEnv)) {
    privateFile(rootEnv, env, true);
    console.info(
      'Created ignored .env with generated development credentials.',
    );
  } else {
    console.info(
      'Existing .env preserved; project connection settings are in .local/postgres/connection.env.',
    );
  }
  check(state);
}

// Tooling-only boundary: never expose this private management context to HTTP handlers.
export function managedProject() {
  const state = loadState();
  assertOwnedServer(state);
  return {
    projectRoot,
    localRoot,
    port,
    bin: state.bin,
    developmentPassword: state.appPassword,
    sql: (statement) => sql(state, statement),
  };
}

export async function main(args) {
  const [command, ...rest] = args;
  if (command === 'reset') validateResetRequest(rest, process.env.NODE_ENV);
  else if (rest.length)
    throw new Error(
      'Unexpected arguments; project database targets are fixed.',
    );
  if (command === 'setup') return setup();
  if (
    !['start', 'stop', 'restart', 'check', 'status', 'reset'].includes(command)
  ) {
    throw new Error(
      'Use setup, start, stop, restart, check, status, or reset.',
    );
  }
  const state = loadState();
  if (command === 'start') await start(state);
  if (command === 'stop') stop(state);
  if (command === 'restart') {
    stop(state);
    await start(state);
  }
  if (command === 'check') check(state);
  if (command === 'status') {
    if (!running(state)) {
      console.info('Project PostgreSQL is stopped.');
      process.exitCode = 3;
      return;
    }
    check(state);
  }
  if (command === 'reset') {
    assertOwnedServer(state);
    sql(state, `DROP DATABASE ${database} WITH (FORCE);`);
    sql(state, `CREATE DATABASE ${database} OWNER ${role};`);
    sql(state, `REVOKE ALL ON DATABASE ${database} FROM PUBLIC;`);
    check(state);
  }
  console.info(`Project PostgreSQL ${command} completed.`);
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
