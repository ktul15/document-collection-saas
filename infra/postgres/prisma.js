import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import { assertNotSymlink, managedProject } from './local-db.js';
import { cleanEnvironment, runProcess } from './test-processes.js';

const root = fileURLToPath(new URL('../../', import.meta.url)).replace(
  /\/$/,
  '',
);
const require = createRequire(
  new URL('../../apps/api/package.json', import.meta.url),
);
const config = join(root, 'apps/api/prisma7.config.ts');
const testName = 'document_collection_test';
const shadowName = 'document_collection_shadow';
const testRole = 'dcs_test';
const marker = `document_collection_saas:${root}:verification`;
const quote = (value) => `'${value.replaceAll("'", "''")}'`;
class ToolingError extends Error {}

export function assertIntegrationTarget(url, expected, mode) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new ToolingError('Refusing invalid integration database target.');
  }
  if (
    mode === 'production' ||
    url !== expected ||
    parsed.protocol !== 'postgresql:' ||
    parsed.hostname !== '127.0.0.1' ||
    parsed.port !== '55432' ||
    parsed.username !== testRole ||
    parsed.pathname !== `/${testName}` ||
    !parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new ToolingError('Refusing non-project integration database target.');
  }
}

function credentials(context) {
  const path = join(context.localRoot, 'verification.json');
  assertNotSymlink(path);
  if (!existsSync(path))
    throw new ToolingError('Run npm run db:prepare-tests first.');
  let data;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new ToolingError('Invalid local verification metadata.');
  }
  if (
    !data ||
    data.format !== 1 ||
    data.projectRoot !== context.projectRoot ||
    !/^[a-f0-9]{48}$/.test(data.testPassword)
  ) {
    throw new ToolingError(
      'Verification metadata does not belong to this checkout.',
    );
  }
  return data;
}

export function verificationSettings() {
  const context = managedProject();
  const data = credentials(context);
  for (const [name, owner] of [
    [testName, testRole],
    [shadowName, 'dcs_dev'],
  ]) {
    if (
      context.sql(
        `SELECT pg_get_userbyid(datdba),shobj_description(oid,'pg_database') FROM pg_database WHERE datname='${name}';`,
      ) !== `${owner}|${marker}`
    ) {
      throw new ToolingError(
        'Verification database ownership/marker no longer matches.',
      );
    }
  }
  return {
    developmentUrl: `postgresql://dcs_dev:${context.developmentPassword}@127.0.0.1:55432/document_collection_dev`,
    shadowUrl: `postgresql://dcs_dev:${context.developmentPassword}@127.0.0.1:55432/${shadowName}`,
    testUrl: `postgresql://${testRole}:${data.testPassword}@127.0.0.1:55432/${testName}`,
  };
}

function prepare() {
  const context = managedProject();
  const path = join(context.localRoot, 'verification.json');
  assertNotSymlink(path);
  if (!existsSync(path))
    writeFileSync(
      path,
      JSON.stringify({
        format: 1,
        projectRoot: context.projectRoot,
        testPassword: randomBytes(24).toString('hex'),
      }),
      { flag: 'wx', mode: 0o600 },
    );
  const data = credentials(context);
  if (
    context.sql(
      `SELECT EXISTS(SELECT FROM pg_roles WHERE rolname = '${testRole}');`,
    ) !== 't'
  ) {
    context.sql(
      `CREATE ROLE ${testRole}; COMMENT ON ROLE ${testRole} IS ${quote(marker)};`,
    );
  }
  if (
    context.sql(
      `SELECT shobj_description(oid,'pg_authid') FROM pg_roles WHERE rolname='${testRole}';`,
    ) !== marker
  ) {
    throw new ToolingError(
      'Existing verification role is unmarked; it was not changed.',
    );
  }
  context.sql(
    `ALTER ROLE ${testRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ${quote(data.testPassword)};`,
  );
  if (
    context.sql(
      `SELECT count(*) FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname='${testRole}');`,
    ) !== '0'
  ) {
    throw new ToolingError(
      'Verification role has unexpected role memberships.',
    );
  }
  for (const [name, owner] of [
    [testName, testRole],
    [shadowName, 'dcs_dev'],
  ]) {
    if (
      context.sql(
        `SELECT EXISTS(SELECT FROM pg_database WHERE datname='${name}');`,
      ) !== 't'
    ) {
      context.sql(`CREATE DATABASE ${name} OWNER ${owner};`);
      context.sql(`COMMENT ON DATABASE ${name} IS ${quote(marker)};`);
    }
    if (
      context.sql(
        `SELECT pg_get_userbyid(datdba),shobj_description(oid,'pg_database') FROM pg_database WHERE datname='${name}';`,
      ) !== `${owner}|${marker}`
    ) {
      throw new ToolingError(
        'Existing verification database has unexpected ownership/marker; no reset performed.',
      );
    }
    context.sql(`REVOKE ALL ON DATABASE ${name} FROM PUBLIC;`);
  }
  const settings = verificationSettings();
  const file = join(context.localRoot, 'prisma.env');
  assertNotSymlink(file);
  writeFileSync(
    file,
    `DATABASE_URL=${settings.developmentUrl}\nSHADOW_DATABASE_URL=${settings.shadowUrl}\nTEST_DATABASE_URL=${settings.testUrl}\n`,
    { mode: 0o600 },
  );
  console.info(
    'Prepared marked test/shadow databases and private .local/postgres/prisma.env; development data was not reset.',
  );
}

