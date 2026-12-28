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
  return createOrganizationService(opened.persistence.client);
}
function app() {
  return createApp({
    clients: createClientService(opened.persistence.client),
    config: opened.config,
    database: opened.persistence,
    logger: () => {},
    organizations: service(),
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
const path = (org: string) => `/api/v1/organizations/${org}`;

it('serves role-safe context and tenant-scoped deterministic member pages only to the owner', async () => {
  const f = await fixture();
  for (const who of [f.owner, f.staff, f.contact, f.another]) {
    const api = await http(who.grant.token);
    const result = await api.get(path(f.org.id));
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      organization:
        who === f.owner
          ? {
              id: f.org.id,
              name: f.org.name,
              timezone: 'UTC',
              remindersEnabled: true,
            }
          : { id: f.org.id, name: f.org.name, timezone: 'UTC' },
      membership: {
        id: who.member.id,
        role: who.member.role,
        clientId: who.member.clientId,
      },
    });
    expect(JSON.stringify(result.body)).not.toMatch(
      /PRIVATE_NOTES|private@example.test|password|tokenHash/,
    );
    expect((await api.get(`${path(f.org.id)}/members`)).status).toBe(
      who === f.owner ? 200 : 403,
    );
    expect((await api.get(path(f.foreign.id))).status).toBe(
      who === f.staff ? 200 : 404,
    );
  }
  const api = await http(f.owner.grant.token);
  const first = await api.get(`${path(f.org.id)}/members?limit=2`);
  const second = await api.get(`${path(f.org.id)}/members?limit=2&offset=2`);
  expect(first.body).toMatchObject({ total: 4, limit: 2, offset: 0 });
  const ids = [
    ...(first.body as { items: { id: string }[] }).items,
    ...(second.body as { items: { id: string }[] }).items,
  ].map((x) => x.id);
  expect(new Set(ids).size).toBe(4);
  expect(ids).not.toContain(f.outsider.member.id);
  expect(
    (await api.get(`${path(f.org.id)}/members?role=CLIENT&status=ACTIVE`)).body,
  ).toMatchObject({ total: 2 });
  expect(JSON.stringify(first.body)).not.toMatch(/passwordHash|internalNotes/);
});
it('persists strict owner settings, rejects role escalation and audits only actual changed-field flags', async () => {
  const f = await fixture();
  const api = await http(f.owner.grant.token);
  for (const who of [f.staff, f.contact])
    expect(
      (
        await (
          await http(who.grant.token)
        ).patch(path(f.org.id), { name: 'Forbidden' })
      ).status,
    ).toBe(403);
  for (const input of [
    { role: 'OWNER' },
    { clientId: f.client.id },
    {},
    { timezone: '+05:30' },
    { remindersEnabled: 'false' },
  ])
    expect((await api.patch(path(f.org.id), input)).status).toBe(422);
  expect((await api.patch(path(f.foreign.id), { name: 'Wrong' })).status).toBe(
    404,
  );
  expect(
    (
      await api.patch(path(f.org.id), {
        name: '  Updated Synthetic Firm ',
        timezone: 'Asia/Kolkata',
        remindersEnabled: false,
      })
    ).body,
  ).toEqual({
    organization: {
      id: f.org.id,
      name: 'Updated Synthetic Firm',
      timezone: 'Asia/Kolkata',
      remindersEnabled: false,
    },
  });
  expect(
    (await api.patch(path(f.org.id), { name: 'Updated Synthetic Firm' }))
      .status,
  ).toBe(200);
  const rows = await f.db.auditEvent.findMany();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    organizationId: f.org.id,
    actorId: f.owner.user.id,
    entityId: f.org.id,
    action: 'workspace.settings_updated',
    metadata: {
      nameChanged: true,
      timezoneChanged: true,
      remindersEnabledChanged: true,
    },
  });
  expect((await api.get(path(f.org.id))).body).toMatchObject({
    organization: { name: 'Updated Synthetic Firm' },
  });
});
it('revokes contacts/staff by membership ID, enforces roles and preserves other workspace sessions', async () => {
  const f = await fixture();
  const owner = await http(f.owner.grant.token),
    staff = await http(f.staff.grant.token),
    contact = await http(f.contact.grant.token);
  const memberPath = (id: string) => `${path(f.org.id)}/members/${id}`;
  expect((await contact.revoke(memberPath(f.another.member.id))).status).toBe(
    403,
  );
  expect((await staff.revoke(memberPath(f.staff.member.id))).status).toBe(403);
  expect((await staff.revoke(memberPath(f.owner.member.id))).status).toBe(403);
  expect((await owner.revoke(memberPath(f.owner.member.id))).status).toBe(409);
  expect((await owner.revoke(memberPath(f.outsider.member.id))).status).toBe(
    404,
  );
  expect((await owner.revoke(memberPath(f.staff.user.id))).status).toBe(404);
  expect((await staff.revoke(memberPath(f.contact.member.id))).status).toBe(
    204,
  );
  expect((await staff.revoke(memberPath(f.contact.member.id))).status).toBe(
    204,
  );
  expect((await contact.get(path(f.org.id))).status).toBe(404);
  expect((await contact.get('/api/v1/auth/me')).body).toMatchObject({
    workspaces: [],
  });
  expect((await owner.revoke(memberPath(f.staff.member.id))).status).toBe(204);
  expect((await staff.get(path(f.org.id))).status).toBe(404);
  expect((await staff.revoke(memberPath(f.another.member.id))).status).toBe(
    404,
  );
  expect((await staff.get(path(f.foreign.id))).status).toBe(200);
  expect((await staff.get('/api/v1/auth/me')).body).toMatchObject({
    workspaces: [{ membership: { id: f.extra.id } }],
  });
  expect(await f.db.session.count({ where: { revokedAt: null } })).toBe(5);
  const rows = await f.db.auditEvent.findMany({ orderBy: { entityId: 'asc' } });
  expect(rows).toHaveLength(2);
  expect(rows.find((e) => e.entityId === f.contact.member.id)).toMatchObject({
    actorId: f.staff.user.id,
    organizationId: f.org.id,
    action: 'membership.revoked',
    entityType: 'MEMBERSHIP',
    metadata: { role: 'CLIENT' },
  });
});
it('excludes archived clients from access/discovery while preserving independent revocation', async () => {
  const f = await fixture();
  const api = await http(f.contact.grant.token);
  await f.db.client.update({
    where: { id: f.client.id },
    data: { archivedAt: new Date() },
  });
  expect((await api.get(path(f.org.id))).status).toBe(404);
  expect((await api.get('/api/v1/auth/me')).body).toMatchObject({
    workspaces: [],
  });
  expect(
    (await (await http(f.staff.grant.token)).get(path(f.org.id))).status,
  ).toBe(200);
  await f.db.client.update({
    where: { id: f.client.id },
    data: { archivedAt: null },
  });
  expect((await api.get(path(f.org.id))).status).toBe(200);
  await f.db.client.update({
    where: { id: f.client.id },
    data: { archivedAt: new Date() },
  });
  await service().revoke(f.staff.auth, f.org.id, f.contact.member.id);
  await f.db.client.update({
    where: { id: f.client.id },
    data: { archivedAt: null },
  });
  expect((await api.get(path(f.org.id))).status).toBe(404);
  await f.db.user.update({
    where: { id: f.another.user.id },
    data: { status: 'DISABLED' },
  });
  expect(
    (
      await request(app())
        .get(path(f.org.id))
        .set('Cookie', `dcs_session=${f.another.grant.token}`)
    ).status,
  ).toBe(401);
});
it('rolls settings and revocation back if audit insertion fails without exposing SQL details', async () => {
  const f = await fixture();
  const api = await http(f.owner.grant.token);
  await pool.query(
    "CREATE FUNCTION issue31_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'PRIVATE_SYNTHETIC_ERROR'; END $$",
  );
  try {
    await pool.query(
      'CREATE TRIGGER issue31_failure BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION issue31_fail()',
    );
    for (const result of [
      await api.patch(path(f.org.id), { name: 'Rollback' }),
      await api.revoke(`${path(f.org.id)}/members/${f.staff.member.id}`),
    ]) {
      expect(result.status).toBe(500);
      expect(JSON.stringify(result.body)).not.toMatch(
        /PRIVATE_SYNTHETIC_ERROR|INSERT|audit_events/,
      );
    }
    expect(
      await f.db.organization.findUnique({ where: { id: f.org.id } }),
    ).toMatchObject({ name: 'Synthetic Firm' });
    expect(
      await f.db.membership.findUnique({ where: { id: f.staff.member.id } }),
    ).toMatchObject({ status: 'ACTIVE' });
    expect(await f.db.auditEvent.count()).toBe(0);
  } finally {
    await pool.query('DROP TRIGGER IF EXISTS issue31_failure ON audit_events');
    await pool.query('DROP FUNCTION issue31_fail()');
  }
});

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
it('serializes duplicate revokes with one event and denies concurrent removal of the last owner', async () => {
  const f = await fixture();
  const hold = await blocker();
  let outcomes: Promise<PromiseSettledResult<void>[]> | undefined;
  try {
    await hold.connection.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [
      f.owner.user.id,
    ]);
    outcomes = Promise.allSettled([
      service().revoke(f.owner.auth, f.org.id, f.staff.member.id),
      service().revoke(f.owner.auth, f.org.id, f.staff.member.id),
    ]);
    await waitForBlocked(hold.pid, 2);
    await hold.connection.query('COMMIT');
    expect((await outcomes).map((x) => x.status)).toEqual([
      'fulfilled',
      'fulfilled',
    ]);
  } finally {
    await hold.connection.query('ROLLBACK');
    hold.connection.release();
    if (outcomes) await outcomes;
  }
  expect(
    await f.db.auditEvent.count({ where: { action: 'membership.revoked' } }),
  ).toBe(1);
  const ownerHold = await blocker();
  let owners: Promise<PromiseSettledResult<void>[]> | undefined;
  try {
    await ownerHold.connection.query(
      'SELECT id FROM users WHERE id=$1 FOR UPDATE',
      [f.owner.user.id],
    );
    owners = Promise.allSettled([
      service().revoke(f.owner.auth, f.org.id, f.owner.member.id),
      service().revoke(f.owner.auth, f.org.id, f.owner.member.id),
    ]);
    await waitForBlocked(ownerHold.pid, 2);
    await ownerHold.connection.query('COMMIT');
    expect(
      (await owners).every(
        (x) =>
          x.status === 'rejected' &&
          x.reason instanceof Error &&
          x.reason.message === 'LAST_OWNER_REQUIRED',
      ),
    ).toBe(true);
  } finally {
    await ownerHold.connection.query('ROLLBACK');
    ownerHold.connection.release();
    if (owners) await owners;
  }
  expect(
    await f.db.membership.count({
      where: { organizationId: f.org.id, role: 'OWNER', status: 'ACTIVE' },
    }),
  ).toBe(1);
  const secondOwner = await f.actor('OWNER');
  await expect(
    service().revoke(f.owner.auth, f.org.id, secondOwner.member.id),
  ).rejects.toThrow('FORBIDDEN');
});
it('rechecks actor membership after waiting behind committed revocation', async () => {
  const f = await fixture();
  const hold = await blocker();
  let outcome: Promise<PromiseSettledResult<void>[]> | undefined;
  try {
    // Simulate a producer honoring User -> Organization ordering before revoking staff.
    await hold.connection.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [
      f.staff.user.id,
    ]);
    await hold.connection.query(
      'SELECT id FROM organizations WHERE id=$1 FOR UPDATE',
      [f.org.id],
    );
    outcome = Promise.allSettled([
      service().revoke(f.staff.auth, f.org.id, f.contact.member.id),
    ]);
    await waitForBlocked(hold.pid);
    await hold.connection.query(
      "UPDATE memberships SET status='REVOKED' WHERE id=$1",
      [f.staff.member.id],
    );
    await hold.connection.query('COMMIT');
    const result = (await outcome)[0]!;
    expect(
      result.status === 'rejected' &&
        result.reason instanceof Error &&
        result.reason.message,
    ).toBe('NOT_FOUND');
  } finally {
    await hold.connection.query('ROLLBACK');
    hold.connection.release();
    if (outcome) await outcome;
  }
  expect(
    await f.db.membership.findUnique({ where: { id: f.contact.member.id } }),
  ).toMatchObject({ status: 'ACTIVE' });
  expect(await f.db.auditEvent.count()).toBe(0);
});
it('allows an already authorized contact revocation to commit before actor revocation', async () => {
  const f = await fixture();
  const hold = await blocker();
  let outcomes: Promise<PromiseSettledResult<void>[]> | undefined;
  try {
    await hold.connection.query(
      'SELECT id FROM organizations WHERE id=$1 FOR UPDATE',
      [f.org.id],
    );
    const first = service().revoke(f.staff.auth, f.org.id, f.contact.member.id);
    // The first transaction now owns the staff User lock while waiting on the organization.
    const firstSettled = Promise.allSettled([first]);
    await waitForBlocked(hold.pid);
    const second = service().revoke(f.owner.auth, f.org.id, f.staff.member.id);
    outcomes = Promise.allSettled([first, second]);
    await waitForBlocked(hold.pid, 2);
    await hold.connection.query('COMMIT');
    expect((await outcomes).every((x) => x.status === 'fulfilled')).toBe(true);
    await firstSettled;
  } finally {
    await hold.connection.query('ROLLBACK');
    hold.connection.release();
    if (outcomes) await outcomes;
  }
  expect(
    await f.db.auditEvent.count({ where: { action: 'membership.revoked' } }),
  ).toBe(2);
});
it.each(['revoked', 'expired', 'disabled'] as const)(
  'rechecks %s authentication after a settings transaction waits',
  async (state) => {
    const f = await fixture();
    const hold = await blocker();
    let outcome: Promise<PromiseSettledResult<unknown>[]> | undefined;
    try {
      await hold.connection.query(
        'SELECT id FROM users WHERE id=$1 FOR UPDATE',
        [f.owner.user.id],
      );
      outcome = Promise.allSettled([
        service().settings(f.owner.auth, f.org.id, {
          name: 'Must not persist',
        }),
      ]);
      await waitForBlocked(hold.pid);
      if (state === 'disabled')
        await hold.connection.query(
          "UPDATE users SET status='DISABLED' WHERE id=$1",
          [f.owner.user.id],
        );
      else if (state === 'revoked')
        await hold.connection.query(
          'UPDATE sessions SET revoked_at=now() WHERE id=$1',
          [f.owner.auth.id],
        );
      else
        await hold.connection.query(
          "UPDATE sessions SET created_at=now() - interval '2 days', expires_at=now() - interval '1 day' WHERE id=$1",
          [f.owner.auth.id],
        );
      await hold.connection.query('COMMIT');
      const result = (await outcome)[0]!;
      expect(
        result.status === 'rejected' &&
          result.reason instanceof Error &&
          result.reason.message,
      ).toBe('UNAUTHENTICATED');
    } finally {
      await hold.connection.query('ROLLBACK');
      hold.connection.release();
      if (outcome) await outcome;
    }
    expect(
      await f.db.organization.findUnique({ where: { id: f.org.id } }),
    ).toMatchObject({ name: 'Synthetic Firm' });
    expect(await f.db.auditEvent.count()).toBe(0);
  },
);

