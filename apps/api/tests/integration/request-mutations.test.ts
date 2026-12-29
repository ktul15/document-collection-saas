import { createTemplateService } from '../../src/modules/templates/template-service.js';
import { createRequestService } from '../../src/modules/requests/request-service.js';
import { createRequestSchema } from '../../src/modules/requests/request-schema.js';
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
async function created() {
  const f = await setup();
  const receipt = await f.create();
  const id = receipt.request.id;
  const url = `${path(f.org.id)}/${id}`;
  const api = await http(f.staff.grant.token);
  const edit = (expectedRevision = 1) =>
    requests().edit(f.staff.auth, f.org.id, id, {
      expectedRevision,
      instructions: 'Changed',
    });
  const cancel = (expectedRevision = 1) =>
    requests().cancel(f.owner.auth, f.org.id, id, {
      expectedRevision,
      reason: ' Synthetic reason ',
    });
  return { ...f, id, url, api, edit, cancel };
}
it('updates only due date/instructions in stored timezone and cancels atomically with safe DTOs/audits', async () => {
  const f = await created();
  const original = await f.db.request.findUniqueOrThrow({
    where: { id: f.id },
    include: { items: true },
  });
  await f.db.organization.update({
    where: { id: f.org.id },
    data: { timezone: 'Asia/Kolkata' },
  });
  const edited = await f.api.patch(f.url, {
    expectedRevision: 1,
    dueDate: '2027-01-01',
    instructions: ' Synthetic instructions ',
  });
  expect(edited.status).toBe(200);
  expect(edited.headers['cache-control']).toBe('no-store');
  expect(edited.body).toMatchObject({
    request: {
      id: f.id,
      revision: 2,
      state: 'OPEN',
      dueAt: '2027-01-01T23:59:59.999Z',
      dueDateTimezone: 'UTC',
      instructions: 'Synthetic instructions',
    },
  });
  expect(
    Object.keys((edited.body as { request: object }).request).sort(),
  ).toEqual(
    [
      'id',
      'state',
      'revision',
      'dueAt',
      'dueDateTimezone',
      'instructions',
      'cancelledAt',
      'cancellationReason',
      'completedAt',
    ].sort(),
  );
  const cleared = await f.api.patch(f.url, {
    expectedRevision: 2,
    instructions: null,
  });
  expect(cleared.status).toBe(200);
  const cancelled = await f.api.post(`${f.url}/cancel`, {
    expectedRevision: 3,
    reason: ' Synthetic reason ',
  });
  expect(cancelled.status).toBe(200);
  expect(cancelled.body).toMatchObject({
    request: {
      state: 'CANCELLED',
      revision: 4,
      cancellationReason: 'Synthetic reason',
      completedAt: null,
    },
  });
  const saved = await f.db.request.findUniqueOrThrow({
    where: { id: f.id },
    include: { items: true },
  });
  expect(saved.cancelledAt).toBeInstanceOf(Date);
  expect(saved).toMatchObject({
    title: original.title,
    periodLabel: original.periodLabel,
    templateId: original.templateId,
    items: original.items,
  });
  expect(
    await f.db.auditEvent.findMany({
      where: { entityId: f.id },
      select: { action: true, metadata: true },
    }),
  ).toEqual(
    expect.arrayContaining([
      { action: 'request.updated', metadata: {} },
      { action: 'request.cancelled', metadata: {} },
    ]),
  );
  const owner = await http(f.owner.grant.token);
  for (const action of ['request.updated', 'request.cancelled']) {
    const history = await owner.get(
      `/api/v1/organizations/${f.org.id}/audit-events?action=${action}&entityType=REQUEST`,
    );
    expect(history.status).toBe(200);
    expect(history.body).toMatchObject({
      total: action === 'request.updated' ? 2 : 1,
    });
    for (const event of (history.body as { items: object[] }).items)
      expect(event).toMatchObject({ action, metadata: {} });
  }
});
it('returns 409 for stale or terminal writes, preserves archived history and cancellation', async () => {
  const f = await created();
  await f.edit();
  await expect(f.edit()).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
  await expect(f.cancel()).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
  await createClientService(f.db).setArchived(
    f.owner.auth,
    f.org.id,
    f.client.id,
    true,
  );
  await f.cancel(2);
  await expect(f.edit(3)).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
  await expect(f.cancel(3)).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
  // Synthetic persistence fixture; M3 exposes no completion route.
  await f.db.request.update({
    where: { id: f.id },
    data: {
      state: 'COMPLETED',
      completedAt: new Date(),
      cancelledAt: null,
      cancellationReason: null,
    },
  });
  await expect(f.edit(3)).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
  await expect(f.cancel(3)).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
});
it('serializes update/update, cancel/cancel and update/cancel conflicts with one winner', async () => {
  const f = await created();
  for (const pair of ['edit', 'cancel', 'mixed']) {
    const fresh = await f.create(pair);
    const id = fresh.request.id;
    const edit = () =>
      requests().edit(f.staff.auth, f.org.id, id, {
        expectedRevision: 1,
        instructions: 'Changed',
      });
    const cancel = () =>
      requests().cancel(f.owner.auth, f.org.id, id, {
        expectedRevision: 1,
        reason: 'Synthetic',
      });
    const results = await Promise.allSettled([
      pair === 'cancel' ? cancel() : edit(),
      pair === 'edit' ? edit() : cancel(),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { code: 'REQUEST_CONFLICT' },
    });
    expect(
      await f.db.auditEvent.count({
        where: {
          entityId: id,
          action: { in: ['request.updated', 'request.cancelled'] },
        },
      }),
    ).toBe(1);
  }
});
it('enforces role, tenant, revocation, session and strict mutation transport boundaries', async () => {
  const f = await created();
  for (const actor of [f.contact, f.another, f.outsider]) {
    const api = await http(actor.grant.token);
    expect(
      (await api.patch(f.url, { expectedRevision: 1, instructions: 'Changed' }))
        .status,
    ).toBe(actor === f.outsider ? 404 : 403);
    expect(
      (
        await api.post(`${f.url}/cancel`, {
          expectedRevision: 1,
          reason: 'Synthetic',
        })
      ).status,
    ).toBe(actor === f.outsider ? 404 : 403);
  }
  for (const cancel of [false, true]) {
    const url = f.url + (cancel ? '/cancel' : '');
    const body = cancel
      ? { expectedRevision: 1, reason: 'Synthetic' }
      : { expectedRevision: 1, instructions: 'Changed' };
    const method = cancel ? 'post' : 'patch';
    const agent = request(app());
    expect((await agent[method](url).send(body)).status).toBe(401);
    expect(
      (
        await agent[method](url)
          .set('Cookie', `dcs_session=${f.staff.grant.token}`)
          .set('Origin', opened.config.appOrigin)
          .send(body)
      ).status,
    ).toBe(403);
    const invalid = { ...body, state: 'COMPLETED' };
    expect((await f.api[method](url, invalid)).status).toBe(422);
    expect(
      (await f.api[method](url.replace(f.id, 'invalid'), body)).status,
    ).toBe(422);
    expect(
      (await f.api[method](url.replace(f.id, randomUUID()), body)).status,
    ).toBe(404);
    // A member of both organizations still cannot address this request through the other scope.
    expect(
      (await f.api[method](url.replace(f.org.id, f.foreign.id), body)).status,
    ).toBe(404);
  }
  await f.db.membership.update({
    where: { id: f.staff.member.id },
    data: { status: 'REVOKED' },
  });
  await expect(f.edit()).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await f.db.session.update({
    where: { id: f.owner.auth.id },
    data: { revokedAt: new Date() },
  });
  await expect(f.cancel()).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
});
it.each([false, true])(
  'rolls back mutation and revision when audit fails (cancel=%s)',
  async (cancel) => {
    const f = await created();
    const before = await f.db.request.findUniqueOrThrow({
      where: { id: f.id },
    });
    await pool.query(
      `CREATE FUNCTION fail_request_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic audit failure'; END $$`,
    );
    await pool.query(
      `CREATE TRIGGER fail_request_mutation BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION fail_request_mutation()`,
    );
    try {
      await expect(cancel ? f.cancel() : f.edit()).rejects.toThrow();
      expect(
        await f.db.request.findUniqueOrThrow({ where: { id: f.id } }),
      ).toEqual(before);
    } finally {
      await pool.query('DROP TRIGGER fail_request_mutation ON audit_events');
      await pool.query('DROP FUNCTION fail_request_mutation()');
    }
  },
);
it.each(['revision', 'membership', 'session', 'user'] as const)(
  'rechecks %s after deterministic lock waits',
  async (change) => {
    const f = await created();
    const held = await blocker();
    let outcome: Promise<string> | undefined;
    try {
      if (change === 'revision')
        await held.connection.query(
          'SELECT id FROM requests WHERE id=$1 FOR UPDATE',
          [f.id],
        );
      else
        await held.connection.query(
          'SELECT id FROM users WHERE id=$1 FOR UPDATE',
          [f.staff.user.id],
        );
      outcome = f.edit().then(
        () => 'updated',
        (error: unknown) => (error as { code: string }).code,
      );
      await waitForBlocked(held.pid);
      if (change === 'revision')
        await held.connection.query(
          'UPDATE requests SET revision=revision+1 WHERE id=$1',
          [f.id],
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
        change === 'revision'
          ? 'REQUEST_CONFLICT'
          : change === 'membership'
            ? 'NOT_FOUND'
            : 'UNAUTHENTICATED',
      );
    } finally {
      await held.connection.query('ROLLBACK');
      held.connection.release();
      await outcome;
    }
  },
);
it('reserves the final integer revision for terminal cancellation', async () => {
  const f = await created();
  await f.db.request.update({
    where: { id: f.id },
    data: { revision: 2147483646 },
  });
  await expect(f.edit(2147483646)).rejects.toMatchObject({
    code: 'REQUEST_CONFLICT',
  });
  expect(await f.cancel(2147483646)).toMatchObject({
    request: { revision: 2147483647, state: 'CANCELLED' },
  });
});
it.each(['40001', '40P01'])(
  'retries real PostgreSQL %s failures as whole transactions',
  async (code) => {
    const f = await created();
    await pool.query('CREATE SEQUENCE synthetic_request_attempt');
    await pool.query(
      `CREATE FUNCTION retry_request_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF nextval('synthetic_request_attempt') <= 2 THEN RAISE EXCEPTION 'synthetic retry' USING ERRCODE = '${code}'; END IF; RETURN NEW; END $$`,
    );
    await pool.query(
      'CREATE TRIGGER retry_request_mutation BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION retry_request_mutation()',
    );
    try {
      expect(await f.edit()).toMatchObject({ request: { revision: 2 } });
      expect(
        await f.db.auditEvent.count({
          where: { entityId: f.id, action: 'request.updated' },
        }),
      ).toBe(1);
      await pool.query(
        'ALTER SEQUENCE synthetic_request_attempt RESTART WITH 1',
      );
      // Always fail all three attempts; exhausted retries expose only a safe conflict.
      await pool.query(
        `CREATE OR REPLACE FUNCTION retry_request_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM nextval('synthetic_request_attempt'); RAISE EXCEPTION 'synthetic retry' USING ERRCODE = '${code}'; END $$`,
      );
      await expect(f.cancel(2)).rejects.toMatchObject({
        code: 'REQUEST_CONFLICT',
      });
      expect(
        await f.db.request.findUniqueOrThrow({ where: { id: f.id } }),
      ).toMatchObject({ state: 'OPEN', revision: 2 });
      expect(
        (
          await pool.query<{ last_value: string }>(
            'SELECT last_value FROM synthetic_request_attempt',
          )
        ).rows[0]!.last_value,
      ).toBe('3');
    } finally {
      await pool.query('DROP TRIGGER retry_request_mutation ON audit_events');
      await pool.query('DROP FUNCTION retry_request_mutation()');
      await pool.query('DROP SEQUENCE synthetic_request_attempt');
    }
  },
);