function safeOutput(value, secrets) {
  let output = value;
  for (const secret of secrets)
    if (secret) output = output.replaceAll(secret, '[REDACTED]');
  return output;
}

function runCli(args, environment = {}, secrets = []) {
  const cli = join(
    dirname(require.resolve('prisma/package.json')),
    'build/index.js',
  );
  const result = spawnSync(
    process.execPath,
    [cli, ...args, '--config', config],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: 120000,
      maxBuffer: 4 * 1024 * 1024,
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(([key]) => !key.startsWith('PG')),
        ),
        ...environment,
      },
    },
  );
  let fileValues = {};
  try {
    fileValues = parseEnv(readFileSync(join(root, '.env'), 'utf8'));
  } catch {
    /* Config handles file failures safely. */
  }
  const sensitive = [...secrets];
  for (const values of [fileValues, process.env, environment]) {
    for (const key of [
      'DATABASE_URL',
      'TEST_DATABASE_URL',
      'SHADOW_DATABASE_URL',
    ]) {
      const value = values[key];
      if (value) {
        sensitive.push(value);
        try {
          const password = decodeURIComponent(new URL(value).password);
          if (password) sensitive.push(password);
        } catch {
          /* Invalid URLs are redacted in full. */
        }
      }
    }
  }
  const output = safeOutput(
    `${result.stdout ?? ''}${result.stderr ?? ''}`,
    sensitive,
  );
  if (result.error || result.status !== 0) {
    console.error(output);
    throw new ToolingError('Prisma command failed.');
  }
  return args[0] === 'migrate' && args[1] === 'diff'
    ? safeOutput(result.stdout, sensitive)
    : output;
}

function localSettings() {
  const context = managedProject();
  const settings = verificationSettings();
  const values = parseEnv(readFileSync(join(root, '.env'), 'utf8'));
  const requested = process.env.DATABASE_URL ?? values.DATABASE_URL;
  if (requested !== settings.developmentUrl)
    throw new ToolingError(
      'Local Prisma commands require the managed development database URL.',
    );
  if (
    process.env.SHADOW_DATABASE_URL &&
    process.env.SHADOW_DATABASE_URL !== settings.shadowUrl
  )
    throw new ToolingError('Refusing a foreign shadow database.');
  return {
    context,
    settings,
    secrets: [context.developmentPassword, credentials(context).testPassword],
  };
}

