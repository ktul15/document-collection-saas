import { createTemplateService } from '../../src/modules/templates/template-service.js';
import { createRequestService } from '../../src/modules/requests/request-service.js';
import { createRequestSchema } from '../../src/modules/requests/request-schema.js';
import { cleanupIdempotency } from '../../src/modules/requests/idempotency-cleanup.js';
import { createClientService } from '../../src/modules/clients/client-service.js';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { openTestPersistence, clearTestData } from '../support/postgres.js';
import { createApp } from '../../src/app.js';
import { createOrganizationService } from '../../src/modules/orgs/org-service.js';
import { createSessionService } from '../../src/modules/auth/session-service.js';
import { createRegistrationService } from '../../src/modules/auth/registration-service.js';
import { createRegistrationStore } from '../../src/modules/auth/registration-store.js';
import { createSessionGrant } from '../../src/modules/auth/session-token.js';
import type { MembershipRole } from '../../src/generated/prisma/client.js';

let opened: Awaited<ReturnType<typeof openTestPersistence>>;
let pool: pg.Pool;
beforeAll(async () => {
  opened = await openTestPersistence();
  pool = new pg.Pool({
    connectionString: opened.config.databaseUrl,
    max: 3,
    connectionTimeoutMillis: 1000,
    query_timeout: 4000,
    statement_timeout: 3000,
    options: '',
  });
});
afterEach(async () => {
  await clearTestData(opened.persistence);
});
afterAll(async () => {
  await pool?.end();
  await opened?.persistence.close();
});
function service() {
  return createTemplateService(opened.persistence.client);
}
function app() {
  return createApp({
    clients: createClientService(opened.persistence.client),
    templates: service(),
    requests: requests(),
    config: opened.config,
    database: opened.persistence,
    logger: () => {},
    organizations: createOrganizationService(opened.persistence.client),
    sessions: createSessionService(opened.persistence.client),
    registerOwner: createRegistrationService(
      createRegistrationStore(opened.persistence.client),
    ),
  });
}
async function fixture() {
  const db = opened.persistence.client;
  const org = await db.organization.create({
    data: { name: 'Synthetic Firm' },
  });
  const foreign = await db.organization.create({
    data: { name: 'Synthetic Firm' },
  });
  const client = await db.client.create({
    data: {
      organizationId: org.id,
      businessName: 'Synthetic Client',
      internalNotes: 'PRIVATE_NOTES',
      contactEmail: 'private@example.test',
    },
  });
  const secondClient = await db.client.create({
    data: { organizationId: org.id, businessName: 'Synthetic Client' },
  });
  async function actor(
    role: MembershipRole,
    organizationId = org.id,
    clientId: string | null = null,
  ) {
    const user = await db.user.create({
      data: {
        email: `${randomUUID()}@example.test`,
        displayName: 'Synthetic Member',
        passwordHash: 'SYNTHETIC_NOT_A_PASSWORD',
      },
    });
    const member = await db.membership.create({
      data: { userId: user.id, organizationId, role, clientId },
    });
    const grant = createSessionGrant(600);
    const session = await db.session.create({
      data: {
        userId: user.id,
        tokenHash: grant.tokenHash,
        expiresAt: grant.expiresAt,
      },
    });
    return { user, member, grant, auth: { id: session.id, userId: user.id } };
  }
  const owner = await actor('OWNER');
  const staff = await actor('STAFF');
  const contact = await actor('CLIENT', org.id, client.id);
  const another = await actor('CLIENT', org.id, secondClient.id);
  const outsider = await actor('OWNER', foreign.id);
  const extra = await db.membership.create({
    data: { userId: staff.user.id, organizationId: foreign.id, role: 'STAFF' },
  });
  return {
    db,
    org,
    foreign,
    client,
    secondClient,
    owner,
    staff,
    contact,
    another,
    outsider,
    extra,
    actor,
  };
}
async function http(token: string) {
  const agent = request.agent(app());
  const cookie = `dcs_session=${token}`;
  const boot = await agent.get('/api/v1/auth/csrf').set('Cookie', cookie);
  const csrf = (boot.body as { csrfToken: string }).csrfToken;
  return {
    get: (path: string) => agent.get(path).set('Cookie', cookie),
    post: (path: string, body: object = {}, key = 'synthetic-key') =>
      agent
        .post(path)
        .set('Idempotency-Key', key)
        .set('Cookie', cookie)
        .set('Origin', opened.config.appOrigin)
        .set('X-CSRF-Token', csrf)
        .send(body),
    patch: (path: string, body: object) =>
      agent
        .patch(path)
        .set('Cookie', cookie)
        .set('Origin', opened.config.appOrigin)
        .set('X-CSRF-Token', csrf)
        .send(body),
    revoke: (path: string) =>
      agent
        .delete(path)
        .set('Cookie', cookie)
        .set('Origin', opened.config.appOrigin)
        .set('X-CSRF-Token', csrf),
  };
}
const path = (org: string) => `/api/v1/organizations/${org}/requests`;

