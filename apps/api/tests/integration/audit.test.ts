import { createClientService } from '../../src/modules/clients/client-service.js';
import { createOrganizationService } from '../../src/modules/orgs/org-service.js';
import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import {
  openTestPersistence,
  clearTestData,
  ownerFixture,
} from '../support/postgres.js';
import { csrfPost } from '../support/http.js';
import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/runtime/logger.js';
import { createRegistrationStore } from '../../src/modules/auth/registration-store.js';
import { createRegistrationService } from '../../src/modules/auth/registration-service.js';
import { createSessionService } from '../../src/modules/auth/session-service.js';
import { createPasswordWork } from '../../src/modules/auth/password-work.js';
import {
  recordAccountEvent,
  writeAuditEvents,
} from '../../src/modules/audit/audit-writer.js';
import type { AuditEventInput } from '../../src/modules/audit/audit-events.js';

let opened: Awaited<ReturnType<typeof openTestPersistence>>;
let pool: pg.Pool;
const lines: string[] = [];
beforeAll(async () => {
  opened = await openTestPersistence();
  pool = new pg.Pool({
    connectionString: opened.config.databaseUrl,
    max: 2,
    connectionTimeoutMillis: 1000,
    query_timeout: 4000,
    statement_timeout: 3000,
    options: '',
  });
});
afterEach(async () => {
  await clearTestData(opened.persistence);
  lines.length = 0;
});
afterAll(async () => {
  await pool?.end();
  await opened?.persistence.close();
});
function services() {
  return {
    registerOwner: createRegistrationService(
      createRegistrationStore(opened.persistence.client),
    ),
    sessions: createSessionService(opened.persistence.client),
  };
}
function app() {
  return createApp({
    clients: createClientService(opened.persistence.client),
    ...services(),
    config: opened.config,
    organizations: createOrganizationService(opened.persistence.client),
    database: opened.persistence,
    logger: createLogger('api', (line) => lines.push(line)),
  });
}
async function owner() {
  const fixture = ownerFixture('audits');
  return { fixture, ...(await services().registerOwner(fixture)) };
}
async function events() {
  return opened.persistence.client.auditEvent.findMany({
    orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
  });
}
async function mutation(path: string, body: object, token: string) {
  const agent = request.agent(app());
  const boot = await agent
    .get('/api/v1/auth/csrf')
    .set('Cookie', `dcs_session=${token}`);
  return agent
    .post(`/api/v1/auth/${path}`)
    .set('Cookie', `dcs_session=${token}`)
    .set('Origin', 'http://127.0.0.1:5173')
    .set('X-CSRF-Token', (boot.body as { csrfToken: string }).csrfToken)
    .send(body);
}
async function rejectingAudits(action: string, work: () => Promise<void>) {
  // Fixed test-only actions, never request input. Trigger is removed even after assertions fail.
  const allowed = [
    'auth.owner_registered',
    'auth.login_succeeded',
    'auth.logout_succeeded',
    'auth.session_replaced',
  ];
  if (!allowed.includes(action))
    throw new Error('Invalid synthetic trigger action');
  await pool.query(
    `CREATE FUNCTION issue30_reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action = '${action}' THEN RAISE EXCEPTION 'SYNTHETIC_AUDIT_PRIVATE_FAILURE'; END IF; RETURN NEW; END $$`,
  );
  try {
    await pool.query(
      'CREATE TRIGGER issue30_failure BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION issue30_reject_audit()',
    );
    await work();
  } finally {
    await pool.query('DROP TRIGGER IF EXISTS issue30_failure ON audit_events');
    await pool.query('DROP FUNCTION issue30_reject_audit()');
  }
}

