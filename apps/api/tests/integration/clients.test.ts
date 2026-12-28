import { createClientService } from '../../src/modules/clients/client-service.js';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { openTestPersistence, clearTestData } from '../support/postgres.js';
import { createApp } from '../../src/app.js';
import { requireActiveClient } from '../../src/modules/clients/client-store.js';
import { lockUsers } from '../../src/modules/auth/session-store.js';
import {
  lockOrganization,
  assertSession,
} from '../../src/modules/orgs/org-store.js';
import { resolveWorkspace } from '../../src/middleware/workspace-authorization.js';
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
  return createClientService(opened.persistence.client);
}
function app() {
  return createApp({
    clients: createClientService(opened.persistence.client),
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
    post: (path: string, body: object = {}) =>
      agent
        .post(path)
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
const path = (org: string) => `/api/v1/organizations/${org}/clients`;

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
it('persists create/edit metadata, clears nullable fields, and audits only real changes without detail snapshots', async () => {
  const f = await fixture();
  const api = await http(f.staff.grant.token);
  const created = await api.post(path(f.org.id), {
    businessName: '  Synthetic Customer ',
    referenceCode: 'SAME',
    contactEmail: ' CONTACT@EXAMPLE.TEST ',
    contactPhone: '+1 demo',
    internalNotes: 'PRIVATE_NOTES',
  });
  expect(created.status).toBe(201);
  const client = (created.body as { client: { id: string } }).client;
  const target = `${path(f.org.id)}/${client.id}`;
  expect((await api.get(target)).body).toMatchObject({
    client: {
      businessName: 'Synthetic Customer',
      referenceCode: 'SAME',
      contactEmail: 'contact@example.test',
      internalNotes: 'PRIVATE_NOTES',
    },
  });
  expect(
    (
      await api.patch(target, {
        referenceCode: null,
        contactEmail: '',
        businessName: 'Renamed',
      })
    ).status,
  ).toBe(200);
  expect((await api.patch(target, { businessName: 'Renamed' })).status).toBe(
    200,
  );
  const persisted = await f.db.client.findFirst({
    where: { id: client.id, organizationId: f.org.id },
  });
  expect(persisted).toMatchObject({
    businessName: 'Renamed',
    referenceCode: null,
    contactEmail: null,
    contactPhone: '+1 demo',
    internalNotes: 'PRIVATE_NOTES',
    archivedAt: null,
  });
  const events = await f.db.auditEvent.findMany({
    orderBy: { occurredAt: 'asc' },
  });
  expect(events).toHaveLength(2);
  expect(events[0]).toMatchObject({
    action: 'client.created',
    entityId: client.id,
    organizationId: f.org.id,
    actorId: f.staff.user.id,
    metadata: {},
  });
  expect(events[1]).toMatchObject({
    action: 'client.updated',
    metadata: {
      businessNameChanged: true,
      referenceCodeChanged: true,
      contactNameChanged: false,
      contactEmailChanged: true,
      contactPhoneChanged: false,
      internalNotesChanged: false,
    },
  });
  expect(JSON.stringify(events)).not.toMatch(
    /PRIVATE_NOTES|contact@example.test|Renamed|SAME/,
  );
  expect(await f.db.membership.count()).toBe(6);
  expect(
    (
      await api.post(path(f.org.id), {
        businessName: 'Duplicate metadata allowed',
        referenceCode: 'SAME',
        contactEmail: 'contact@example.test',
      })
    ).status,
  ).toBe(201);
});
it('enforces tenant and client scope on every endpoint and exact safe projections', async () => {
  const f = await fixture();
  for (const who of [f.owner, f.staff, f.contact, f.another, f.outsider]) {
    const api = await http(who.grant.token);
    const manager = who === f.owner || who === f.staff;
    const outsider = who === f.outsider;
    const target = `${path(f.org.id)}/${f.client.id}`;
    expect((await api.get(path(f.org.id))).status).toBe(
      outsider ? 404 : manager ? 200 : 403,
    );
    const detail = await api.get(target);
    expect(detail.status).toBe(manager || who === f.contact ? 200 : 404);
    if (who === f.contact)
      expect(detail.body).toEqual({
        client: { id: f.client.id, businessName: f.client.businessName },
      });
    if (manager)
      expect(detail.body).toMatchObject({
        client: { internalNotes: 'PRIVATE_NOTES' },
      });
    expect((await api.get(`${target}/contacts`)).status).toBe(
      outsider ? 404 : manager ? 200 : 403,
    );
    expect(
      (await api.post(path(f.org.id), { businessName: 'Demo' })).status,
    ).toBe(outsider ? 404 : manager ? 201 : 403);
    expect((await api.patch(target, { contactName: 'Demo' })).status).toBe(
      outsider ? 404 : manager ? 200 : 403,
    );
    for (const action of ['archive', 'reactivate'])
      expect((await api.post(`${target}/${action}`)).status).toBe(
        outsider ? 404 : manager ? 200 : 403,
      );
  }
  const foreignClient = await f.db.client.create({
    data: { organizationId: f.foreign.id, businessName: f.client.businessName },
  });
  const api = await http(f.owner.grant.token);
  const target = `${path(f.org.id)}/${foreignClient.id}`;
  for (const result of [
    await api.get(target),
    await api.get(`${target}/contacts`),
    await api.patch(target, { businessName: 'Wrong' }),
    await api.post(`${target}/archive`),
    await api.post(`${target}/reactivate`),
  ])
    expect(result.status).toBe(404);
  expect((await api.get(`${path(f.org.id)}/${randomUUID()}`)).status).toBe(404);
});
it('denies cross-client and cross-tenant search/write attempts and handles malformed IDs safely', async () => {
  const f = await fixture();
  const before = await f.db.client.findUniqueOrThrow({
    where: { id: f.client.id },
  });
  for (const who of [f.contact, f.another, f.outsider]) {
    const api = await http(who.grant.token);
    const expected = who === f.outsider ? 404 : 403;
    for (const query of [
      '?search=Synthetic',
      '?status=all&search=PRIVATE_NOTES',
    ]) {
      const result = await api.get(`${path(f.org.id)}${query}`);
      expect(result.status).toBe(expected);
      expect(JSON.stringify(result.body)).not.toContain('PRIVATE_NOTES');
    }
    expect(
      (
        await api.patch(`${path(f.org.id)}/${f.client.id}`, {
          internalNotes: 'ATTEMPTED_OVERWRITE',
        })
      ).status,
    ).toBe(expected);
  }
  const api = await http(f.owner.grant.token);
  for (const id of ['not-a-uuid', randomUUID()]) {
    const expected = id === 'not-a-uuid' ? 422 : 404;
    for (const result of [
      await api.get(`${path(f.org.id)}/${id}`),
      await api.patch(`${path(f.org.id)}/${id}`, { businessName: 'Wrong' }),
      await api.post(`${path(f.org.id)}/${id}/archive`),
    ]) {
      expect(result.status).toBe(expected);
      expect(JSON.stringify(result.body)).not.toMatch(
        /Prisma|SELECT|passwordHash|PRIVATE_NOTES/,
      );
    }
  }
  expect(
    await f.db.client.findUniqueOrThrow({ where: { id: f.client.id } }),
  ).toEqual(before);
});
it('searches literal substrings and pages deterministically with matching tenant-scoped counts and archive filters', async () => {
  const f = await fixture();
  await f.db.client.createMany({
    data: [
      {
        organizationId: f.org.id,
        businessName: 'Percent%_\\Demo',
        referenceCode: 'Ref-A',
      },
      { organizationId: f.org.id, businessName: 'PercentXXDemo' },
      { organizationId: f.foreign.id, businessName: 'Percent%_\\Demo' },
      {
        organizationId: f.org.id,
        businessName: 'Archived',
        archivedAt: new Date(),
      },
    ],
  });
  const api = await http(f.owner.grant.token);
  for (const search of ['%_', '\\', 'ref-a', 'PERCENT%']) {
    const result = await api.get(
      `${path(f.org.id)}?search=${encodeURIComponent(search)}`,
    );
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ total: 1, limit: 20, offset: 0 });
    expect(
      (result.body as { items: { businessName: string }[] }).items[0]
        ?.businessName,
    ).toBe('Percent%_\\Demo');
  }
  expect(
    (
      await api.get(
        `${path(f.org.id)}?search=${encodeURIComponent("' OR 1=1 --")}`,
      )
    ).body,
  ).toMatchObject({ items: [], total: 0 });
  expect(
    (await api.get(`${path(f.org.id)}?status=archived`)).body,
  ).toMatchObject({ total: 1 });
  expect((await api.get(`${path(f.org.id)}?status=all`)).body).toMatchObject({
    total: 5,
  });
  expect((await api.get(path(f.org.id))).body).toMatchObject({ total: 4 });
  const expected = await f.db.client.findMany({
    where: { organizationId: f.org.id, archivedAt: null },
    orderBy: [{ businessName: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  const ids: string[] = [];
  for (let offset = 0; offset < 4; offset++) {
    const result = await api.get(`${path(f.org.id)}?limit=1&offset=${offset}`);
    expect(result.body).toMatchObject({ total: 4, limit: 1, offset });
    ids.push(
      ...(result.body as { items: { id: string }[] }).items.map((x) => x.id),
    );
  }
  expect(ids).toEqual(expected.map((x) => x.id));
});
it('lists only client-scoped contact memberships including archived history without granting contact directory access', async () => {
  const f = await fixture();
  const second = await f.actor('CLIENT', f.org.id, f.client.id);
  await f.db.membership.update({
    where: { id: second.member.id },
    data: { status: 'REVOKED' },
  });
  const disabled = await f.actor('CLIENT', f.org.id, f.client.id);
  await f.db.user.update({
    where: { id: disabled.user.id },
    data: { status: 'DISABLED' },
  });
  await service().setArchived(f.staff.auth, f.org.id, f.client.id, true);
  const api = await http(f.staff.grant.token);
  const target = `${path(f.org.id)}/${f.client.id}/contacts`;
  expect((await api.get(target)).body).toMatchObject({
    total: 2,
    limit: 20,
    offset: 0,
  });
  const result = await api.get(`${target}?status=all&limit=1`);
  expect(result.body).toMatchObject({ total: 3, limit: 1 });
  const item = (result.body as { items: Record<string, unknown>[] }).items[0]!;
  expect(Object.keys(item).sort()).toEqual([
    'createdAt',
    'id',
    'status',
    'user',
  ]);
  expect(Object.keys(item.user as object).sort()).toEqual([
    'displayName',
    'email',
    'id',
  ]);
  expect((await api.get(`${target}?status=REVOKED`)).body).toMatchObject({
    total: 1,
    items: [{ id: second.member.id }],
  });
  expect((await api.get(`${target}?status=all&offset=3`)).body).toMatchObject({
    total: 3,
    items: [],
  });
  expect(JSON.stringify(result.body)).not.toMatch(
    /PRIVATE_NOTES|passwordHash|tokenHash/,
  );
});
it('archives without changing memberships/history, disables contact access/discovery and restores only eligible contacts', async () => {
  const f = await fixture();
  const second = await f.actor('CLIENT', f.org.id, f.client.id);
  const disabled = await f.actor('CLIENT', f.org.id, f.client.id);
  await f.db.user.update({
    where: { id: disabled.user.id },
    data: { status: 'DISABLED' },
  });
  await f.db.membership.create({
    data: {
      userId: f.contact.user.id,
      organizationId: f.foreign.id,
      role: 'STAFF',
    },
  });
  const api = await http(f.staff.grant.token);
  const contact = await http(f.contact.grant.token);
  const target = `${path(f.org.id)}/${f.client.id}`;
  const archived = await api.post(`${target}/archive`);
  expect(archived.status).toBe(200);
  const repeated = await api.post(`${target}/archive`);
  expect(repeated.body).toEqual(archived.body);
  expect((await contact.get(target)).status).toBe(404);
  expect((await contact.get('/api/v1/auth/me')).body).toMatchObject({
    workspaces: [{ organization: { id: f.foreign.id } }],
  });
  expect(
    (await contact.get(`/api/v1/organizations/${f.foreign.id}`)).status,
  ).toBe(200);
  expect(
    (await api.patch(target, { internalNotes: 'Archived staff maintenance' }))
      .status,
  ).toBe(200);
  expect(
    (
      await api.revoke(
        `/api/v1/organizations/${f.org.id}/members/${second.member.id}`,
      )
    ).status,
  ).toBe(204);
  expect((await api.post(`${target}/reactivate`)).status).toBe(200);
  expect((await api.post(`${target}/reactivate`)).status).toBe(200);
  expect((await contact.get(target)).body).toEqual({
    client: { id: f.client.id, businessName: f.client.businessName },
  });
  expect((await (await http(second.grant.token)).get(target)).status).toBe(404);
  expect(
    (
      await request(app())
        .get(target)
        .set('Cookie', `dcs_session=${disabled.grant.token}`)
    ).status,
  ).toBe(401);
  expect(await f.db.client.count()).toBe(2);
  expect(await f.db.session.count()).toBe(7);
  expect(
    await f.db.auditEvent.count({ where: { action: 'client.archived' } }),
  ).toBe(1);
  expect(
    await f.db.auditEvent.count({ where: { action: 'client.reactivated' } }),
  ).toBe(1);
});
it('rolls every client mutation back when auditing fails and returns only safe errors', async () => {
  const f = await fixture();
  const api = await http(f.owner.grant.token);
  const target = `${path(f.org.id)}/${f.client.id}`;
  await pool.query(
    "CREATE FUNCTION issue32_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'PRIVATE_SYNTHETIC_ERROR'; END $$",
  );
  try {
    await pool.query(
      'CREATE TRIGGER issue32_failure BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION issue32_fail()',
    );
    for (const result of [
      await api.post(path(f.org.id), { businessName: 'Rollback' }),
      await api.patch(target, { businessName: 'Rollback' }),
      await api.post(`${target}/archive`),
    ]) {
      expect(result.status).toBe(500);
      expect(JSON.stringify(result.body)).not.toMatch(
        /PRIVATE_SYNTHETIC_ERROR|audit_events|INSERT/,
      );
    }
    expect(await f.db.client.count()).toBe(2);
    expect(
      await f.db.client.findUnique({ where: { id: f.client.id } }),
    ).toMatchObject({ businessName: f.client.businessName, archivedAt: null });
    const at = new Date();
    await f.db.client.update({
      where: { id: f.client.id },
      data: { archivedAt: at },
    });
    expect((await api.post(`${target}/reactivate`)).status).toBe(500);
    expect(
      await f.db.client.findUnique({ where: { id: f.client.id } }),
    ).toMatchObject({ archivedAt: at });
    expect(await f.db.auditEvent.count()).toBe(0);
  } finally {
    await pool.query('DROP TRIGGER IF EXISTS issue32_failure ON audit_events');
    await pool.query('DROP FUNCTION issue32_fail()');
  }
});

// Simulated staff invitation producer: workspace access survives archive, so the
// active-client helper must independently reject the target after waiting.
async function activeMutation(f: Awaited<ReturnType<typeof fixture>>) {
  return f.db.$transaction(async (tx) => {
    await lockUsers(tx, [f.staff.user.id]);
    await lockOrganization(tx, f.org.id);
    await assertSession(tx, f.staff.auth);
    const scope = await resolveWorkspace(tx, f.staff.user.id, f.org.id);
    if (scope.role !== 'STAFF') throw new Error('Invalid synthetic role');
    await requireActiveClient(tx, scope, f.client.id);
    await tx.client.updateMany({
      where: { organizationId: scope.organizationId, id: f.client.id },
      data: { contactName: 'Synthetic producer committed' },
    });
  });
}
it.each(['archive-first', 'activity-first'] as const)(
  'serializes archive versus active-client state mutation: %s',
  async (order) => {
    const f = await fixture();
    const hold = await blocker();
    let outcomes: Promise<PromiseSettledResult<unknown>[]> | undefined;
    try {
      await hold.connection.query(
        'SELECT id FROM organizations WHERE id=$1 FOR UPDATE',
        [f.org.id],
      );
      const first =
        order === 'archive-first'
          ? service().setArchived(f.owner.auth, f.org.id, f.client.id, true)
          : activeMutation(f);
      outcomes = Promise.allSettled([first]);
      await waitForBlocked(hold.pid);
      const second =
        order === 'archive-first'
          ? activeMutation(f)
          : service().setArchived(f.owner.auth, f.org.id, f.client.id, true);
      outcomes = Promise.allSettled([first, second]);
      await waitForBlocked(hold.pid, 2);
      await hold.connection.query('COMMIT');
      const results = await outcomes;
      expect(results[0]?.status).toBe('fulfilled');
      expect(results[1]?.status).toBe(
        order === 'archive-first' ? 'rejected' : 'fulfilled',
      );
      if (order === 'archive-first')
        expect(results[1]).toMatchObject({ reason: { message: 'NOT_FOUND' } });
    } finally {
      await hold.connection.query('ROLLBACK');
      hold.connection.release();
      if (outcomes) await outcomes;
    }
    expect(
      await f.db.client.findUnique({ where: { id: f.client.id } }),
    ).toMatchObject({
      contactName:
        order === 'archive-first' ? null : 'Synthetic producer committed',
      archivedAt: expect.any(Date) as Date,
    });
    expect(
      await f.db.auditEvent.count({ where: { action: 'client.archived' } }),
    ).toBe(1);
    await expect(
      f.db.$transaction((tx) =>
        requireActiveClient(tx, { organizationId: f.org.id }, f.client.id),
      ),
    ).rejects.toThrow('NOT_FOUND');
    await expect(
      f.db.$transaction((tx) =>
        requireActiveClient(tx, { organizationId: f.foreign.id }, f.client.id),
      ),
    ).rejects.toThrow('NOT_FOUND');
  },
);
it('serializes duplicate archive/reactivation and archive versus administrative edit', async () => {
  const f = await fixture();
  for (const archived of [true, false]) {
    const hold = await blocker();
    let outcomes: Promise<PromiseSettledResult<unknown>[]> | undefined;
    try {
      await hold.connection.query(
        'SELECT id FROM organizations WHERE id=$1 FOR UPDATE',
        [f.org.id],
      );
      outcomes = Promise.allSettled([
        service().setArchived(f.owner.auth, f.org.id, f.client.id, archived),
        service().setArchived(f.staff.auth, f.org.id, f.client.id, archived),
      ]);
      await waitForBlocked(hold.pid, 2);
      await hold.connection.query('COMMIT');
      expect((await outcomes).map((r) => r.status)).toEqual([
        'fulfilled',
        'fulfilled',
      ]);
    } finally {
      await hold.connection.query('ROLLBACK');
      hold.connection.release();
      if (outcomes) await outcomes;
    }
  }
  expect(await f.db.auditEvent.count()).toBe(2);
  const hold = await blocker();
  let outcomes: Promise<PromiseSettledResult<unknown>[]> | undefined;
  try {
    await hold.connection.query(
      'SELECT id FROM organizations WHERE id=$1 FOR UPDATE',
      [f.org.id],
    );
    const archive = service().setArchived(
      f.owner.auth,
      f.org.id,
      f.client.id,
      true,
    );
    outcomes = Promise.allSettled([archive]);
    await waitForBlocked(hold.pid);
    outcomes = Promise.allSettled([
      archive,
      service().edit(f.staff.auth, f.org.id, f.client.id, {
        businessName: 'Edited',
      }),
    ]);
    await waitForBlocked(hold.pid, 2);
    await hold.connection.query('COMMIT');
    expect((await outcomes).every((r) => r.status === 'fulfilled')).toBe(true);
  } finally {
    await hold.connection.query('ROLLBACK');
    hold.connection.release();
    if (outcomes) await outcomes;
  }
  expect(
    await f.db.client.findUnique({ where: { id: f.client.id } }),
  ).toMatchObject({
    businessName: 'Edited',
    archivedAt: expect.any(Date) as Date,
  });
});
it.each(['membership', 'revoked', 'expired', 'disabled'] as const)(
  'rechecks %s after client mutation waits',
  async (state) => {
    const f = await fixture();
    const hold = await blocker();
    let outcomes: Promise<PromiseSettledResult<unknown>[]> | undefined;
    try {
      await hold.connection.query(
        'SELECT id FROM users WHERE id=$1 FOR UPDATE',
        [f.staff.user.id],
      );
      await hold.connection.query(
        'SELECT id FROM organizations WHERE id=$1 FOR UPDATE',
        [f.org.id],
      );
      outcomes = Promise.allSettled([
        service().edit(f.staff.auth, f.org.id, f.client.id, {
          businessName: 'Must not persist',
        }),
      ]);
      await waitForBlocked(hold.pid);
      if (state === 'membership')
        await hold.connection.query(
          "UPDATE memberships SET status='REVOKED' WHERE id=$1",
          [f.staff.member.id],
        );
      else if (state === 'disabled')
        await hold.connection.query(
          "UPDATE users SET status='DISABLED' WHERE id=$1",
          [f.staff.user.id],
        );
      else if (state === 'revoked')
        await hold.connection.query(
          'UPDATE sessions SET revoked_at=now() WHERE id=$1',
          [f.staff.auth.id],
        );
      else
        await hold.connection.query(
          "UPDATE sessions SET created_at=now() - interval '2 days', expires_at=now() - interval '1 day' WHERE id=$1",
          [f.staff.auth.id],
        );
      await hold.connection.query('COMMIT');
      expect((await outcomes)[0]).toMatchObject({
        status: 'rejected',
        reason: {
          message: state === 'membership' ? 'NOT_FOUND' : 'UNAUTHENTICATED',
        },
      });
    } finally {
      await hold.connection.query('ROLLBACK');
      hold.connection.release();
      if (outcomes) await outcomes;
    }
    expect(
      await f.db.client.findUnique({ where: { id: f.client.id } }),
    ).toMatchObject({ businessName: f.client.businessName });
    expect(await f.db.auditEvent.count()).toBe(0);
  },
);