async function waitForBlocked(pid: number, count = 1) {
  const deadline = Date.now() + 1800;
  let blocked = 0;
  while (Date.now() < deadline) {
    const result = await pool.query<{ count: number }>(
      `WITH RECURSIVE waiting(pid) AS (
      SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))
      UNION SELECT a.pid FROM pg_stat_activity a JOIN waiting w ON w.pid = ANY(pg_blocking_pids(a.pid))
    ) SELECT count(*)::int AS count FROM waiting`,
      [pid],
    );
    blocked = result.rows[0]!.count;
    if (blocked >= count) return;
  }
  throw new Error(`Expected ${count} blocked transactions; saw ${blocked}`);
}
async function blocker() {
  const connection = await pool.connect();
  await connection.query('BEGIN');
  const result = await connection.query<{ pid: number }>(
    'SELECT pg_backend_pid() AS pid',
  );
  return { connection, pid: result.rows[0]!.pid };
}
function requests() {
  return createRequestService(opened.persistence.client);
}
async function setup() {
  const f = await fixture();
  const template = (
    await service().create(f.owner.auth, f.org.id, {
      name: 'Synthetic template',
      items: [
        { label: 'Bank', instructions: 'Synthetic first' },
        { label: 'Receipts' },
      ],
    })
  ).template;
  const input = createRequestSchema.parse({
    clientId: f.client.id,
    templateId: template.id,
    expectedTemplateRevision: template.revision,
    title: 'Synthetic request',
    periodLabel: 'December 2026',
    dueDate: '2026-12-31',
  });
  const create = (key = 'synthetic-key', changes: object = {}) =>
    requests().create(f.staff.auth, f.org.id, key, { ...input, ...changes });
  return { ...f, template, input, create };
}
it('creates a stable safe receipt, snapshots all ordered definitions and replays after later edits/archive', async () => {
  const f = await setup();
  const api = await http(f.owner.grant.token);
  const beforePost = Date.now();
  const first = await api.post(path(f.org.id), {
    ...f.input,
    title: '  Synthetic request  ',
    instructions: ' ',
  });
  const afterPost = Date.now();
  expect(first.status).toBe(201);
  expect(first.headers['cache-control']).toBe('no-store');
  const result = first.body as { request: { id: string } };
  expect(Object.keys(result)).toEqual(['request', 'notification']);
  expect(first.body).toMatchObject({
    notification: { status: 'EMAIL_UNAVAILABLE' },
  });
  expect(Object.keys(result.request)).toEqual(['id']);
  expect(typeof result.request.id).toBe('string');
  const stored = await f.db.request.findUniqueOrThrow({
    where: { id: result.request.id },
    include: { items: { orderBy: { order: 'asc' } } },
  });
  expect(stored).toMatchObject({
    state: 'OPEN',
    revision: 1,
    dueDateTimezone: 'UTC',
    dueAt: new Date('2026-12-31T23:59:59.999Z'),
    items: [
      {
        label: 'Bank',
        instructions: 'Synthetic first',
        order: 0,
        status: 'MISSING',
      },
      { label: 'Receipts', instructions: null, order: 1, status: 'MISSING' },
    ],
  });
  await service().edit(f.owner.auth, f.org.id, f.template.id, {
    expectedRevision: 1,
    items: [{ label: 'Replacement' }],
  });
  await service().archive(f.owner.auth, f.org.id, f.template.id);
  await createClientService(f.db).setArchived(
    f.owner.auth,
    f.org.id,
    f.client.id,
    true,
  );
  // A later request mutation must not alter the original POST receipt.
  await f.db.request.update({
    where: { id: result.request.id },
    data: { title: 'Changed later', instructions: 'Later instructions' },
  });
  await f.db.organization.update({
    where: { id: f.org.id },
    data: { timezone: 'Asia/Kolkata' },
  });
  expect(await f.create()).toEqual(result);
  const replay = await api.post(path(f.org.id), f.input);
  expect(replay.status).toBe(201);
  expect(replay.body).toEqual(result);
  expect(
    await f.db.requestItem.findMany({
      where: { requestId: stored.id },
      orderBy: { order: 'asc' },
    }),
  ).toEqual(stored.items);
  expect(await f.db.request.count()).toBe(1);
  expect(
    await f.db.auditEvent.findMany({
      where: { action: 'request.created' },
      select: { entityId: true, metadata: true },
    }),
  ).toEqual([{ entityId: stored.id, metadata: {} }]);
  const key = await f.db.idempotencyRecord.findFirstOrThrow();
  expect(key.expiresAt.getTime()).toBeGreaterThanOrEqual(beforePost + 86400000);
  expect(key.expiresAt.getTime()).toBeLessThanOrEqual(afterPost + 86400000);
});
it('serializes identical and conflicting concurrent retries without duplicate items or audits', async () => {
  const f = await setup();
  const identical = await Promise.all([
    f.create(),
    requests().create(f.owner.auth, f.org.id, 'synthetic-key', f.input),
    f.create(),
  ]);
  expect(identical[1]).toEqual(identical[0]);
  expect(identical[2]).toEqual(identical[0]);
  const conflict = await Promise.allSettled([
    f.create('conflict', { title: 'First' }),
    f.create('conflict', { title: 'Second' }),
  ]);
  expect(conflict.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(conflict.find((r) => r.status === 'rejected')).toMatchObject({
    reason: { code: 'IDEMPOTENCY_CONFLICT' },
  });
  expect(await f.db.request.count()).toBe(2);
  expect(await f.db.requestItem.count()).toBe(4);
  expect(await f.db.idempotencyRecord.count()).toBe(2);
  expect(
    await f.db.auditEvent.count({ where: { action: 'request.created' } }),
  ).toBe(2);
});
it('rejects stale preview and inactive/cross-tenant targets without allocating a key', async () => {
  const f = await setup();
  await service().edit(f.owner.auth, f.org.id, f.template.id, {
    expectedRevision: 1,
    name: 'Changed',
  });
  await expect(f.create()).rejects.toMatchObject({ code: 'TEMPLATE_CONFLICT' });
  for (const changes of [
    { templateId: randomUUID() },
    { clientId: randomUUID() },
  ])
    await expect(
      f.create('fresh', { expectedTemplateRevision: 2, ...changes }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  const foreignClient = await f.db.client.create({
    data: { organizationId: f.foreign.id, businessName: 'Synthetic foreign' },
  });
  const foreignTemplate = (
    await service().create(f.outsider.auth, f.foreign.id, {
      name: 'Foreign synthetic',
      items: [{ label: 'Foreign' }],
    })
  ).template;
  for (const changes of [
    { clientId: foreignClient.id },
    { templateId: foreignTemplate.id },
  ])
    await expect(
      f.create('fresh', { expectedTemplateRevision: 2, ...changes }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await service().archive(f.owner.auth, f.org.id, f.template.id);
  await expect(
    f.create('fresh', { expectedTemplateRevision: 3 }),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect(await f.db.request.count()).toBe(0);
  expect(await f.db.idempotencyRecord.count()).toBe(0);
});
it('enforces fresh authorization on creations and replays, role denial and tenant isolation', async () => {
  const f = await setup();
  await f.create();
  for (const actor of [f.contact, f.another, f.outsider]) {
    const api = await http(actor.grant.token);
    for (const key of ['synthetic-key', 'fresh'])
      expect((await api.post(path(f.org.id), f.input, key)).status).toBe(
        actor === f.outsider ? 404 : 403,
      );
  }
  await f.db.membership.update({
    where: { id: f.staff.member.id },
    data: { status: 'REVOKED' },
  });
  await expect(f.create()).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await f.db.session.update({
    where: { id: f.owner.auth.id },
    data: { revokedAt: new Date() },
  });
  await expect(
    requests().create(f.owner.auth, f.org.id, 'synthetic-key', f.input),
  ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  expect(await f.db.request.count()).toBe(1);
});
it('guards JSON, identifiers, idempotency headers, Origin/CSRF and CORS preflight', async () => {
  const f = await setup();
  const instance = app();
  const agent = request.agent(instance);
  const cookie = `dcs_session=${f.owner.grant.token}`;
  const boot = await agent.get('/api/v1/auth/csrf').set('Cookie', cookie);
  const proof = (boot.body as { csrfToken: string }).csrfToken;
  const post = (url = path(f.org.id)) =>
    agent
      .post(url)
      .set('Cookie', cookie)
      .set('Origin', opened.config.appOrigin)
      .set('X-CSRF-Token', proof);
  expect(
    (await request(instance).post(path(f.org.id)).send(f.input)).status,
  ).toBe(401);
  for (const key of [undefined, '', 'bad key', 'x'.repeat(161), 'a,b']) {
    const call = post();
    if (key !== undefined) call.set('Idempotency-Key', key);
    expect((await call.send(f.input)).status).toBe(422);
  }
  for (const body of [
    { ...f.input, role: 'OWNER' },
    { ...f.input, organizationId: f.foreign.id },
    { ...f.input, expectedTemplateRevision: undefined },
  ])
    expect((await post().set('Idempotency-Key', 'key').send(body)).status).toBe(
      422,
    );
  expect(
    (
      await post('/api/v1/organizations/invalid/requests')
        .set('Idempotency-Key', 'key')
        .send(f.input)
    ).status,
  ).toBe(422);
  expect(
    (await post().set('Idempotency-Key', 'key').type('text').send('hello'))
      .status,
  ).toBe(415);
  expect(
    (await post().set('Idempotency-Key', 'key').type('json').send('{')).status,
  ).toBe(400);
  expect(
    (
      await post()
        .set('Idempotency-Key', 'key')
        .send({ title: 'x'.repeat(17000) })
    ).status,
  ).toBe(413);
  for (const origin of [undefined, 'https://foreign.test']) {
    const call = agent
      .post(path(f.org.id))
      .set('Cookie', cookie)
      .set('Idempotency-Key', 'key')
      .set('X-CSRF-Token', proof);
    if (origin) call.set('Origin', origin);
    expect((await call.send(f.input)).status).toBe(403);
  }
  for (const token of [undefined, 'invalid']) {
    const call = agent
      .post(path(f.org.id))
      .set('Cookie', cookie)
      .set('Origin', opened.config.appOrigin)
      .set('Idempotency-Key', 'key');
    if (token) call.set('X-CSRF-Token', token);
    expect((await call.send(f.input)).status).toBe(403);
  }
  const cors = await request(instance)
    .options(path(f.org.id))
    .set('Origin', opened.config.appOrigin)
    .set('Access-Control-Request-Method', 'POST')
    .set(
      'Access-Control-Request-Headers',
      'idempotency-key,content-type,x-csrf-token',
    );
  expect(cors.status).toBe(204);
  expect(cors.headers['access-control-allow-headers']).toContain(
    'Idempotency-Key',
  );
  expect(await f.db.request.count()).toBe(0);
});
it.each([
  ['America/New_York', '2026-03-08', '2026-03-09T03:59:59.999Z'],
  ['America/New_York', '2026-11-01', '2026-11-02T04:59:59.999Z'],
  ['Asia/Kolkata', '2026-12-31', '2026-12-31T18:29:59.999Z'],
  ['America/Santiago', '2026-09-05', '2026-09-06T03:59:59.999Z'],
  ['America/Havana', '2026-10-31', '2026-11-01T03:59:59.999Z'],
  ['America/Havana', '2026-11-01', '2026-11-02T04:59:59.999Z'],
  ['America/Nuuk', '2026-03-28', '2026-03-29T00:59:59.999Z'],
  ['Australia/Lord_Howe', '2026-04-05', '2026-04-05T13:29:59.999Z'],
  ['Pacific/Apia', '2011-12-29', '2011-12-30T09:59:59.999Z'],
])(
  'stores the end of the local day across DST/offset boundaries: %s %s',
  async (timezone, dueDate, expected) => {
    const f = await setup();
    await f.db.organization.update({
      where: { id: f.org.id },
      data: { timezone },
    });
    const receipt = await f.create('date', { dueDate });
    expect(
      await f.db.request.findUniqueOrThrow({
        where: { id: receipt.request.id },
      }),
    ).toMatchObject({ dueAt: new Date(expected), dueDateTimezone: timezone });
  },
);
it('rejects a calendar day skipped entirely by timezone history', async () => {
  const f = await setup();
  await f.db.organization.update({
    where: { id: f.org.id },
    data: { timezone: 'Pacific/Apia' },
  });
  await expect(
    f.create('skipped', { dueDate: '2011-12-30' }),
  ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  expect(await f.db.request.count()).toBe(0);
});
it('reuses an expired key transactionally; cleanup is bounded, expiry-indexed and safe with locked rows', async () => {
  const f = await setup();
  const first = await f.create();
  await f.db.idempotencyRecord.updateMany({
    data: {
      expiresAt: new Date('2001-01-01'),
      createdAt: new Date('2000-01-01'),
    },
  });
  const replacements = await Promise.all([
    f.create('synthetic-key', { title: 'Reused' }),
    f.create('synthetic-key', { title: 'Reused' }),
  ]);
  expect(replacements[0]).toEqual(replacements[1]);
  expect(replacements[0]).not.toEqual(first);
  for (const key of ['expired-1', 'expired-2', 'expired-3'])
    await f.create(key);
  await f.db.idempotencyRecord.updateMany({
    where: { key: { startsWith: 'expired-' } },
    data: {
      expiresAt: new Date('2001-01-01'),
      createdAt: new Date('2000-01-01'),
    },
  });
  const held = await blocker();
  try {
    await held.connection.query(
      'SELECT id FROM idempotency_records WHERE key=$1 FOR UPDATE',
      ['expired-1'],
    );
    expect(await cleanupIdempotency(f.db, 1)).toBe(1);
    expect(await cleanupIdempotency(f.db, 100)).toBe(1);
    expect(await cleanupIdempotency(f.db)).toBe(0);
    expect(await f.db.idempotencyRecord.count()).toBe(2);
    await held.connection.query('COMMIT');
  } finally {
    await held.connection.query('ROLLBACK');
    held.connection.release();
  }
  expect(await cleanupIdempotency(f.db)).toBe(1);
  expect(await f.create('synthetic-key', { title: 'Reused' })).toEqual(
    replacements[0],
  );
  expect(await f.db.request.count()).toBe(5);
  for (const limit of [0, 1001, 1.5])
    await expect(cleanupIdempotency(f.db, limit)).rejects.toThrow(
      'Invalid cleanup limit',
    );
  const plan = await f.db.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL enable_seqscan = off`;
    return tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
      `EXPLAIN SELECT id FROM idempotency_records WHERE expires_at <= statement_timestamp() ORDER BY expires_at, id LIMIT 100 FOR UPDATE SKIP LOCKED`,
    );
  });
  expect(JSON.stringify(plan)).toContain('idempotency_records_expiry_id_idx');
});
it.each(['request_items', 'audit_events', 'idempotency_records'])(
  'rolls back all business state on %s insertion failure, preserving an expired key',
  async (table) => {
    const f = await setup();
    const original = await f.create();
    await f.db.idempotencyRecord.updateMany({
      data: {
        expiresAt: new Date('2001-01-01'),
        createdAt: new Date('2000-01-01'),
      },
    });
    const before = await f.db.idempotencyRecord.findFirstOrThrow();
    await pool.query(
      `CREATE FUNCTION fail_request_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic insertion failure'; END $$`,
    );
    await pool.query(
      `CREATE TRIGGER fail_request_insert BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION fail_request_insert()`,
    );
    try {
      await expect(
        f.create('synthetic-key', { title: 'Must rollback' }),
      ).rejects.toThrow();
      expect(await f.db.request.count()).toBe(1);
      expect(await f.db.requestItem.count()).toBe(2);
      expect(
        await f.db.auditEvent.count({ where: { action: 'request.created' } }),
      ).toBe(1);
      expect(await f.db.idempotencyRecord.findFirstOrThrow()).toEqual(before);
    } finally {
      await pool.query(`DROP TRIGGER fail_request_insert ON ${table}`);
      await pool.query('DROP FUNCTION fail_request_insert()');
    }
    expect((await f.create()).request.id).not.toBe(original.request.id);
  },
);
it.each(['client', 'template', 'membership', 'session', 'user'] as const)(
  'rechecks %s after a deterministic lock wait',
  async (change) => {
    const f = await setup();
    const held = await blocker();
    let operation: Promise<unknown> | undefined;
    try {
      await held.connection.query(
        'SELECT id FROM users WHERE id=$1 FOR UPDATE',
        [f.staff.user.id],
      );
      await held.connection.query(
        'SELECT id FROM organizations WHERE id=$1 FOR UPDATE',
        [f.org.id],
      );
      operation = f.create();
      const outcome = operation.then(
        () => 'created',
        (error: unknown) => (error as { code: string }).code,
      );
      await waitForBlocked(held.pid);
      if (change === 'client')
        await held.connection.query(
          'UPDATE clients SET archived_at=now() WHERE id=$1',
          [f.client.id],
        );
      if (change === 'template')
        await held.connection.query(
          'UPDATE templates SET archived_at=now(), revision=revision+1 WHERE id=$1',
          [f.template.id],
        );
      if (change === 'membership')
        await held.connection.query(
          "UPDATE memberships SET status='REVOKED' WHERE id=$1",
          [f.staff.member.id],
        );
      if (change === 'session')
        await held.connection.query(
          'UPDATE sessions SET revoked_at=now() WHERE id=$1',
          [f.staff.auth.id],
        );
      if (change === 'user')
        await held.connection.query(
          "UPDATE users SET status='DISABLED' WHERE id=$1",
          [f.staff.user.id],
        );
      await held.connection.query('COMMIT');
      expect(await outcome).toBe(
        change === 'session' || change === 'user'
          ? 'UNAUTHENTICATED'
          : 'NOT_FOUND',
      );
    } finally {
      await held.connection.query('ROLLBACK');
      held.connection.release();
      await operation?.catch(() => {});
    }
    expect(await f.db.request.count()).toBe(0);
  },
);
it('rechecks revision after waiting on the template resource lock', async () => {
  const f = await setup();
  const held = await blocker();
  let operation: Promise<unknown> | undefined;
  try {
    await held.connection.query(
      'SELECT id FROM templates WHERE id=$1 FOR UPDATE',
      [f.template.id],
    );
    operation = f.create();
    const outcome = operation.then(
      () => 'created',
      (error: unknown) => (error as { code: string }).code,
    );
    await waitForBlocked(held.pid);
    await held.connection.query(
      'UPDATE templates SET revision=revision+1 WHERE id=$1',
      [f.template.id],
    );
    await held.connection.query('COMMIT');
    expect(await outcome).toBe('TEMPLATE_CONFLICT');
  } finally {
    await held.connection.query('ROLLBACK');
    held.connection.release();
    await operation?.catch(() => {});
  }
  expect(await f.db.request.count()).toBe(0);
});

it('filters persisted request creation audits by action and entity for owners only', async () => {
  const f = await setup();
  const receipt = await f.create();
  const owner = await http(f.owner.grant.token);
  const base = `/api/v1/organizations/${f.org.id}/audit-events`;
  for (const query of [
    'action=request.created',
    'entityType=REQUEST',
    'action=request.created&entityType=REQUEST',
  ]) {
    const response = await owner.get(`${base}?${query}`);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      total: 1,
      items: [
        {
          action: 'request.created',
          entityType: 'REQUEST',
          entityId: receipt.request.id,
          metadata: {},
        },
      ],
    });
    const staff = await http(f.staff.grant.token);
    expect((await staff.get(`${base}?${query}`)).status).toBe(403);
    const outsider = await http(f.outsider.grant.token);
    expect((await outsider.get(`${base}?${query}`)).status).toBe(404);
    const foreign = await outsider.get(
      `/api/v1/organizations/${f.foreign.id}/audit-events?${query}`,
    );
    expect(foreign.status).toBe(200);
    expect(foreign.body).toMatchObject({ total: 0, items: [] });
  }
});