it('rejects known permission denials without waiting on tenant or target User mutation locks', async () => {
  const f = await fixture();
  const hold = await blocker();
  let outcomes: Promise<PromiseSettledResult<unknown>[]> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    await hold.connection.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [
      f.staff.user.id,
    ]);
    await hold.connection.query(
      'SELECT id FROM organizations WHERE id=$1 FOR UPDATE',
      [f.org.id],
    );
    outcomes = Promise.allSettled([
      service().settings(f.outsider.auth, f.org.id, { name: 'Forbidden' }),
      service().settings(f.staff.auth, f.org.id, { name: 'Forbidden' }),
      service().revoke(f.outsider.auth, f.org.id, f.staff.member.id),
      service().revoke(f.contact.auth, f.org.id, f.staff.member.id),
      service().revoke(f.staff.auth, f.org.id, f.staff.member.id),
    ]);
    const results = await Promise.race([
      outcomes,
      new Promise<never>((_resolve, reject) => {
        deadline = setTimeout(
          () => reject(new Error('Known denials waited on mutation locks')),
          1200,
        );
      }),
    ]);
    expect(
      results.map(
        (x) =>
          x.status === 'rejected' &&
          x.reason instanceof Error &&
          x.reason.message,
      ),
    ).toEqual([
      'NOT_FOUND',
      'FORBIDDEN',
      'NOT_FOUND',
      'FORBIDDEN',
      'FORBIDDEN',
    ]);
    // Results arrived while both locks are still held, proving these paths did not wait.
  } finally {
    if (deadline) clearTimeout(deadline);
    await hold.connection.query('ROLLBACK');
    hold.connection.release();
    if (outcomes) await outcomes;
  }
  expect(await f.db.auditEvent.count()).toBe(0);
  expect(
    await f.db.membership.findUnique({ where: { id: f.staff.member.id } }),
  ).toMatchObject({ status: 'ACTIVE' });
});