it('persists an exact safe registration event with DB identity/timestamp and restrictive references', async () => {
  const saved = await owner();
  const rows = await events();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toEqual({
    id: rows[0]!.id,
    organizationId: saved.organization.id,
    actorType: 'USER',
    actorId: saved.user.id,
    action: 'auth.owner_registered',
    entityType: 'ORGANIZATION',
    entityId: saved.organization.id,
    metadata: {},
    occurredAt: rows[0]!.occurredAt,
  });
  expect(rows[0]!.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(rows[0]!.occurredAt).toBeInstanceOf(Date);
  await expect(
    pool.query('DELETE FROM users WHERE id=$1', [saved.user.id]),
  ).rejects.toMatchObject({ code: '23001' });
  const indexes = await pool.query<{ indexname: string }>(
    "SELECT indexname FROM pg_indexes WHERE tablename='audit_events'",
  );
  expect(indexes.rows.map((row) => row.indexname)).toEqual(
    expect.arrayContaining([
      'audit_events_organization_time_id_idx',
      'audit_events_actor_idx',
    ]),
  );
  expect(JSON.stringify(rows)).not.toMatch(
    /password|token|email|displayName|Synthetic/,
  );
});
it('restricts audit references independently of membership/session foreign keys', async () => {
  const db = opened.persistence.client;
  const user = await db.user.create({
    data: {
      email: 'audit-only@example.test',
      displayName: 'Synthetic Actor',
      passwordHash: 'SYNTHETIC_HASH_ONLY',
    },
  });
  const org = await db.organization.create({
    data: { name: 'Synthetic Audit-only Firm' },
  });
  await db.$transaction((tx) =>
    writeAuditEvents(tx, [
      {
        organizationId: org.id,
        actorType: 'USER',
        actorId: user.id,
        action: 'auth.login_succeeded',
        entityType: 'USER',
        entityId: user.id,
        metadata: {},
      },
    ]),
  );
  await expect(
    pool.query('DELETE FROM users WHERE id=$1', [user.id]),
  ).rejects.toMatchObject({
    code: '23001',
    constraint: 'audit_events_actor_id_fkey',
  });
  await expect(
    pool.query('DELETE FROM organizations WHERE id=$1', [org.id]),
  ).rejects.toMatchObject({
    code: '23001',
    constraint: 'audit_events_organization_id_fkey',
  });
});
it('writes SYSTEM actors and rolls successful audit insertion back with its transaction', async () => {
  const saved = await owner();
  const event: AuditEventInput = {
    organizationId: saved.organization.id,
    actorType: 'SYSTEM',
    actorId: null,
    action: 'auth.logout_succeeded',
    entityType: 'USER',
    entityId: saved.user.id,
    metadata: {},
  };
  await opened.persistence.client.$transaction((tx) =>
    writeAuditEvents(tx, [event]),
  );
  expect((await events()).filter((e) => e.actorType === 'SYSTEM')).toHaveLength(
    1,
  );
  class RollbackProbe extends Error {}
  await expect(
    opened.persistence.client.$transaction(async (tx) => {
      await writeAuditEvents(tx, [event]);
      throw new RollbackProbe();
    }),
  ).rejects.toBeInstanceOf(RollbackProbe);
  expect(await opened.persistence.client.auditEvent.count()).toBe(2);
});
it('enforces actor pairing, required tenant/actor references and metadata SQL boundaries', async () => {
  const saved = await owner();
  const insert =
    'INSERT INTO audit_events(organization_id,actor_type,actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)';
  const args: unknown[] = [
    saved.organization.id,
    'USER',
    saved.user.id,
    'auth.login_succeeded',
    'USER',
    saved.user.id,
    '{}',
  ];
  const invalid: {
    index: number;
    value: unknown;
    code: string;
    constraint?: string;
  }[] = [
    {
      index: 0,
      value: randomUUID(),
      code: '23503',
      constraint: 'audit_events_organization_id_fkey',
    },
    { index: 0, value: null, code: '23502' },
    {
      index: 2,
      value: randomUUID(),
      code: '23503',
      constraint: 'audit_events_actor_id_fkey',
    },
    {
      index: 2,
      value: null,
      code: '23514',
      constraint: 'audit_events_actor_check',
    },
    {
      index: 1,
      value: 'SYSTEM',
      code: '23514',
      constraint: 'audit_events_actor_check',
    },
    {
      index: 3,
      value: ' \t\n',
      code: '23514',
      constraint: 'audit_events_action_check',
    },
    {
      index: 4,
      value: '',
      code: '23514',
      constraint: 'audit_events_entity_type_check',
    },
    {
      index: 6,
      value: '[]',
      code: '23514',
      constraint: 'audit_events_metadata_object_check',
    },
    {
      index: 6,
      value: 'null',
      code: '23514',
      constraint: 'audit_events_metadata_object_check',
    },
    {
      index: 6,
      value: JSON.stringify({ text: '界'.repeat(800) }),
      code: '23514',
      constraint: 'audit_events_metadata_size_check',
    },
  ];
  for (const bad of invalid) {
    const values = [...args];
    values[bad.index] = bad.value;
    await expect(pool.query(insert, values)).rejects.toMatchObject({
      code: bad.code,
      ...(bad.constraint ? { constraint: bad.constraint } : {}),
    });
  }
});
it('uses current active memberships and unarchived clients, excluding unrelated tenants', async () => {
  const saved = await owner(),
    other = await owner();
  const db = opened.persistence.client;
  const orgs = await Promise.all(
    ['staff', 'revoked', 'client', 'archived'].map((name) =>
      db.organization.create({ data: { name: `Synthetic ${name}` } }),
    ),
  );
  const active = await db.client.create({
    data: { organizationId: orgs[2]!.id, businessName: 'Synthetic Active' },
  });
  const archived = await db.client.create({
    data: {
      organizationId: orgs[3]!.id,
      businessName: 'Synthetic Archived',
      archivedAt: new Date(),
    },
  });
  await db.membership.createMany({
    data: [
      { userId: saved.user.id, organizationId: orgs[0]!.id, role: 'STAFF' },
      {
        userId: saved.user.id,
        organizationId: orgs[1]!.id,
        role: 'STAFF',
        status: 'REVOKED',
      },
      {
        userId: saved.user.id,
        organizationId: orgs[2]!.id,
        role: 'CLIENT',
        clientId: active.id,
      },
      {
        userId: saved.user.id,
        organizationId: orgs[3]!.id,
        role: 'CLIENT',
        clientId: archived.id,
      },
    ],
  });
  await services().sessions.login(saved.fixture);
  const logged = (await events()).filter(
    (e) => e.action === 'auth.login_succeeded',
  );
  expect(logged.map((e) => e.organizationId).sort()).toEqual(
    [saved.organization.id, orgs[0]!.id, orgs[2]!.id].sort(),
  );
  expect(
    logged.every(
      (e) =>
        e.actorId === saved.user.id &&
        e.entityId === saved.user.id &&
        e.entityType === 'USER',
    ),
  ).toBe(true);
  expect(JSON.stringify(logged)).not.toContain(other.user.id);
  // Same helper is the documented reset-producer association contract.
  await db.$transaction((tx) =>
    recordAccountEvent(tx, saved.user.id, {
      action: 'auth.logout_succeeded',
      metadata: {},
    }),
  );
  expect(
    (await events())
      .filter((e) => e.action === 'auth.logout_succeeded')
      .map((e) => e.organizationId)
      .sort(),
  ).toEqual(logged.map((e) => e.organizationId).sort());
});
it('allows zero-eligible-organization login/logout without invented audit destinations', async () => {
  const saved = await owner();
  const db = opened.persistence.client;
  await db.membership.updateMany({
    where: { userId: saved.user.id },
    data: { status: 'REVOKED' },
  });
  const logged = await services().sessions.login(saved.fixture);
  const previous = await services().sessions.findSession(logged.token);
  await services().sessions.logout(previous!);
  expect(await db.auditEvent.count()).toBe(1);
  expect(await services().sessions.findSession(logged.token)).toBeNull();
});
it('attributes cross-account login and registration replacement only to each original account', async () => {
  const first = await owner(),
    second = await owner();
  const sessions = services().sessions;
  const previous = await sessions.findSession(first.grant.token);
  await sessions.login(second.fixture, previous!);
  const changed = (await events()).filter(
    (e) => e.action !== 'auth.owner_registered',
  );
  expect(changed).toHaveLength(2);
  expect(
    changed.find((e) => e.action === 'auth.login_succeeded'),
  ).toMatchObject({
    organizationId: second.organization.id,
    actorId: second.user.id,
    entityId: second.user.id,
    metadata: {},
  });
  expect(
    changed.find((e) => e.action === 'auth.session_replaced'),
  ).toMatchObject({
    organizationId: first.organization.id,
    actorId: first.user.id,
    entityId: first.user.id,
    metadata: { reason: 'LOGIN' },
  });
  const oldSecond = await sessions.findSession(second.grant.token);
  const third = await services().registerOwner(
    ownerFixture('replaced'),
    oldSecond!,
  );
  const replacement = (await events()).find(
    (e) =>
      e.action === 'auth.session_replaced' &&
      (e.metadata as { reason?: string }).reason === 'REGISTRATION',
  );
  expect(replacement).toMatchObject({
    organizationId: second.organization.id,
    actorId: second.user.id,
    entityId: second.user.id,
  });
  expect(JSON.stringify(replacement)).not.toContain(third.user.id);
});
it('keeps unknown, wrong and disabled-login failures uniform, operational and non-identifying', async () => {
  const saved = await owner(),
    server = app();
  const inputs = [
    { email: 'unknown@example.test', password: 'wrong synthetic password' },
    { email: saved.fixture.email, password: 'wrong synthetic password' },
    { email: saved.fixture.email, password: saved.fixture.password },
  ];
  for (const [index, input] of inputs.entries()) {
    if (index === 2)
      await opened.persistence.client.user.update({
        where: { id: saved.user.id },
        data: { status: 'DISABLED' },
      });
    const result = await csrfPost(server, '/api/v1/auth/login', input);
    expect(result.status).toBe(401);
    expect(result.body).toMatchObject({
      error: {
        code: 'INVALID_CREDENTIALS',
        message: 'Email or password is incorrect.',
      },
    });
  }
  expect(lines.join('')).not.toContain(saved.fixture.password);
  const failures = lines
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((line) => line.event === 'security.login_failed');
  expect(failures).toHaveLength(3);
  for (const failure of failures) {
    expect(failure.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(typeof failure.timestamp).toBe('string');
    expect(failure).toEqual({
      timestamp: failure.timestamp,
      level: 'info',
      component: 'api',
      event: 'security.login_failed',
      code: 'INVALID_CREDENTIALS',
      status: 401,
      requestId: failure.requestId,
    });
  }
  expect(lines.join('')).not.toMatch(
    new RegExp(
      `${saved.user.id}|${saved.organization.id}|${saved.fixture.email}|unknown@example.test|wrong synthetic password`,
    ),
  );
  expect(await opened.persistence.client.auditEvent.count()).toBe(1);
});
it.each(['register', 'login', 'logout'])(
  'rolls %s back when its final audit write fails and preserves the previous session cookie',
  async (path) => {
    const saved = await owner();
    const action =
      path === 'register'
        ? 'auth.owner_registered'
        : path === 'login'
          ? 'auth.login_succeeded'
          : 'auth.logout_succeeded';
    const before = await events();
    const body =
      path === 'register'
        ? ownerFixture('rollback')
        : path === 'login'
          ? { email: saved.fixture.email, password: saved.fixture.password }
          : {};
    await rejectingAudits(action, async () => {
      const response = await mutation(path, body, saved.grant.token);
      expect(response.status).toBe(500);
      expect(response.body).toMatchObject({
        error: { code: 'INTERNAL_ERROR' },
      });
      expect(response.headers['set-cookie'] ?? []).not.toEqual(
        expect.arrayContaining([expect.stringMatching(/^dcs_session=/)]),
      );
      expect(JSON.stringify(response.body) + lines.join('')).not.toMatch(
        /SYNTHETIC_AUDIT_PRIVATE_FAILURE|SYNTHETIC_HASH|passwordHash|tokenHash/,
      );
      expect(await events()).toEqual(before);
      expect(await opened.persistence.client.user.count()).toBe(1);
      expect(await opened.persistence.client.organization.count()).toBe(1);
      expect(await opened.persistence.client.session.count()).toBe(1);
      expect(
        await services().sessions.findSession(saved.grant.token),
      ).not.toBeNull();
      expect(lines.some((line) => line.includes('security.login_failed'))).toBe(
        false,
      );
    });
  },
);
it('rolls both target login and prior-account events back if replacement audit fails', async () => {
  const first = await owner(),
    second = await owner();
  const sessions = services().sessions;
  const old = await sessions.findSession(first.grant.token);
  await rejectingAudits('auth.session_replaced', async () => {
    await expect(sessions.login(second.fixture, old!)).rejects.toThrow(
      'SYNTHETIC_AUDIT_PRIVATE_FAILURE',
    );
    expect(await sessions.findSession(first.grant.token)).not.toBeNull();
    expect(await opened.persistence.client.session.count()).toBe(2);
    expect((await events()).map((e) => e.action)).toEqual([
      'auth.owner_registered',
      'auth.owner_registered',
    ]);
  });
});
it('audits only one real logout under observed concurrent contention and none for repeats', async () => {
  const saved = await owner(),
    sessions = services().sessions;
  const previous = await sessions.findSession(saved.grant.token);
  const blocker = await pool.connect();
  let outcomes: Promise<PromiseSettledResult<void>[]> | undefined;
  try {
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [
      saved.user.id,
    ]);
    const pid = (
      await blocker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
    ).rows[0]!.pid;
    outcomes = Promise.allSettled([
      sessions.logout(previous!),
      sessions.logout(previous!),
    ]);
    const deadline = Date.now() + 2000;
    let waiting = 0;
    while (waiting < 2 && Date.now() < deadline)
      waiting = (
        await pool.query<{ count: number }>(
          `WITH RECURSIVE waiting(pid) AS (
             SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))
             UNION
             SELECT a.pid FROM pg_stat_activity a JOIN waiting w ON w.pid = ANY(pg_blocking_pids(a.pid))
           ) SELECT count(*)::int AS count FROM waiting`,
          [pid],
        )
      ).rows[0]!.count;
    expect(waiting).toBe(2);
    await blocker.query('COMMIT');
    expect((await outcomes).every((o) => o.status === 'fulfilled')).toBe(true);
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
    if (outcomes) await outcomes;
  }
  await sessions.logout(previous!);
  await sessions.logout();
  expect(
    (await events()).filter((e) => e.action === 'auth.logout_succeeded'),
  ).toHaveLength(1);
});
it('crossed account rotations use a consistent lock order and each committed outcome is audited once', async () => {
  const first = await owner(),
    second = await owner();
  const sessions = services().sessions;
  const a = await sessions.findSession(first.grant.token),
    b = await sessions.findSession(second.grant.token);
  let arrivals = 0,
    release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const concurrent = createSessionService(
    opened.persistence.client,
    604800,
    createPasswordWork(),
    async (hash, password) => {
      const valid = await argon2.verify(hash, password);
      if (++arrivals === 2) release();
      await gate;
      return valid;
    },
  );
  const results = await Promise.allSettled([
    concurrent.login(first.fixture, b!),
    concurrent.login(second.fixture, a!),
  ]);
  expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
  const rows = await events();
  expect(rows.filter((e) => e.action === 'auth.login_succeeded')).toHaveLength(
    2,
  );
  expect(rows.filter((e) => e.action === 'auth.session_replaced')).toHaveLength(
    2,
  );
  expect(await sessions.findSession(first.grant.token)).toBeNull();
  expect(await sessions.findSession(second.grant.token)).toBeNull();
});
it('adds no audit events for validation/duplicate failures or read-only and absent-session requests', async () => {
  const saved = await owner(),
    server = app();
  expect(
    (await csrfPost(server, '/api/v1/auth/register', saved.fixture)).status,
  ).toBe(409);
  expect(
    (await csrfPost(server, '/api/v1/auth/register', { password: 'short' }))
      .status,
  ).toBe(422);
  await request(server)
    .get('/api/v1/auth/me')
    .set('Cookie', `dcs_session=${saved.grant.token}`);
  await csrfPost(server, '/api/v1/auth/logout', {});
  for (const method of ['get', 'post', 'patch', 'delete'] as const)
    expect(
      (
        await request(server)[method](
          `/api/v1/organizations/${saved.organization.id}/audit-events`,
        )
      ).status,
    ).toBe(method === 'get' ? 401 : 404);
  expect(
    (
      await request(server)
        .get(`/api/v1/organizations/${saved.organization.id}/audit-events`)
        .set('Cookie', `dcs_session=${saved.grant.token}`)
    ).status,
  ).toBe(200);
  expect(await opened.persistence.client.auditEvent.count()).toBe(1);
});
