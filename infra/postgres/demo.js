import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import { assertNotSymlink, managedProject } from './local-db.js';
import { cleanEnvironment } from './test-processes.js';

class DemoError extends Error {}

const root = fileURLToPath(new URL('../../', import.meta.url)).replace(
  /\/$/,
  '',
);
const require = createRequire(
  new URL('../../apps/api/package.json', import.meta.url),
);
export const demoDatabase = 'document_collection_demo';
export const demoRole = 'dcs_demo';
export const demoMarker = `document_collection_saas:${root}:demo:v1`;
const quote = (value) => `'${value.replaceAll("'", "''")}'`;

export function assertDemoRequest(args, environment, fileEnvironment = {}) {
  const [command, ...rest] = args;
  if (
    environment.NODE_ENV === 'production' ||
    fileEnvironment.NODE_ENV === 'production'
  )
    throw new DemoError('Demo operations are forbidden in production.');
  if (
    !['setup', 'seed', 'reset'].includes(command) ||
    (command === 'reset'
      ? rest.length !== 1 || rest[0] !== `--confirm=${demoDatabase}`
      : rest.length !== 0)
  )
    throw new DemoError(
      'Use demo:setup, demo:seed, or demo:reset -- --confirm=document_collection_demo.',
    );
  // An exported application/test URL is never an implicit demo selection.
  if (
    environment.DATABASE_URL ||
    environment.TEST_DATABASE_URL ||
    environment.SHADOW_DATABASE_URL
  )
    throw new DemoError(
      'Unset exported application/test/shadow database URLs for demo commands.',
    );
}

export function assertDemoTarget(url, expected, mode) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new DemoError('Refusing invalid demo target.');
  }
  if (
    mode === 'production' ||
    url !== expected ||
    parsed.protocol !== 'postgresql:' ||
    parsed.hostname !== '127.0.0.1' ||
    parsed.port !== '55432' ||
    parsed.username !== demoRole ||
    parsed.pathname !== `/${demoDatabase}` ||
    !parsed.password ||
    parsed.search ||
    parsed.hash
  )
    throw new DemoError('Refusing foreign demo target.');
}

export function assertDemoResources(context) {
  if (
    context.sql(
      `SELECT pg_get_userbyid(datdba),shobj_description(oid,'pg_database') FROM pg_database WHERE datname='${demoDatabase}';`,
    ) !== `${demoRole}|${demoMarker}` ||
    context.sql(
      `SELECT shobj_description(oid,'pg_authid'),rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls,rolcanlogin FROM pg_roles WHERE rolname='${demoRole}';`,
    ) !== `${demoMarker}|f|f|f|f|f|t` ||
    context.sql(
      `SELECT count(*) FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname='${demoRole}');`,
    ) !== '0'
  )
    throw new DemoError(
      'Refusing unmarked demo resources or unexpected ownership/privileges.',
    );
}

