import { createTemplateService } from '../../src/modules/templates/template-service.js';
import { requireActiveTemplate } from '../../src/modules/templates/template-store.js';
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
const path = (org: string) => `/api/v1/organizations/${org}/templates`;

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
const definition = {
  name: 'Synthetic Monthly',
  description: 'PRIVATE_DESCRIPTION',
  items: [
    { label: 'Bank', instructions: 'PRIVATE_INSTRUCTIONS' },
    { label: 'Receipts' },
  ],
};
const query = { search: '', status: 'active' as const, limit: 20, offset: 0 };
async function template(f: Awaited<ReturnType<typeof fixture>>) {
  return (await service().create(f.owner.auth, f.org.id, definition)).template;
}
it('creates, reorders, adds/removes definitions atomically and returns refreshable stale state', async () => {
  const f = await fixture();
  const api = await http(f.staff.grant.token);
  const created = await api.post(path(f.org.id), {
    ...definition,
    name: ' Synthetic Monthly ',
  });
  expect(created.status).toBe(201);
  const before = (created.body as { template: { id: string } }).template;
  const target = `${path(f.org.id)}/${before.id}`;
  const edited = await api.patch(target, {
    expectedRevision: 1,
    name: 'Edited',
    description: '',
    items: [
      { label: 'Receipts' },
      { label: 'Payroll', instructions: 'Synthetic' },
      { label: 'Bank' },
    ],
  });
  expect(edited.status).toBe(200);
  expect(edited.body).toMatchObject({
    template: {
      revision: 2,
      name: 'Edited',
      description: null,
      items: [
        { label: 'Receipts', order: 0 },
        { label: 'Payroll', order: 1 },
        { label: 'Bank', order: 2 },
      ],
    },
  });
  expect(
    (
      await api.patch(target, {
        expectedRevision: 1,
        items: [{ label: 'Stale' }],
      })
    ).status,
  ).toBe(409);
  expect((await api.get(target)).body).toEqual(edited.body);
  expect(
    (
      await api.patch(target, {
        expectedRevision: 2,
        items: [{ label: 'Only' }],
      })
    ).status,
  ).toBe(200);
  const events = await f.db.auditEvent.findMany({
    where: { entityId: before.id },
    orderBy: { occurredAt: 'asc' },
  });
  expect(events.map((e) => e.action)).toEqual([
    'template.created',
    'template.updated',
    'template.updated',
  ]);
  expect(events.every((e) => JSON.stringify(e.metadata) === '{}')).toBe(true);
});
it('lists only scoped summaries with literal search, archive filters and deterministic pagination', async () => {
  const f = await fixture();
  const first = await template(f);
  const second = (await service().create(f.owner.auth, f.org.id, definition))
    .template;
  await service().create(f.outsider.auth, f.foreign.id, definition);
  const special = (
    await service().create(f.staff.auth, f.org.id, {
      ...definition,
      name: '100%_\\ synthetic',
    })
  ).template;
  for (const search of ['%', '_', '\\'])
    expect(
      (
        await service().list(f.staff.auth, f.org.id, { ...query, search })
      ).items.map((t) => t.id),
    ).toEqual([special.id]);
  const page = await service().list(f.owner.auth, f.org.id, {
    ...query,
    search: 'monthly',
    limit: 1,
  });
  expect(page.total).toBe(2);
  expect(page.items[0]!.id).toBe([first.id, second.id].sort()[0]);
  expect(page.items[0]).not.toHaveProperty('items');
  expect(page.items[0]).not.toHaveProperty('organizationId');
  expect(
    (
      await service().list(f.owner.auth, f.org.id, {
        ...query,
        search: 'MONTHLY',
        offset: 1,
      })
    ).items[0]!.id,
  ).toBe([first.id, second.id].sort()[1]);
  await service().archive(f.staff.auth, f.org.id, first.id);
  expect((await service().list(f.owner.auth, f.org.id, query)).total).toBe(2);
  expect(
    (
      await service().list(f.owner.auth, f.org.id, {
        ...query,
        status: 'archived',
      })
    ).items.map((t) => t.id),
  ).toEqual([first.id]);
  expect(
    (await service().list(f.owner.auth, f.org.id, { ...query, status: 'all' }))
      .total,
  ).toBe(3);
});
it('archives once, remains readable, blocks edits and new snapshots without deleting items', async () => {
  const f = await fixture();
  const before = await template(f);
  const archived = await service().archive(f.staff.auth, f.org.id, before.id);
  expect(archived.template.revision).toBe(2);
  expect(archived.template.items).toEqual(before.items);
  expect(await service().archive(f.owner.auth, f.org.id, before.id)).toEqual(
    archived,
  );
  expect(await service().details(f.staff.auth, f.org.id, before.id)).toEqual(
    archived,
  );
  await expect(
    service().edit(f.owner.auth, f.org.id, before.id, {
      expectedRevision: 2,
      name: 'Invalid',
    }),
  ).rejects.toMatchObject({ code: 'TEMPLATE_CONFLICT' });
  await expect(
    f.db.$transaction((tx) => requireActiveTemplate(tx, f.org.id, before.id)),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect(
    await f.db.auditEvent.count({
      where: { entityId: before.id, action: 'template.archived' },
    }),
  ).toBe(1);
});
it('denies client roles, cross-tenant and unknown IDs, revoked memberships/sessions and disabled users', async () => {
  const f = await fixture();
  const before = await template(f);
  for (const actor of [f.contact, f.outsider]) {
    const api = await http(actor.grant.token);
    const base = path(f.org.id);
    const target = `${base}/${before.id}`;
    const status = actor === f.contact ? 403 : 404;
    for (const response of [
      await api.get(base),
      await api.get(`${base}?search=Synthetic&status=all`),
      await api.get(target),
      await api.post(base, definition),
      await api.patch(target, { expectedRevision: 1, name: 'Invalid' }),
      await api.post(`${target}/archive`),
    ])
      expect(response.status).toBe(status);
  }
  const api = await http(f.staff.grant.token);
  for (const id of [
    randomUUID(),
    (await service().create(f.outsider.auth, f.foreign.id, definition)).template
      .id,
  ]) {
    const target = `${path(f.org.id)}/${id}`;
    expect((await api.get(target)).status).toBe(404);
    expect(
      (await api.patch(target, { expectedRevision: 1, name: 'Invalid' }))
        .status,
    ).toBe(404);
    expect((await api.post(`${target}/archive`)).status).toBe(404);
  }
  await f.db.membership.update({
    where: { id: f.staff.member.id },
    data: { status: 'REVOKED' },
  });
  expect((await api.get(path(f.org.id))).status).toBe(404);
  expect((await api.post(path(f.org.id), definition)).status).toBe(404);
  await f.db.session.update({
    where: { id: f.staff.auth.id },
    data: { revokedAt: new Date() },
  });
  expect((await api.get(path(f.org.id))).status).toBe(401);
  await f.db.user.update({
    where: { id: f.owner.user.id },
    data: { status: 'DISABLED' },
  });
  await expect(
    service().details(f.owner.auth, f.org.id, before.id),
  ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
});
it('guards transport, identifiers, query keys, payloads, Origin and CSRF on every mutation', async () => {
  const f = await fixture();
  const before = await template(f);
  const api = await http(f.owner.grant.token);
  const base = path(f.org.id);
  const target = `${base}/${before.id}`;
  expect((await request(app()).get(base)).status).toBe(401);
  for (const [method, url, body] of [
    ['post', base, definition],
    ['patch', target, { expectedRevision: 1, name: 'Invalid' }],
    ['post', `${target}/archive`, {}],
  ] as const) {
    const rawAgent = request.agent(app());
    const cookie = `dcs_session=${f.owner.grant.token}`;
    const boot = await rawAgent.get('/api/v1/auth/csrf').set('Cookie', cookie);
    const proof = (boot.body as { csrfToken: string }).csrfToken;
    expect(
      (
        await rawAgent[method](url)
          .set('Cookie', cookie)
          .set('Origin', 'https://foreign.test')
          .set('X-CSRF-Token', proof)
          .send(body)
      ).status,
    ).toBe(403);
    for (const origin of [undefined, 'https://foreign.test']) {
      const raw = request(app());
      let call = raw[method](url).set(
        'Cookie',
        `dcs_session=${f.owner.grant.token}`,
      );
      if (origin) call = call.set('Origin', origin);
      expect((await call.send(body)).status).toBe(403);
    }
  }
  for (const url of [
    `${base}/bad-id`,
    `${base}?limit=101`,
    `${base}?search=a&search=b`,
    `${base}?status=bad`,
    '/api/v1/organizations/bad/templates',
  ])
    expect((await api.get(url)).status).toBe(422);
  expect(
    (await api.post(base, { ...definition, organizationId: f.foreign.id }))
      .status,
  ).toBe(422);
  expect(
    (await api.post(`${target}/archive`, { archivedAt: null })).status,
  ).toBe(422);
  expect((await api.patch(target, { name: 'No revision' })).status).toBe(422);
  expect(
    (
      await api.post(base, {
        ...definition,
        items: [{ label: 'a' }, { label: ' A ' }],
      })
    ).status,
  ).toBe(422);
  expect((await api.get(`${base}/unknown/subroute`)).status).toBe(404);
  expect(
    (await f.db.template.findUniqueOrThrow({ where: { id: before.id } }))
      .revision,
  ).toBe(1);
});
it('accepts 100 bounded item definitions beyond the general 16 KiB body limit', async () => {
  const f = await fixture();
  const api = await http(f.owner.grant.token);
  expect(
    (
      await api.post(path(f.org.id), {
        ...definition,
        items: Array.from({ length: 100 }, (_, i) => ({
          label: `Synthetic ${i}`,
          instructions: '界'.repeat(4000),
        })),
      })
    ).status,
  ).toBe(201);
});
it('rolls back create, edit replacement and archive together with their audit events', async () => {
  const f = await fixture();
  const before = await template(f);
  await pool.query(
    `CREATE FUNCTION fail_template_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action LIKE 'template.%' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$`,
  );
  await pool.query(
    'CREATE TRIGGER fail_template_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION fail_template_audit()',
  );
  try {
    await expect(
      service().create(f.owner.auth, f.org.id, definition),
    ).rejects.toThrow();
    await expect(
      service().edit(f.staff.auth, f.org.id, before.id, {
        expectedRevision: 1,
        items: [{ label: 'Replacement' }],
      }),
    ).rejects.toThrow();
    await expect(
      service().archive(f.staff.auth, f.org.id, before.id),
    ).rejects.toThrow();
    expect(
      (await service().details(f.owner.auth, f.org.id, before.id)).template,
    ).toEqual(before);
    expect(await f.db.template.count()).toBe(1);
    expect(
      await f.db.auditEvent.count({ where: { entityId: before.id } }),
    ).toBe(1);
  } finally {
    await pool.query('DROP TRIGGER fail_template_audit ON audit_events');
    await pool.query('DROP FUNCTION fail_template_audit()');
  }
  // A business failure after audit insertion must also roll the event back.
  await expect(
    f.db.$transaction(async (tx) => {
      const { writeAuditEvents } =
        await import('../../src/modules/audit/audit-writer.js');
      await writeAuditEvents(tx, [
        {
          organizationId: f.org.id,
          actorType: 'USER',
          actorId: f.owner.user.id,
          action: 'template.updated',
          entityType: 'TEMPLATE',
          entityId: before.id,
          metadata: {},
        },
      ]);
      throw new Error('Synthetic business failure');
    }),
  ).rejects.toThrow('Synthetic business failure');
  expect(await f.db.auditEvent.count({ where: { entityId: before.id } })).toBe(
    1,
  );
});
it('allows only one concurrent edit for a revision', async () => {
  const f = await fixture();
  const before = await template(f);
  const results = await Promise.allSettled(
    [f.owner, f.staff].map((actor) =>
      service().edit(actor.auth, f.org.id, before.id, {
        expectedRevision: 1,
        items: [{ label: actor.user.id }],
      }),
    ),
  );
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((r) => r.status === 'rejected')).toMatchObject({
    reason: { code: 'TEMPLATE_CONFLICT' },
  });
  const stored = (await service().details(f.owner.auth, f.org.id, before.id))
    .template;
  expect(stored.revision).toBe(2);
  expect(stored.items).toHaveLength(1);
  expect(
    await f.db.auditEvent.count({
      where: { entityId: before.id, action: 'template.updated' },
    }),
  ).toBe(1);
});
it('serializes a future snapshot reader against replacement and archive using the template lock', async () => {
  const f = await fixture();
  const before = await template(f);
  for (const action of ['edit', 'archive'] as const) {
    const held = await blocker();
    let operation: Promise<unknown> | undefined;
    try {
      await held.connection.query(
        'SELECT id FROM templates WHERE organization_id=$1 AND id=$2 FOR UPDATE',
        [f.org.id, before.id],
      );
      operation =
        action === 'edit'
          ? service().edit(f.staff.auth, f.org.id, before.id, {
              expectedRevision: 1,
              items: [{ label: 'New snapshot' }],
            })
          : service().archive(f.staff.auth, f.org.id, before.id);
      await waitForBlocked(held.pid);
      const observed = await held.connection.query<{ label: string }>(
        'SELECT label FROM template_items WHERE organization_id=$1 AND template_id=$2 ORDER BY "order"',
        [f.org.id, before.id],
      );
      expect(observed.rows.map((row) => row.label)).toEqual(
        action === 'edit' ? ['Bank', 'Receipts'] : ['New snapshot'],
      );
      await held.connection.query('COMMIT');
      await operation;
    } finally {
      await held.connection.query('ROLLBACK');
      held.connection.release();
      await operation;
    }
  }
});
it('rechecks membership and session after waiting for authorization locks', async () => {
  const f = await fixture();
  const before = await template(f);
  for (const revoke of ['membership', 'session'] as const) {
    const actor = await f.actor('STAFF');
    const held = await blocker();
    let operation: Promise<unknown> | undefined;
    try {
      await held.connection.query(
        'SELECT id FROM users WHERE id=$1 FOR UPDATE',
        [actor.user.id],
      );
      operation = service().edit(actor.auth, f.org.id, before.id, {
        expectedRevision: 1,
        name: 'Invalid',
      });
      const outcome = operation.then(
        () => 'success',
        (error: unknown) => (error as { code: string }).code,
      );
      await waitForBlocked(held.pid);
      if (revoke === 'membership')
        await held.connection.query(
          "UPDATE memberships SET status='REVOKED' WHERE id=$1",
          [actor.member.id],
        );
      else
        await held.connection.query(
          'UPDATE sessions SET revoked_at=now() WHERE id=$1',
          [actor.auth.id],
        );
      await held.connection.query('COMMIT');
      expect(await outcome).toBe(
        revoke === 'membership' ? 'NOT_FOUND' : 'UNAUTHENTICATED',
      );
    } finally {
      await held.connection.query('ROLLBACK');
      held.connection.release();
      await operation?.catch(() => {});
    }
  }
  expect(
    (await service().details(f.owner.auth, f.org.id, before.id)).template,
  ).toEqual(before);
});
it('rejects unsupported media, malformed JSON and oversized template bodies with safe errors', async () => {
  const f = await fixture();
  const instance = app();
  const agent = request.agent(instance);
  const cookie = `dcs_session=${f.owner.grant.token}`;
  const boot = await agent.get('/api/v1/auth/csrf').set('Cookie', cookie);
  const proof = (boot.body as { csrfToken: string }).csrfToken;
  const post = () =>
    agent
      .post(path(f.org.id))
      .set('Cookie', cookie)
      .set('Origin', opened.config.appOrigin)
      .set('X-CSRF-Token', proof);
  for (const [response, code, status] of [
    [
      await post().type('text').send('Synthetic'),
      'UNSUPPORTED_MEDIA_TYPE',
      415,
    ],
    [await post().type('json').send('{'), 'BAD_JSON', 400],
    [
      await post().send({ name: 'x'.repeat(2 * 1024 * 1024) }),
      'BODY_TOO_LARGE',
      413,
    ],
  ] as const) {
    expect(response.status).toBe(status);
    expect(response.body).toMatchObject({
      error: { code },
    });
    expect(
      typeof (response.body as { error: { requestId: string } }).error
        .requestId,
    ).toBe('string');
    expect(response.headers['cache-control']).toBe('no-store');
  }
  expect(await f.db.template.count()).toBe(0);
});
it('serializes edit versus archive and prevents further replacement after archive', async () => {
  const f = await fixture();
  const before = await template(f);
  const results = await Promise.allSettled([
    service().edit(f.staff.auth, f.org.id, before.id, {
      expectedRevision: 1,
      items: [{ label: 'Edited first' }],
    }),
    service().archive(f.owner.auth, f.org.id, before.id),
  ]);
  expect(results[1].status).toBe('fulfilled');
  const stored = (await service().details(f.owner.auth, f.org.id, before.id))
    .template;
  expect(stored.archivedAt).not.toBeNull();
  const editedFirst = results[0].status === 'fulfilled';
  expect(stored.revision).toBe(editedFirst ? 3 : 2);
  expect(stored.items.map((item) => item.label)).toEqual(
    editedFirst ? ['Edited first'] : ['Bank', 'Receipts'],
  );
  if (!editedFirst)
    expect(results[0]).toMatchObject({ reason: { code: 'TEMPLATE_CONFLICT' } });
});
it('rejects missing, invalid and session-mismatched CSRF tokens with the correct Origin', async () => {
  const f = await fixture();
  const before = await template(f);
  const instance = app();
  const agent = request.agent(instance);
  const cookie = `dcs_session=${f.owner.grant.token}`;
  const boot = await agent.get('/api/v1/auth/csrf').set('Cookie', cookie);
  const proof = (boot.body as { csrfToken: string }).csrfToken;
  const otherAgent = request.agent(instance);
  const otherBoot = await otherAgent
    .get('/api/v1/auth/csrf')
    .set('Cookie', `dcs_session=${f.staff.grant.token}`);
  const otherProof = (otherBoot.body as { csrfToken: string }).csrfToken;
  const base = path(f.org.id);
  for (const [method, url, body] of [
    ['post', base, definition],
    [
      'patch',
      `${base}/${before.id}`,
      { expectedRevision: 1, items: [{ label: 'Invalid replacement' }] },
    ],
    ['post', `${base}/${before.id}/archive`, {}],
  ] as const) {
    for (const token of [undefined, 'invalid', otherProof]) {
      // Replay the other session's matching CSRF cookie/header pair against the owner session.
      const csrfAgent = token === otherProof ? otherAgent : agent;
      let call = csrfAgent[method](url)
        .set('Cookie', cookie)
        .set('Origin', opened.config.appOrigin);
      if (token) call = call.set('X-CSRF-Token', token);
      const denied = await call.send(body);
      expect(denied.status).toBe(403);
      expect(denied.body).toMatchObject({ error: { code: 'CSRF_INVALID' } });
      expect(
        (await service().details(f.owner.auth, f.org.id, before.id)).template,
      ).toEqual(before);
      expect(await f.db.template.count()).toBe(1);
      expect(
        await f.db.auditEvent.count({ where: { entityId: before.id } }),
      ).toBe(1);
    }
  }
  // The same session, cookie jar, Origin and payload succeed with the matching proof.
  expect(
    (
      await agent
        .patch(`${base}/${before.id}`)
        .set('Cookie', cookie)
        .set('Origin', opened.config.appOrigin)
        .set('X-CSRF-Token', proof)
        .send({ expectedRevision: 1, name: 'Authorized edit' })
    ).status,
  ).toBe(200);
});
it('reserves archival capacity at revision exhaustion and returns controlled conflicts without partial writes', async () => {
  const f = await fixture();
  const before = await template(f);
  await f.db.template.update({
    where: { id: before.id },
    data: { revision: 2147483645 },
  });
  const api = await http(f.owner.grant.token);
  const target = `${path(f.org.id)}/${before.id}`;
  expect(
    (
      await api.patch(target, {
        expectedRevision: 2147483645,
        name: 'Final edit',
      })
    ).status,
  ).toBe(200);
  const final = (await service().details(f.owner.auth, f.org.id, before.id))
    .template;
  expect(final.revision).toBe(2147483646);
  const denied = await api.patch(target, {
    expectedRevision: 2147483646,
    items: [{ label: 'Must not replace' }],
  });
  expect(denied.status).toBe(409);
  expect(denied.body).toMatchObject({ error: { code: 'TEMPLATE_CONFLICT' } });
  expect(
    (await service().details(f.owner.auth, f.org.id, before.id)).template,
  ).toEqual(final);
  const archived = await service().archive(f.owner.auth, f.org.id, before.id);
  expect(archived.template.revision).toBe(2147483647);
  expect(archived.template.archivedAt).not.toBeNull();
  expect(await service().archive(f.owner.auth, f.org.id, before.id)).toEqual(
    archived,
  );
  expect(await f.db.auditEvent.count({ where: { entityId: before.id } })).toBe(
    3,
  );
  // Safely handle an existing/imported active record whose integer revision is exhausted.
  const exhausted = await template(f);
  await f.db.template.update({
    where: { id: exhausted.id },
    data: { revision: 2147483647 },
  });
  const archiveDenied = await api.post(
    `${path(f.org.id)}/${exhausted.id}/archive`,
  );
  expect(archiveDenied.status).toBe(409);
  expect(archiveDenied.body).toMatchObject({
    error: { code: 'TEMPLATE_CONFLICT' },
  });
  expect(
    (await service().details(f.owner.auth, f.org.id, exhausted.id)).template,
  ).toMatchObject({
    revision: 2147483647,
    archivedAt: null,
    items: exhausted.items,
  });
  expect(
    await f.db.auditEvent.count({ where: { entityId: exhausted.id } }),
  ).toBe(1);
});
it('waits inside the active-template helper for complete committed replacement or archival', async () => {
  const f = await fixture();
  const before = await template(f);
  for (const action of ['edit', 'archive'] as const) {
    const held = await blocker();
    let reader: ReturnType<typeof requireActiveTemplate> | undefined;
    try {
      // Model a producer holding the template row while its transaction changes definitions.
      await held.connection.query(
        'SELECT id FROM templates WHERE organization_id=$1 AND id=$2 FOR UPDATE',
        [f.org.id, before.id],
      );
      if (action === 'edit') {
        await held.connection.query(
          'DELETE FROM template_items WHERE organization_id=$1 AND template_id=$2',
          [f.org.id, before.id],
        );
        await held.connection.query(
          'INSERT INTO template_items (organization_id, template_id, label, instructions, "order") VALUES ($1,$2,$3,$4,0), ($1,$2,$5,NULL,1)',
          [
            f.org.id,
            before.id,
            'Replaced first',
            'Synthetic instructions',
            'Replaced second',
          ],
        );
        await held.connection.query(
          'UPDATE templates SET revision=revision+1 WHERE organization_id=$1 AND id=$2',
          [f.org.id, before.id],
        );
      } else {
        await held.connection.query(
          'UPDATE templates SET archived_at=now(), revision=revision+1 WHERE organization_id=$1 AND id=$2',
          [f.org.id, before.id],
        );
      }
      reader = f.db.$transaction((tx) =>
        requireActiveTemplate(tx, f.org.id, before.id),
      );
      // Attach rejection handling before releasing the writer, avoiding unhandled rejections.
      const outcome = reader.then(
        (value) => ({ template: value }),
        (error: unknown) => ({ error }),
      );
      await waitForBlocked(held.pid);
      await held.connection.query('COMMIT');
      const result = await outcome;
      if (action === 'edit') {
        expect(result).toMatchObject({
          template: {
            revision: 2,
            items: [
              {
                label: 'Replaced first',
                instructions: 'Synthetic instructions',
                order: 0,
              },
              { label: 'Replaced second', instructions: null, order: 1 },
            ],
          },
        });
        if ('template' in result) expect(result.template.items).toHaveLength(2);
      } else expect(result).toMatchObject({ error: { code: 'NOT_FOUND' } });
    } finally {
      await held.connection.query('ROLLBACK');
      held.connection.release();
      await reader?.catch(() => {});
    }
  }
});