export async function withTestDatabase(action, signal) {
  const abort = new AbortController();
  const interrupted = () => abort.abort();
  if (signal?.aborted) abort.abort();
  if (process.env.NODE_ENV === 'production')
    throw new ToolingError(
      'Integration setup is forbidden in production mode.',
    );
  const settings = verificationSettings();
  assertIntegrationTarget(
    process.env.TEST_DATABASE_URL ?? settings.testUrl,
    settings.testUrl,
    process.env.NODE_ENV,
  );
  if (process.env.DATABASE_URL && process.env.DATABASE_URL !== settings.testUrl)
    throw new ToolingError(
      'Do not supply an application DATABASE_URL to integration setup.',
    );
  const { Pool } = require('pg');
  const pool = new Pool({
    connectionString: settings.testUrl,
    max: 1,
    connectionTimeoutMillis: 1000,
    query_timeout: 2000,
    statement_timeout: 2000,
    options: '',
  });
  pool.on('error', () => undefined);

  let client;
  let locked = false;
  let migrated = false;
  signal?.addEventListener('abort', interrupted, { once: true });
  try {
    client = await pool.connect();
    client.on('error', interrupted);
    const identity = await client.query(
      "SELECT current_database() AS db,current_user AS role,shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()",
    );
    const row = identity.rows[0];
    if (
      row?.db !== testName ||
      row?.role !== testRole ||
      row?.marker !== marker
    )
      throw new ToolingError('Integration database identity mismatch.');
    locked = Boolean(
      (await client.query('SELECT pg_try_advisory_lock(687450005) AS locked'))
        .rows[0]?.locked,
    );
    if (!locked)
      throw new ToolingError('Another integration run owns the test database.');
    if (abort.signal.aborted)
      throw new ToolingError('Test run interrupted before reset.');
    // Only the verified, separately owned test database is reset. Never the dev/shadow DB.
    await client.query(
      'DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION dcs_test;',
    );
    const env = {
      DATABASE_URL: settings.testUrl,
      TEST_DATABASE_URL: settings.testUrl,
      NODE_ENV: 'test',
      SHADOW_DATABASE_URL: settings.shadowUrl,
    };
    await runProcess(
      process.execPath,
      [
        join(dirname(require.resolve('prisma/package.json')), 'build/index.js'),
        'migrate',
        'deploy',
        '--config',
        config,
      ],
      { cwd: root, env, signal: abort.signal },
    );
    const before = JSON.stringify(
      (
        await client.query(
          'SELECT migration_name,checksum,finished_at FROM _prisma_migrations ORDER BY migration_name',
        )
      ).rows,
    );
    await runProcess(
      process.execPath,
      [
        join(dirname(require.resolve('prisma/package.json')), 'build/index.js'),
        'migrate',
        'deploy',
        '--config',
        config,
      ],
      { cwd: root, env, signal: abort.signal },
    );
    const after = JSON.stringify(
      (
        await client.query(
          'SELECT migration_name,checksum,finished_at FROM _prisma_migrations ORDER BY migration_name',
        )
      ).rows,
    );
    if (before !== after)
      throw new ToolingError('Migration reapplication changed history.');
    // Upgrade a populated historical M1 database while holding the same lock.
    await client.query(
      'DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION dcs_test;',
    );
    await client.query(
      readFileSync(
        join(
          root,
          'apps/api/prisma/migrations/202612230001_identity_tenancy/migration.sql',
        ),
        'utf8',
      ),
    );
    await runProcess(
      process.execPath,
      [
        join(dirname(require.resolve('prisma/package.json')), 'build/index.js'),
        'migrate',
        'resolve',
        '--applied',
        '202612230001_identity_tenancy',
        '--config',
        config,
      ],
      { cwd: root, env, signal: abort.signal },
    );
    const fixture = await client.query(`
      WITH u AS (
        INSERT INTO users(normalized_email,display_name,password_hash)
        VALUES('upgrade@example.test','Synthetic Upgrade Owner','SYNTHETIC_HASH_ONLY') RETURNING id
      ), o AS (
        INSERT INTO organizations(name) VALUES('Synthetic Upgrade Firm') RETURNING id
      ), m AS (
        INSERT INTO memberships(user_id,organization_id,role)
        SELECT u.id,o.id,'OWNER' FROM u,o RETURNING id,user_id,organization_id
      ), s AS (
        INSERT INTO sessions(user_id,token_hash,expires_at)
        SELECT user_id,repeat('e',64),now()+interval '1 day' FROM m RETURNING id
      ) SELECT m.id AS membership_id,m.user_id,m.organization_id,s.id AS session_id FROM m,s
    `);
    const snapshot = JSON.stringify(
      (
        await client.query(`SELECT
      (SELECT row_to_json(u) FROM users u) AS u,
      (SELECT row_to_json(o) FROM organizations o) AS o,
      (SELECT row_to_json(s) FROM sessions s) AS s,
      (SELECT to_jsonb(m) - 'client_id' FROM memberships m) AS m`)
      ).rows,
    );
    await runProcess(
      process.execPath,
      [
        join(dirname(require.resolve('prisma/package.json')), 'build/index.js'),
        'migrate',
        'deploy',
        '--config',
        config,
      ],
      { cwd: root, env, signal: abort.signal },
    );
    const upgraded = await client.query(
      'SELECT id AS membership_id,user_id,organization_id,role,status,client_id FROM memberships',
    );
    const preserved = JSON.stringify(
      (
        await client.query(`SELECT
      (SELECT row_to_json(u) FROM users u) AS u,
      (SELECT row_to_json(o) FROM organizations o) AS o,
      (SELECT row_to_json(s) FROM sessions s) AS s,
      (SELECT to_jsonb(m) - 'client_id' FROM memberships m) AS m`)
      ).rows,
    );
    const membership = upgraded.rows[0];
    if (
      snapshot !== preserved ||
      upgraded.rowCount !== 1 ||
      membership.role !== 'OWNER' ||
      membership.status !== 'ACTIVE' ||
      membership.client_id !== null ||
      Object.entries(fixture.rows[0]).some(
        ([key, value]) => key !== 'session_id' && membership[key] !== value,
      )
    )
      throw new ToolingError(
        'Populated M1 upgrade did not preserve identity/session data.',
      );
    await client.query(
      'TRUNCATE TABLE submissions, upload_intents, idempotency_records, request_items, requests, template_items, templates, notification_jobs, account_notification_jobs, password_reset_tokens, invitations, audit_events, sessions, memberships, clients, organizations, users',
    );
    console.info('Clean replay, no-op deploy and populated M1 upgrade passed.');
    // Separately prove that #29 client/contact data survives the new audit migration.
    await client.query(
      'DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION dcs_test;',
    );
    for (const migration of [
      '202612230001_identity_tenancy',
      '20261224075712_client_role',
      '20261224075713_client_membership_constraints',
    ]) {
      await client.query(
        readFileSync(
          join(root, 'apps/api/prisma/migrations', migration, 'migration.sql'),
          'utf8',
        ),
      );
      await runProcess(
        process.execPath,
        [
          join(
            dirname(require.resolve('prisma/package.json')),
            'build/index.js',
          ),
          'migrate',
          'resolve',
          '--applied',
          migration,
          '--config',
          config,
        ],
        { cwd: root, env, signal: abort.signal },
      );
    }
    await client.query(`
      WITH u AS (
        INSERT INTO users(normalized_email,display_name,password_hash)
        VALUES('preaudit@example.test','Synthetic Contact','SYNTHETIC_HASH_ONLY') RETURNING id
      ), o AS (
        INSERT INTO organizations(name) VALUES('Synthetic Pre-audit Firm') RETURNING id
      ), c AS (
        INSERT INTO clients(organization_id,business_name,reference_code,internal_notes,archived_at)
        SELECT id,'Synthetic Archived Business','DEMO','Synthetic note',now() FROM o RETURNING id,organization_id
      ), m AS (
        INSERT INTO memberships(user_id,organization_id,role,client_id,status)
        SELECT u.id,c.organization_id,'CLIENT',c.id,'REVOKED' FROM u,c RETURNING user_id
      ) INSERT INTO sessions(user_id,token_hash,expires_at)
        SELECT user_id,repeat('f',64),now()+interval '1 day' FROM m;
    `);
    const tables = [
      'users',
      'organizations',
      'clients',
      'memberships',
      'sessions',
    ];
    const takeSnapshot = async () => {
      const rows = [];
      for (const table of tables) {
        // Table names are fixed internal constants, never caller input.
        rows.push(
          (
            await client.query(
              `SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY id`,
            )
          ).rows,
        );
      }
      return JSON.stringify(rows);
    };
    const preAudit = await takeSnapshot();
    await runProcess(
      process.execPath,
      [
        join(dirname(require.resolve('prisma/package.json')), 'build/index.js'),
        'migrate',
        'deploy',
        '--config',
        config,
      ],
      { cwd: root, env, signal: abort.signal },
    );
    if (
      preAudit !== (await takeSnapshot()) ||
      (await client.query('SELECT count(*)::int AS count FROM audit_events'))
        .rows[0].count !== 0
    )
      throw new ToolingError(
        'Pre-audit upgrade changed data or backfilled events.',
      );
    await client.query(
      'TRUNCATE TABLE submissions, upload_intents, idempotency_records, request_items, requests, template_items, templates, notification_jobs, account_notification_jobs, password_reset_tokens, invitations, audit_events, sessions, memberships, clients, organizations, users',
    );
    console.info(
      'Populated pre-audit client/contact upgrade passed without backfill.',
    );

    // Prove the populated #30 baseline upgrades to the new queue without data changes.
    await client.query(
      'DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION dcs_test;',
    );
    for (const migration of [
      '202612230001_identity_tenancy',
      '20261224075712_client_role',
      '20261224075713_client_membership_constraints',
      '20261224114207_security_audits',
    ]) {
      await client.query(
        readFileSync(
          join(root, 'apps/api/prisma/migrations', migration, 'migration.sql'),
          'utf8',
        ),
      );
      await runProcess(
        process.execPath,
        [
          join(
            dirname(require.resolve('prisma/package.json')),
            'build/index.js',
          ),
          'migrate',
          'resolve',
          '--applied',
          migration,
          '--config',
          config,
        ],
        { cwd: root, env, signal: abort.signal },
      );
    }
    await client.query(`INSERT INTO users(id,normalized_email,display_name,password_hash) VALUES('11111111-1111-4111-8111-111111111111','queue-upgrade@example.test','Synthetic Upgrade','SYNTHETIC_HASH');
      INSERT INTO organizations(id,name) VALUES('22222222-2222-4222-8222-222222222222','Synthetic Upgrade');
      INSERT INTO audit_events(organization_id,actor_type,actor_id,action,entity_type,entity_id) VALUES('22222222-2222-4222-8222-222222222222','USER','11111111-1111-4111-8111-111111111111','auth.owner_registered','ORGANIZATION','22222222-2222-4222-8222-222222222222');`);
    const preQueue = JSON.stringify(
      (
        await client.query(
          `SELECT to_jsonb(u) AS row FROM users u UNION ALL SELECT to_jsonb(o) FROM organizations o UNION ALL SELECT to_jsonb(a) FROM audit_events a`,
        )
      ).rows,
    );
    await runProcess(
      process.execPath,
      [
        join(dirname(require.resolve('prisma/package.json')), 'build/index.js'),
        'migrate',
        'deploy',
        '--config',
        config,
      ],
      { cwd: root, env, signal: abort.signal },
    );
    const postQueue = JSON.stringify(
      (
        await client.query(
          `SELECT to_jsonb(u) AS row FROM users u UNION ALL SELECT to_jsonb(o) FROM organizations o UNION ALL SELECT to_jsonb(a) FROM audit_events a`,
        )
      ).rows,
    );
    if (preQueue !== postQueue)
      throw new ToolingError(
        'Queue migration changed existing identity/audit data.',
      );
    await client.query(
      'TRUNCATE TABLE submissions, upload_intents, idempotency_records, request_items, requests, template_items, templates, notification_jobs, account_notification_jobs, password_reset_tokens, invitations, audit_events, sessions, memberships, clients, organizations, users',
    );
    console.info('Populated pre-queue identity/audit upgrade passed.');
    // Verify #33 preserves populated queue rows, including encrypted retained data.
    await client.query(
      'DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION dcs_test;',
    );
    for (const migration of [
      '202612230001_identity_tenancy',
      '20261224075712_client_role',
      '20261224075713_client_membership_constraints',
      '20261224114207_security_audits',
      '20261224145152_durable_email',
    ]) {
      await client.query(
        readFileSync(
          join(root, 'apps/api/prisma/migrations', migration, 'migration.sql'),
          'utf8',
        ),
      );
      await runProcess(
        process.execPath,
        [
          join(
            dirname(require.resolve('prisma/package.json')),
            'build/index.js',
          ),
          'migrate',
          'resolve',
          '--applied',
          migration,
          '--config',
          config,
        ],
        { cwd: root, env, signal: abort.signal },
      );
    }
    await client.query(`
      INSERT INTO users(id,normalized_email,display_name,password_hash)
        VALUES('11111111-1111-4111-8111-111111111111','invitation-upgrade@example.test','Synthetic Upgrade','SYNTHETIC_HASH');
      INSERT INTO organizations(id,name) VALUES('22222222-2222-4222-8222-222222222222','Synthetic Upgrade');
      INSERT INTO password_reset_tokens(id,user_id,token_hash,expires_at)
        VALUES('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111',repeat('a',64),now()+interval '1 day');
      INSERT INTO notification_jobs(organization_id,source_id,event_type,logical_event_key,expires_at,content_hash,payload)
        VALUES('22222222-2222-4222-8222-222222222222','44444444-4444-4444-8444-444444444444','SYNTHETIC','synthetic-upgrade',now()+interval '1 day',repeat('b',64),'SYNTHETIC_ENVELOPE');
      INSERT INTO account_notification_jobs(user_id,reset_token_id,event_type,logical_event_key,expires_at,content_hash,payload)
        VALUES('11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','PASSWORD_RESET','account-upgrade',now()+interval '1 day',repeat('c',64),'SYNTHETIC_ENVELOPE');
    `);
    const snapshotSql = `SELECT to_jsonb(u) AS row FROM users u UNION ALL SELECT to_jsonb(o) FROM organizations o
      UNION ALL SELECT to_jsonb(r) FROM password_reset_tokens r UNION ALL SELECT to_jsonb(n) - 'invitation_id' - 'request_id' - 'recipient_membership_id' FROM notification_jobs n
      UNION ALL SELECT to_jsonb(a) FROM account_notification_jobs a`;
    const beforeInvitations = JSON.stringify(
      (await client.query(snapshotSql)).rows,
    );
    await runProcess(
      process.execPath,
      [
        join(dirname(require.resolve('prisma/package.json')), 'build/index.js'),
        'migrate',
        'deploy',
        '--config',
        config,
      ],
      { cwd: root, env, signal: abort.signal },
    );
    if (
      beforeInvitations !==
      JSON.stringify((await client.query(snapshotSql)).rows)
    )
      throw new ToolingError(
        'Invitation migration changed existing identity or queue data.',
      );
    await client.query(
      'TRUNCATE TABLE submissions, upload_intents, idempotency_records, request_items, requests, template_items, templates, notification_jobs, account_notification_jobs, password_reset_tokens, invitations, audit_events, sessions, memberships, clients, organizations, users',
    );
    console.info('Populated pre-invitation queue upgrade passed.');

    // Verify #48/#50 against the complete populated M2 baseline in the locked test DB.
    await client.query(
      'DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION dcs_test;',
    );
    for (const migration of [
      '202612230001_identity_tenancy',
      '20261224075712_client_role',
      '20261224075713_client_membership_constraints',
      '20261224114207_security_audits',
      '20261224145152_durable_email',
      '202612250001_invitations',
    ]) {
      await client.query(
        readFileSync(
          join(root, 'apps/api/prisma/migrations', migration, 'migration.sql'),
          'utf8',
        ),
      );
      await runProcess(
        process.execPath,
        [
          join(
            dirname(require.resolve('prisma/package.json')),
            'build/index.js',
          ),
          'migrate',
          'resolve',
          '--applied',
          migration,
          '--config',
          config,
        ],
        { cwd: root, env, signal: abort.signal },
      );
    }
    await client.query(`
      INSERT INTO users(id,normalized_email,display_name,password_hash)
        VALUES('11111111-1111-4111-8111-111111111111','template-upgrade@example.test','Synthetic Upgrade','SYNTHETIC_HASH');
      INSERT INTO organizations(id,name) VALUES('22222222-2222-4222-8222-222222222222','Synthetic Upgrade');
      INSERT INTO clients(id,organization_id,business_name,archived_at)
        VALUES('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222','Synthetic Client',now());
      INSERT INTO memberships(organization_id,user_id,client_id,role,status)
        VALUES('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','CLIENT','REVOKED');
      INSERT INTO sessions(user_id,token_hash,expires_at)
        VALUES('11111111-1111-4111-8111-111111111111',repeat('a',64),now()+interval '1 day');
      INSERT INTO audit_events(organization_id,actor_type,actor_id,action,entity_type,entity_id)
        VALUES('22222222-2222-4222-8222-222222222222','USER','11111111-1111-4111-8111-111111111111','client.archived','client','33333333-3333-4333-8333-333333333333');
      INSERT INTO invitations(id,organization_id,normalized_email,role,token_hash,expires_at)
        VALUES('44444444-4444-4444-8444-444444444444','22222222-2222-4222-8222-222222222222','invite@example.test','STAFF',repeat('b',64),now()+interval '1 day');
      INSERT INTO password_reset_tokens(id,user_id,token_hash,expires_at)
        VALUES('55555555-5555-4555-8555-555555555555','11111111-1111-4111-8111-111111111111',repeat('c',64),now()+interval '1 day');
      INSERT INTO notification_jobs(organization_id,source_id,invitation_id,event_type,logical_event_key,expires_at,content_hash,payload)
        VALUES('22222222-2222-4222-8222-222222222222','44444444-4444-4444-8444-444444444444','44444444-4444-4444-8444-444444444444','INVITATION','template-upgrade-invite',now()+interval '1 day',repeat('d',64),'SYNTHETIC_ENVELOPE');
      INSERT INTO account_notification_jobs(user_id,reset_token_id,event_type,logical_event_key,expires_at,content_hash,payload)
        VALUES('11111111-1111-4111-8111-111111111111','55555555-5555-4555-8555-555555555555','PASSWORD_RESET','template-upgrade-reset',now()+interval '1 day',repeat('e',64),'SYNTHETIC_ENVELOPE');
    `);
    const m2SnapshotSql = [
      'users',
      'organizations',
      'clients',
      'memberships',
      'sessions',
      'audit_events',
      'invitations',
      'password_reset_tokens',
      'notification_jobs',
      'account_notification_jobs',
    ]
      .map(
        (table) =>
          `SELECT '${table}' AS name, jsonb_agg(${table === 'notification_jobs' ? "to_jsonb(t) - 'request_id' - 'recipient_membership_id'" : 'to_jsonb(t)'} ORDER BY id) AS rows FROM ${table} t`,
      )
      .join(' UNION ALL ');
    const beforeTemplates = JSON.stringify(
      (await client.query(m2SnapshotSql)).rows,
    );
    // Stop at the pre-#54 schema so the next upgrade can preserve real M3 rows.
    for (const migration of [
      '202612280001_templates',
      '202612280002_request_snapshots',
    ]) {
      await client.query(
        readFileSync(
          join(root, 'apps/api/prisma/migrations', migration, 'migration.sql'),
          'utf8',
        ),
      );
      await runProcess(
        process.execPath,
        [
          join(
            dirname(require.resolve('prisma/package.json')),
            'build/index.js',
          ),
          'migrate',
          'resolve',
          '--applied',
          migration,
          '--config',
          config,
        ],
        { cwd: root, env, signal: abort.signal },
      );
    }
    if (
      beforeTemplates !==
      JSON.stringify((await client.query(m2SnapshotSql)).rows)
    )
      throw new ToolingError(
        'Template/request migrations changed existing M2 data.',
      );
    const templateCounts = await client.query(
      'SELECT (SELECT count(*) FROM templates) + (SELECT count(*) FROM template_items) + (SELECT count(*) FROM requests) + (SELECT count(*) FROM request_items) + (SELECT count(*) FROM idempotency_records) AS count',
    );
    if (templateCounts.rows[0].count !== '0')
      throw new ToolingError(
        'Template/request migrations unexpectedly backfilled data.',
      );
    console.info(
      'Populated M2 template/request upgrade passed without changing identities, clients or delivery jobs.',
    );

    await client.query(`
      INSERT INTO templates(id,organization_id,name,revision)
        VALUES('66666666-6666-4666-8666-666666666666','22222222-2222-4222-8222-222222222222','Synthetic Edited Template',2);
      INSERT INTO template_items(organization_id,template_id,label,"order")
        VALUES('22222222-2222-4222-8222-222222222222','66666666-6666-4666-8666-666666666666','Synthetic New Label',0);
      INSERT INTO requests(id,organization_id,client_id,template_id,title,period_label,due_at,due_date_timezone,instructions,revision)
        VALUES('77777777-7777-4777-8777-777777777777','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333','66666666-6666-4666-8666-666666666666','Synthetic Existing Request','December 2026','2027-01-15T18:29:59.999Z','Asia/Kolkata','Synthetic Existing Instructions',3);
      INSERT INTO request_items(organization_id,request_id,label,instructions,"order",status,revision)
        VALUES('22222222-2222-4222-8222-222222222222','77777777-7777-4777-8777-777777777777','Synthetic Snapshot Label','Synthetic Snapshot Instructions',0,'REJECTED',2),
              ('22222222-2222-4222-8222-222222222222','77777777-7777-4777-8777-777777777777','Synthetic Second Snapshot',NULL,1,'MISSING',1),
              ('22222222-2222-4222-8222-222222222222','77777777-7777-4777-8777-777777777777','Synthetic Approval Fixture',NULL,2,'APPROVED',2);
      INSERT INTO idempotency_records(organization_id,operation,key,fingerprint,result_request_id,expires_at)
        VALUES('22222222-2222-4222-8222-222222222222','request.create','synthetic-upgrade-receipt',repeat('f',64),'77777777-7777-4777-8777-777777777777',now()+interval '1 day');
    `);
    const pre54SnapshotSql =
      m2SnapshotSql +
      ' UNION ALL ' +
      [
        'templates',
        'template_items',
        'requests',
        'request_items',
        'idempotency_records',
      ]
        .map(
          (table) =>
            `SELECT '${table}' AS name, jsonb_agg(${table === 'idempotency_records' ? "to_jsonb(t) - 'notification_status'" : table === 'request_items' ? "to_jsonb(t) - 'current_submission_id'" : 'to_jsonb(t)'} ORDER BY id) AS rows FROM ${table} t`,
        )
        .join(' UNION ALL ');
    const beforeNotifications = JSON.stringify(
      (await client.query(pre54SnapshotSql)).rows,
    );
    await runProcess(
      process.execPath,
      [
        join(dirname(require.resolve('prisma/package.json')), 'build/index.js'),
        'migrate',
        'deploy',
        '--config',
        config,
      ],
      { cwd: root, env, signal: abort.signal },
    );
    if (
      beforeNotifications !==
      JSON.stringify((await client.query(pre54SnapshotSql)).rows)
    )
      throw new ToolingError(
        'New-request migration changed existing requests, snapshots, receipts or M2 data.',
      );
    const fileBackfill = await client.query(
      'SELECT (SELECT count(*) FROM submissions) + (SELECT count(*) FROM upload_intents) + (SELECT count(*) FROM request_items WHERE current_submission_id IS NOT NULL) AS count',
    );
    if (Number(fileBackfill.rows[0].count) !== 0)
      throw new ToolingError('Submission migration fabricated file history.');
    const historicalReceipt = await client.query(
      "SELECT notification_status FROM idempotency_records WHERE key='synthetic-upgrade-receipt'",
    );
    if (
      historicalReceipt.rows.length !== 1 ||
      historicalReceipt.rows[0].notification_status !== 'EMAIL_UNAVAILABLE'
    )
      throw new ToolingError(
        'New-request migration did not preserve historical no-email receipt status.',
      );
    const legacyRequestRefs = await client.query(
      'SELECT count(*)::int AS count FROM notification_jobs WHERE request_id IS NOT NULL OR recipient_membership_id IS NOT NULL',
    );
    if (legacyRequestRefs.rows[0].count !== 0)
      throw new ToolingError(
        'New-request migration changed legacy job references.',
      );
    await client.query(
      'TRUNCATE TABLE submissions, upload_intents, idempotency_records, request_items, requests, template_items, templates, notification_jobs, account_notification_jobs, password_reset_tokens, invitations, audit_events, sessions, memberships, clients, organizations, users',
    );
    console.info(
      'Populated pre-#54 request/snapshot/receipt upgrade passed; historical notification status is EMAIL_UNAVAILABLE.',
    );

    if (abort.signal.aborted) throw new ToolingError('Test run interrupted.');
    migrated = true;
    await action(
      cleanEnvironment({ ...env, DCS_TEST_RUNNER: '1' }),
      abort.signal,
    );
    if (abort.signal.aborted) throw new ToolingError('Test run interrupted.');
  } finally {
    try {
      if (client) {
        if (locked) {
          try {
            // Cleanup is confined to the same identity-verified, exclusively locked test DB.
            if (migrated)
              await client.query(
                'TRUNCATE TABLE submissions, upload_intents, idempotency_records, request_items, requests, template_items, templates, notification_jobs, account_notification_jobs, password_reset_tokens, invitations, audit_events, sessions, memberships, clients, organizations, users',
              );
          } finally {
            await client.query('SELECT pg_advisory_unlock(687450005)');
          }
        }
      }
    } finally {
      signal?.removeEventListener('abort', interrupted);
      client?.removeListener('error', interrupted);
      client?.release();
      await pool.end();
    }
  }
}