function fileEnvironment() {
  try {
    return parseEnv(readFileSync(join(root, '.env'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new DemoError('Cannot read root environment file.', { cause: error });
  }
}

function metadata(context, create = false) {
  const path = join(context.localRoot, 'demo.json');
  assertNotSymlink(path);
  if (create && !existsSync(path))
    writeFileSync(
      path,
      JSON.stringify({
        format: 1,
        projectRoot: context.projectRoot,
        databasePassword: randomBytes(24).toString('hex'),
        loginPassword: randomBytes(24).toString('base64url'),
      }),
      { mode: 0o600, flag: 'wx' },
    );
  if (!existsSync(path)) throw new DemoError('Run npm run demo:setup first.');
  const data = JSON.parse(readFileSync(path, 'utf8'));
  if (
    data?.format !== 1 ||
    data.projectRoot !== context.projectRoot ||
    !/^[a-f0-9]{48}$/.test(data.databasePassword) ||
    !/^[A-Za-z0-9_-]{32}$/.test(data.loginPassword) ||
    (statSync(path).mode & 0o077) !== 0
  )
    throw new DemoError('Refusing foreign or non-private demo metadata.');
  return data;
}

export function demoSettings() {
  const values = fileEnvironment();
  // The seed entry point gets a separate demo URL, never DATABASE_URL.
  assertDemoRequest(['seed'], process.env, values);
  const context = managedProject();
  const data = metadata(context);
  const url = `postgresql://${demoRole}:${data.databasePassword}@127.0.0.1:55432/${demoDatabase}`;
  for (const requested of [
    process.env.DEMO_DATABASE_URL,
    values.DEMO_DATABASE_URL,
  ])
    if (requested) assertDemoTarget(requested, url, process.env.NODE_ENV);
  assertDemoResources(context);
  return { url, loginPassword: data.loginPassword };
}

function run(args, env) {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    env: cleanEnvironment(env),
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 1024 * 1024,
  });
  // Child failures can contain SQL, URLs or passwords. Never echo child output.
  if (result.error || result.status !== 0)
    throw new DemoError(
      'Demo operation failed; check marked resources, migrations and prerequisites.',
    );
}

export async function main(args) {
  assertDemoRequest(args, process.env, fileEnvironment());
  const [command] = args;
  if (command === 'setup') {
    const context = managedProject();
    // Refuse foreign resources BEFORE changing role credentials or privileges.
    const roleMarker = context.sql(
      `SELECT shobj_description(oid,'pg_authid') FROM pg_roles WHERE rolname='${demoRole}';`,
    );
    const databaseMarker = context.sql(
      `SELECT pg_get_userbyid(datdba),shobj_description(oid,'pg_database') FROM pg_database WHERE datname='${demoDatabase}';`,
    );
    if (
      (roleMarker && roleMarker !== demoMarker) ||
      (databaseMarker && databaseMarker !== `${demoRole}|${demoMarker}`) ||
      (!roleMarker &&
        context.sql(
          `SELECT count(*) FROM pg_roles WHERE rolname='${demoRole}';`,
        ) !== '0')
    )
      throw new DemoError(
        'Refusing existing unmarked or foreign demo resources.',
      );
    const data = metadata(context, true);
    const expected = `postgresql://${demoRole}:${data.databasePassword}@127.0.0.1:55432/${demoDatabase}`;
    for (const requested of [
      process.env.DEMO_DATABASE_URL,
      fileEnvironment().DEMO_DATABASE_URL,
    ])
      if (requested)
        assertDemoTarget(requested, expected, process.env.NODE_ENV);
    if (!roleMarker)
      context.sql(
        `CREATE ROLE ${demoRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ${quote(data.databasePassword)}; COMMENT ON ROLE ${demoRole} IS ${quote(demoMarker)};`,
      );
    if (!databaseMarker) {
      context.sql(`CREATE DATABASE ${demoDatabase} OWNER ${demoRole};`);
      context.sql(
        `COMMENT ON DATABASE ${demoDatabase} IS ${quote(demoMarker)};`,
      );
    }
    assertDemoResources(context);
    context.sql(`REVOKE ALL ON DATABASE ${demoDatabase} FROM PUBLIC;`);
    const settings = demoSettings();
    run(
      [
        join(dirname(require.resolve('prisma/package.json')), 'build/index.js'),
        'migrate',
        'deploy',
        '--config',
        join(root, 'apps/api/prisma7.config.ts'),
      ],
      { DATABASE_URL: settings.url, SHADOW_DATABASE_URL: '' },
    );
    const envPath = join(context.localRoot, 'demo.env');
    assertNotSymlink(envPath);
    writeFileSync(envPath, `DATABASE_URL=${settings.url}\n`, { mode: 0o600 });
    console.info(
      'Marked demo database prepared and migrations applied. Private connection: .local/postgres/demo.env; demo-only login password: .local/postgres/demo.json (loginPassword).',
    );
    return;
  }
  const settings = demoSettings();
  run(
    [
      '--import',
      require.resolve('tsx'),
      join(root, 'apps/api/prisma/seed.ts'),
      ...args,
    ],
    { DEMO_DATABASE_URL: settings.url, DCS_DEMO_RUNNER: '1' },
  );
  console.info(
    command === 'seed'
      ? 'Demo seed complete (an existing seed is unchanged).'
      : 'Demo data reset; migrations retained. Run npm run demo:seed to reseed.',
  );
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  main(process.argv.slice(2)).catch((error) => {
    console.error(
      error instanceof DemoError
        ? `Demo operation refused or failed: ${error.message}`
        : 'Demo operation refused or failed. Verify private metadata, marked resources and migrations; no child diagnostics are exposed.',
    );
    process.exitCode = 1;
  });