it('serves owner-only tenant-scoped audit pages with deterministic ties and sanitized projections', async () => {
  const f = await fixture();
  const path = `/api/v1/organizations/${f.org.id}/audit-events`;
  const occurredAt = new Date('2026-01-01T12:00:00Z');
  const data = {
    organizationId: f.org.id,
    actorType: 'USER' as const,
    actorId: f.owner.user.id,
    action: 'client.created',
    entityType: 'CLIENT',
    entityId: f.client.id,
    occurredAt,
    metadata: { password: 'PRIVATE_AUDIT_SECRET' },
  };
  await f.db.auditEvent.createMany({
    data: [
      { ...data, id: '00000000-0000-4000-8000-000000000001' },
      { ...data, id: '00000000-0000-4000-8000-000000000002', metadata: {} },
      {
        ...data,
        organizationId: f.foreign.id,
        actorId: f.outsider.user.id,
        entityId: f.foreign.id,
      },
    ],
  });
  const ownerHttp = await http(f.owner.grant.token);
  const first = await ownerHttp.get(
    `${path}?limit=1&action=client.created&entityType=CLIENT&from=2026-01-01T00:00:00Z&to=2026-01-01T23:59:59Z`,
  );
  expect(first.status).toBe(200);
  expect(first.headers['cache-control']).toBe('no-store');
  expect(first.body).toMatchObject({
    total: 2,
    limit: 1,
    offset: 0,
    items: [{ id: '00000000-0000-4000-8000-000000000002', metadata: {} }],
  });
  const second = await ownerHttp.get(`${path}?limit=1&offset=1`);
  expect(second.body).toMatchObject({
    total: 2,
    items: [{ id: '00000000-0000-4000-8000-000000000001', metadata: {} }],
  });
  expect(JSON.stringify(second.body)).not.toMatch(
    /PRIVATE|password|email|displayName|organizationId/,
  );
  expect(
    (await ownerHttp.get(`${path}?from=2026-01-02T00:00:00Z`)).body,
  ).toMatchObject({ total: 0, items: [] });
  for (const actor of [f.staff, f.contact]) {
    expect((await (await http(actor.grant.token)).get(path)).status).toBe(403);
  }
  expect(
    (
      await (
        await http(f.outsider.grant.token)
      ).get(`${path}?offset=1&action=client.created`)
    ).status,
  ).toBe(404);
  expect(
    (await ownerHttp.get(path.replace(f.org.id, f.foreign.id))).status,
  ).toBe(404);
  expect((await ownerHttp.get(`${path}?orderBy=email`)).status).toBe(422);
  for (const field of ['from', 'to']) {
    expect(
      (await ownerHttp.get(`${path}?${field}=0000-01-01T00:00:00Z`)).status,
    ).toBe(422);
    expect(
      (await ownerHttp.get(`${path}?${field}=0001-01-01T00:00:00Z`)).status,
    ).toBe(200);
    expect(
      (await ownerHttp.get(`${path}?${field}=9999-12-31T23:59:59.999Z`)).status,
    ).toBe(200);
  }
  await f.db.membership.update({
    where: { id: f.owner.member.id },
    data: { status: 'REVOKED' },
  });
  expect((await ownerHttp.get(path)).status).toBe(404);
});

it('keeps audit pages in one repeatable-read snapshot while concurrent events commit', async () => {
  const { readAuditPage } =
    await import('../../src/modules/audit/audit-reader.js');
  const f = await fixture();
  await f.db.$transaction(
    async (tx) => {
      const before = await readAuditPage(tx, f.org.id, {
        limit: 20,
        offset: 0,
      });
      expect(before.total).toBe(0);
      await f.db.auditEvent.create({
        data: {
          organizationId: f.org.id,
          actorType: 'SYSTEM',
          actorId: null,
          action: 'client.created',
          entityType: 'CLIENT',
          entityId: f.client.id,
          metadata: {},
        },
      });
      expect(
        await readAuditPage(tx, f.org.id, { limit: 20, offset: 0 }),
      ).toEqual(before);
    },
    { isolationLevel: 'RepeatableRead' },
  );
  expect(
    (
      await service().auditEvents(f.owner.auth, f.org.id, {
        limit: 20,
        offset: 0,
      })
    ).total,
  ).toBe(1);
});