async function integration() {
  const abort = new AbortController();
  const interrupted = () => abort.abort();
  process.once('SIGINT', interrupted);
  process.once('SIGTERM', interrupted);
  try {
    await withTestDatabase(async (env, runSignal) => {
      const cli = join(
        dirname(require.resolve('vitest/package.json')),
        'vitest.mjs',
      );
      await runProcess(
        process.execPath,
        [cli, 'run', '--config', 'vitest.integration.config.ts'],
        {
          cwd: join(root, 'apps/api'),
          env,
          signal: runSignal,
        },
      );
    }, abort.signal);
    if (abort.signal.aborted) throw new ToolingError('Test run interrupted.');
  } finally {
    process.removeListener('SIGINT', interrupted);
    process.removeListener('SIGTERM', interrupted);
  }
}

export async function main(args) {
  const [command, ...rest] = args;
  if (command === 'integration') {
    if (rest.length)
      throw new ToolingError(
        'Integration targets cannot be overridden by arguments.',
      );
    return integration();
  }
  if (command === 'prepare') {
    if (rest.length) throw new ToolingError('Unexpected arguments.');
    return prepare();
  }
  if (['generate', 'validate', 'format', 'diff-initial'].includes(command)) {
    if (rest.length) throw new ToolingError('Unexpected arguments.');
    const cliArgs =
      command === 'diff-initial'
        ? [
            'migrate',
            'diff',
            '--from-empty',
            '--to-schema',
            join(root, 'apps/api/prisma/schema.prisma'),
            '--script',
          ]
        : [command];
    console.info(runCli(cliArgs));
    return;
  }
  const { settings, secrets } = localSettings();
  if (command === 'deploy' || command === 'status') {
    if (rest.length) throw new ToolingError('Unexpected arguments.');
    console.info(
      runCli(
        ['migrate', command],
        {
          DATABASE_URL: settings.developmentUrl,
          SHADOW_DATABASE_URL: settings.shadowUrl,
        },
        secrets,
      ),
    );
    return;
  }
  if (
    command === 'new' &&
    rest.length === 1 &&
    /^[a-z][a-z0-9_]{0,63}$/.test(rest[0])
  ) {
    console.info(
      runCli(
        ['migrate', 'dev', '--create-only', '--name', rest[0]],
        {
          DATABASE_URL: settings.developmentUrl,
          SHADOW_DATABASE_URL: settings.shadowUrl,
        },
        secrets,
      ),
    );
    return;
  }
  throw new ToolingError(
    'Use prepare, generate, validate, format, deploy, status, new <name>, diff-initial, or integration.',
  );
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(
      error instanceof ToolingError
        ? error.message
        : 'Local Prisma operation failed; verify the managed cluster and prerequisites.',
    );
    process.exitCode = 1;
  });
}
