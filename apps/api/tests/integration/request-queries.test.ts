import { readDashboard } from '../../src/modules/requests/dashboard-query.js';
import { createTemplateService } from '../../src/modules/templates/template-service.js';
import { createRequestService } from '../../src/modules/requests/request-service.js';
import { createRequestSchema } from '../../src/modules/requests/request-schema.js';
import { createClientService } from '../../src/modules/clients/client-service.js';
import { randomUUID } from 'node:crypto';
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
beforeAll(async () => {
  opened = await openTestPersistence();
});
afterEach(async () => {
  await clearTestData(opened.persistence);
});
afterAll(async () => {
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
it('lists literal searches, scoped filters, stable bounded pages and authoritative progress', async () => {
  const f = await setup();
  const a = (
    await f.create('a', { title: 'Literal %_\\', dueDate: '2020-01-01' })
  ).request.id;
  const b = (
    await f.create('b', { clientId: f.secondClient.id, dueDate: '2020-01-01' })
  ).request.id;
  const c = (await f.create('c')).request.id;
  const api = await http(f.staff.grant.token);
  const base = path(f.org.id);
  const list = await api.get(base);
  expect(list.status).toBe(200);
  expect(list.headers['cache-control']).toBe('no-store');
  expect(list.body).toMatchObject({ total: 3, limit: 20, offset: 0 });
  expect(list.body).toEqual((await api.get(base)).body);
  const rows = (
    list.body as { items: { id: string; overdue: boolean; progress: object }[] }
  ).items;
  expect(rows.map((r) => r.id)).toEqual([[a, b].sort(), c].flat());
  expect(rows[0]).toMatchObject({
    overdue: true,
    progress: { approved: 0, total: 2 },
  });
  expect((await api.get(`${base}?limit=1&offset=1`)).body).toMatchObject({
    items: [rows[1]],
    total: 3,
  });
  expect(
    (await api.get(`${base}?search=${encodeURIComponent('%_\\')}`)).body,
  ).toMatchObject({ total: 1, items: [{ id: a }] });
  expect(
    (await api.get(`${base}?search=Synthetic%20Client`)).body,
  ).toMatchObject({ total: 3 });
  expect(
    (await api.get(`${base}?clientId=${f.secondClient.id}`)).body,
  ).toMatchObject({ total: 1, items: [{ id: b }] });
  expect(
    (
      await api.get(
        `${base}?dueFrom=2020-01-01T23:59:59.999Z&dueTo=2020-01-01T23:59:59.999Z`,
      )
    ).body,
  ).toMatchObject({ total: 2 });
  // Synthetic future-M4 state demonstrates persisted approval counts rather than a constant.
  const item = await f.db.requestItem.findFirstOrThrow({
    where: { requestId: a },
  });
  await f.db.requestItem.update({
    where: { id: item.id },
    data: { status: 'APPROVED' },
  });
  expect((await api.get(`${base}/${a}`)).body).toMatchObject({
    request: { progress: { approved: 1, total: 2 } },
  });
  expect((await api.get(`${base}?search=Literal`)).body).toMatchObject({
    items: [{ progress: { approved: 1, total: 2 } }],
  });
  for (const q of [
    'limit=101',
    'offset=-1',
    'sort=title',
    'status=bad',
    'search=a&search=b',
    'dueFrom=bad',
  ])
    expect((await api.get(`${base}?${q}`)).status).toBe(422);
});
it('returns immutable ordered snapshots, safe bounded activity, and real client summaries including archived clients', async () => {
  const f = await setup();
  const id = (await f.create('open', { dueDate: '2020-01-01' })).request.id;
  const completedId = (await f.create('completed', { dueDate: '2020-01-01' }))
    .request.id;
  const cancelledId = (await f.create('cancelled', { dueDate: '2020-01-01' }))
    .request.id;
  await f.db.requestItem.updateMany({
    where: { requestId: completedId },
    data: { status: 'APPROVED' },
  });
  await f.db.request.update({
    where: { id: completedId },
    data: { state: 'COMPLETED', completedAt: new Date() },
  });
  await requests().cancel(f.owner.auth, f.org.id, cancelledId, {
    expectedRevision: 1,
    reason: 'Synthetic',
  });
  await requests().edit(f.staff.auth, f.org.id, id, {
    expectedRevision: 1,
    instructions: 'Updated',
  });
  await service().edit(f.owner.auth, f.org.id, f.template.id, {
    expectedRevision: 1,
    name: 'Changed',
    items: [{ label: 'Changed' }],
  });
  await f.db.auditEvent.createMany({
    data: [
      {
        organizationId: f.org.id,
        entityType: 'REQUEST',
        entityId: id,
        actorType: 'SYSTEM',
        action: 'owner.private',
        metadata: { secret: 'PRIVATE' },
      },
      {
        organizationId: f.foreign.id,
        entityType: 'REQUEST',
        entityId: id,
        actorType: 'SYSTEM',
        action: 'request.created',
      },
      {
        organizationId: f.org.id,
        entityType: 'CLIENT',
        entityId: id,
        actorType: 'SYSTEM',
        action: 'request.created',
      },
    ],
  });
  const api = await http(f.staff.grant.token);
  const url = `${path(f.org.id)}/${id}`;
  const detail = await api.get(url);
  expect(detail.body).toMatchObject({
    request: {
      title: 'Synthetic request',
      instructions: 'Updated',
      overdue: true,
      items: [
        { label: 'Bank', order: 0, status: 'MISSING' },
        { label: 'Receipts', order: 1, status: 'MISSING' },
      ],
    },
  });
  expect(JSON.stringify(detail.body)).not.toContain('PRIVATE');
  const activity = await api.get(`${url}/activity?limit=1`);
  expect(activity.body).toMatchObject({
    total: 2,
    limit: 1,
    items: [{ action: 'request.updated' }],
  });
  const event = (activity.body as { items: object[] }).items[0]!;
  expect(Object.keys(event).sort()).toEqual(['action', 'id', 'occurredAt']);
  expect((await api.get(`${url}/activity?offset=1`)).body).toMatchObject({
    items: [{ action: 'request.created' }],
  });
  await createClientService(f.db).setArchived(
    f.owner.auth,
    f.org.id,
    f.client.id,
    true,
  );
  const summaryUrl = `/api/v1/organizations/${f.org.id}/clients/${f.client.id}/request-summary`;
  expect((await api.get(summaryUrl)).body).toEqual({
    open: 1,
    completed: 1,
    outstandingItems: 2,
    overdue: 1,
    earliestDueAt: '2020-01-01T23:59:59.999Z',
    latestDueAt: '2020-01-01T23:59:59.999Z',
    recurringRules: { available: false },
  });
  const terminal = await api.get(`${path(f.org.id)}?status=CANCELLED`);
  expect(terminal.body).toMatchObject({
    total: 1,
    items: [{ id: cancelledId, overdue: false }],
  });
  expect(
    (await api.get(`${path(f.org.id)}?status=COMPLETED`)).body,
  ).toMatchObject({ total: 1, items: [{ overdue: false }] });
  expect(
    (await api.get(summaryUrl.replace(f.client.id, f.secondClient.id))).body,
  ).toMatchObject({
    open: 0,
    completed: 0,
    outstandingItems: 0,
    earliestDueAt: null,
    latestDueAt: null,
  });
});
it('denies clients, foreign scopes, guessed IDs and freshly revoked authority on every read', async () => {
  const f = await setup();
  const id = (await f.create()).request.id;
  const urls = [
    path(f.org.id),
    `${path(f.org.id)}/${id}`,
    `${path(f.org.id)}/${id}/activity`,
    `/api/v1/organizations/${f.org.id}/clients/${f.client.id}/request-summary`,
  ];
  const staff = await http(f.staff.grant.token);
  for (const url of urls) {
    expect((await request(app()).get(url)).status).toBe(401);
    for (const actor of [f.contact, f.another, f.outsider]) {
      expect((await (await http(actor.grant.token)).get(url)).status).toBe(
        actor === f.outsider ? 404 : 403,
      );
    }
    const foreign = await staff.get(url.replace(f.org.id, f.foreign.id));
    if (url === urls[0])
      expect(foreign.body).toMatchObject({ total: 0, items: [] });
    else expect(foreign.status).toBe(404);
    expect((await (await http(f.owner.grant.token)).get(url)).status).toBe(200);
  }
  for (const suffix of ['', '/activity'])
    expect(
      (await staff.get(`${path(f.org.id)}/${randomUUID()}${suffix}`)).status,
    ).toBe(404);
  expect(
    (await staff.get(`${path(f.org.id)}?clientId=${randomUUID()}`)).status,
  ).toBe(404);
  await f.db.membership.update({
    where: { id: f.staff.member.id },
    data: { status: 'REVOKED' },
  });
  for (const url of urls) expect((await staff.get(url)).status).toBe(404);
  await f.db.session.update({
    where: { id: f.owner.auth.id },
    data: { revokedAt: new Date() },
  });
  const owner = await http(f.owner.grant.token);
  for (const url of urls) expect((await owner.get(url)).status).toBe(401);
});
it('isolates matching client names, request searches, aggregates and guessed IDs across two populated tenants', async () => {
  const f = await setup();
  const ownId = (await f.create()).request.id;
  const ownItem = await f.db.requestItem.findFirstOrThrow({
    where: { requestId: ownId },
  });
  await f.db.requestItem.update({
    where: { id: ownItem.id },
    data: { status: 'APPROVED' },
  });
  const foreignClient = await f.db.client.create({
    data: { organizationId: f.foreign.id, businessName: 'Synthetic Client' },
  });
  const foreignTemplate = (
    await service().create(f.outsider.auth, f.foreign.id, {
      name: 'Synthetic foreign template',
      items: [{ label: 'One' }, { label: 'Two' }, { label: 'Three' }],
    })
  ).template;
  async function foreignRequest(key: string) {
    return (
      await requests().create(f.outsider.auth, f.foreign.id, key, {
        ...f.input,
        clientId: foreignClient.id,
        templateId: foreignTemplate.id,
        expectedTemplateRevision: foreignTemplate.revision,
      })
    ).request.id;
  }
  const foreignId = await foreignRequest('foreign-open');
  const completedId = await foreignRequest('foreign-completed');
  await f.db.requestItem.updateMany({
    where: { requestId: completedId },
    data: { status: 'APPROVED' },
  });
  await f.db.request.update({
    where: { id: completedId },
    data: { state: 'COMPLETED', completedAt: new Date() },
  });
  const api = await http(f.staff.grant.token); // Active staff membership in both tenants.
  const foreignApi = await http(f.outsider.grant.token);
  const ownList = await api.get(
    `${path(f.org.id)}?search=Synthetic%20Client&clientId=${f.client.id}&status=OPEN`,
  );
  expect(ownList.status).toBe(200);
  expect(ownList.body).toMatchObject({
    total: 1,
    items: [{ id: ownId, progress: { approved: 1, total: 2 } }],
  });
  const otherList = await foreignApi.get(
    `${path(f.foreign.id)}?search=Synthetic%20Client&clientId=${foreignClient.id}&status=OPEN`,
  );
  expect(otherList.status).toBe(200);
  expect(otherList.body).toMatchObject({
    total: 1,
    items: [{ id: foreignId, progress: { approved: 0, total: 3 } }],
  });
  expect(
    (await api.get(`${path(f.org.id)}?search=Synthetic%20request`)).body,
  ).toMatchObject({ total: 1 });
  expect(
    (await foreignApi.get(`${path(f.foreign.id)}?search=Synthetic%20request`))
      .body,
  ).toMatchObject({ total: 2 });
  const overview = (org: string, client: string) =>
    `/api/v1/organizations/${org}/clients/${client}/request-summary`;
  expect((await api.get(overview(f.org.id, f.client.id))).body).toMatchObject({
    open: 1,
    completed: 0,
    outstandingItems: 1,
  });
  expect(
    (await foreignApi.get(overview(f.foreign.id, foreignClient.id))).body,
  ).toMatchObject({ open: 1, completed: 1, outstandingItems: 3 });
  for (const [org, client, requestId] of [
    [f.org.id, foreignClient.id, foreignId],
    [f.foreign.id, f.client.id, ownId],
  ] as const) {
    expect((await api.get(`${path(org)}?clientId=${client}`)).status).toBe(404);
    expect((await api.get(overview(org, client))).status).toBe(404);
    expect((await api.get(`${path(org)}/${requestId}`)).status).toBe(404);
    expect((await api.get(`${path(org)}/${requestId}/activity`)).status).toBe(
      404,
    );
  }
  for (const field of ['dueFrom', 'dueTo']) {
    for (const value of [
      '0000-01-01T00:00:00Z',
      '0001-01-01T00:00:00+01:00',
      '9999-12-31T23:59:59-01:00',
    ]) {
      expect(
        (
          await api.get(
            `${path(f.org.id)}?${field}=${encodeURIComponent(value)}`,
          )
        ).status,
      ).toBe(422);
    }
  }
  for (const url of [
    `${path(f.org.id)}/${ownId}?limit=1`,
    `${overview(f.org.id, f.client.id)}?limit=1`,
    `${path(f.org.id)}/${ownId}/activity?status=OPEN`,
  ])
    expect((await api.get(url)).status).toBe(422);
});

it('dashboard derives bounded tenant-scoped counts, client progress and activity at one fixed boundary', async () => {
  const f = await setup();
  const now = new Date('2030-01-01T00:00:00.000Z');
  const ids: string[] = [];
  for (let i = 0; i < 15; i++) {
    const id = (
      await f.create(`dashboard-${i}`, {
        title: `Synthetic dashboard ${i}`,
        clientId: i % 2 ? f.secondClient.id : f.client.id,
      })
    ).request.id;
    ids.push(id);
    await f.db.request.update({
      where: { id },
      data: { dueAt: new Date(+now + (i - 1)) },
    });
  }
  const completedId = ids[13]!;
  const cancelledId = ids[14]!;
  await f.db.requestItem.updateMany({
    where: { requestId: completedId },
    data: { status: 'APPROVED' },
  });
  await f.db.request.update({
    where: { id: completedId },
    data: { state: 'COMPLETED', completedAt: now, dueAt: new Date(+now - 1) },
  });
  await requests().cancel(f.owner.auth, f.org.id, cancelledId, {
    expectedRevision: 1,
    reason: 'Synthetic cancelled',
  });
  await f.db.request.update({
    where: { id: cancelledId },
    data: { dueAt: new Date(+now - 1) },
  });
  await f.db.requestItem.updateMany({
    where: { requestId: { in: [ids[0]!, cancelledId] } },
    data: { status: 'PENDING_REVIEW' },
  });
  await createClientService(f.db).setArchived(
    f.owner.auth,
    f.org.id,
    f.client.id,
    true,
  );
  const foreignClient = await f.db.client.create({
    data: { organizationId: f.foreign.id, businessName: 'Synthetic Client' },
  });
  // A foreign request and cross-scope/unknown audit rows must never affect results.
  await f.db.request.create({
    data: {
      organizationId: f.foreign.id,
      clientId: foreignClient.id,
      title: 'PRIVATE_FOREIGN',
      periodLabel: 'Synthetic',
      dueAt: now,
      dueDateTimezone: 'UTC',
      items: {
        create: {
          label: 'PRIVATE',
          order: 0,
          status: 'PENDING_REVIEW',
        },
      },
    },
  });
  await f.db.auditEvent.createMany({
    data: [
      {
        organizationId: f.org.id,
        entityType: 'REQUEST',
        entityId: ids[0]!,
        actorType: 'SYSTEM',
        action: 'owner.private',
        metadata: { secret: 'PRIVATE' },
      },
      {
        organizationId: f.foreign.id,
        entityType: 'REQUEST',
        entityId: ids[0]!,
        actorType: 'SYSTEM',
        action: 'request.created',
      },
      {
        organizationId: f.org.id,
        entityType: 'REQUEST',
        entityId: foreignClient.id,
        actorType: 'SYSTEM',
        action: 'request.created',
      },
    ],
  });
  const rows = await f.db.request.findMany({
    where: { organizationId: f.org.id },
    include: { items: true },
  });
  const result = await f.db.$transaction(
    (tx) => readDashboard(tx, f.org.id, { limit: 1, offset: 0 }, now),
    { isolationLevel: 'RepeatableRead' },
  );
  expect(result.asOf).toEqual(now);
  expect(result.counts).toEqual({
    open: rows.filter((r) => r.state === 'OPEN').length,
    overdue: rows.filter((r) => r.state === 'OPEN' && r.dueAt < now).length,
    completed: rows.filter((r) => r.state === 'COMPLETED').length,
    pendingReview: rows
      .filter((r) => r.state === 'OPEN')
      .flatMap((r) => r.items)
      .filter((i) => i.status === 'PENDING_REVIEW').length,
  });
  expect(result.counts).toEqual({
    open: 13,
    overdue: 1,
    completed: 1,
    pendingReview: 2,
  });
  expect(result.upcoming.map((r) => r.id)).toEqual(ids.slice(1, 11));
  expect(result.clients).toMatchObject({ total: 2, limit: 1, offset: 0 });
  const first = result.clients.items[0]!;
  const items = rows
    .filter((r) => r.clientId === first.id && r.state !== 'CANCELLED')
    .flatMap((r) => r.items);
  expect(first.progress).toEqual({
    approved: items.filter((i) => i.status === 'APPROVED').length,
    total: items.length,
  });
  const second = await f.db.$transaction((tx) =>
    readDashboard(tx, f.org.id, { limit: 1, offset: 1 }, now),
  );
  expect(second.clients.items[0]!.id).not.toBe(first.id);
  expect(
    [...result.clients.items, ...second.clients.items].find(
      (c) => c.id === f.client.id,
    )?.archivedAt,
  ).not.toBeNull();
  for (const client of [...result.clients.items, ...second.clients.items]) {
    expect(client.overdue).toBe(
      rows.filter(
        (r) => r.clientId === client.id && r.state === 'OPEN' && r.dueAt < now,
      ).length,
    );
    expect(client.overdue).toBe(client.id === f.client.id ? 1 : 0);
  }
  expect(result.recentActivity).toHaveLength(10);
  const events = await f.db.auditEvent.findMany({
    where: {
      organizationId: f.org.id,
      entityType: 'REQUEST',
      entityId: { in: ids },
      action: {
        in: ['request.created', 'request.updated', 'request.cancelled'],
      },
    },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    take: 10,
    select: { id: true, entityId: true, action: true, occurredAt: true },
  });
  expect(result.recentActivity).toEqual(
    events.map((event) => ({
      ...event,
      requestTitle: rows.find((r) => r.id === event.entityId)!.title,
    })),
  );
  expect(Object.keys(result.recentActivity[0]!).sort()).toEqual([
    'action',
    'entityId',
    'id',
    'occurredAt',
    'requestTitle',
  ]);
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
  const beyond = await f.db.$transaction((tx) =>
    readDashboard(tx, f.org.id, { limit: 20, offset: 100 }, now),
  );
  expect(beyond.clients.items).toEqual([]);
});
it('dashboard returns valid empty metrics and requires fresh owner/staff authority and strict bounds', async () => {
  const f = await setup();
  const base = `/api/v1/organizations/${f.org.id}/dashboard`;
  for (const actor of [f.owner, f.staff]) {
    const response = await (await http(actor.grant.token)).get(base);
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toMatchObject({
      counts: { open: 0, overdue: 0, completed: 0, pendingReview: 0 },
      upcoming: [],
      recentActivity: [],
      clients: {
        total: 2,
        limit: 20,
        offset: 0,
        items: [
          { overdue: 0, progress: { approved: 0, total: 0 } },
          { overdue: 0, progress: { approved: 0, total: 0 } },
        ],
      },
    });
  }
  const empty = await (
    await http(f.outsider.grant.token)
  ).get(base.replace(f.org.id, f.foreign.id));
  expect(empty.body).toMatchObject({ clients: { items: [], total: 0 } });
  expect((await request(app()).get(base)).status).toBe(401);
  for (const actor of [f.contact, f.another, f.outsider])
    expect((await (await http(actor.grant.token)).get(base)).status).toBe(
      actor === f.outsider ? 404 : 403,
    );
  const staff = await http(f.staff.grant.token);
  for (const query of [
    'limit=101',
    'offset=-1',
    'limit=1&limit=2',
    'clientId=' + f.client.id,
    'status=OPEN',
  ])
    expect((await staff.get(`${base}?${query}`)).status).toBe(422);
  await f.db.membership.update({
    where: { id: f.staff.member.id },
    data: { status: 'REVOKED' },
  });
  expect((await staff.get(base)).status).toBe(404);
  await f.db.session.update({
    where: { id: f.owner.auth.id },
    data: { revokedAt: new Date() },
  });
  expect((await (await http(f.owner.grant.token)).get(base)).status).toBe(401);
});

it('M3 exit combines preview, retry, immutable history, mutations and two-tenant/two-client denials through HTTP', async () => {
  const f = await fixture();
  const owner = await http(f.owner.grant.token);
  const staff = await http(f.staff.grant.token);
  const foreign = await http(f.outsider.grant.token);
  const root = `/api/v1/organizations/${f.org.id}`;
  const otherRoot = `/api/v1/organizations/${f.foreign.id}`;
  const definition = {
    name: 'Synthetic monthly',
    items: [{ label: 'Statement' }, { label: 'Receipts' }],
  };
  const created = await owner.post(`${root}/templates`, definition);
  expect(created.status).toBe(201);
  const template = (
    created.body as { template: { id: string; revision: number } }
  ).template;
  const preview = await staff.get(`${root}/templates/${template.id}`);
  expect(preview.status).toBe(200);
  const input = {
    clientId: f.client.id,
    templateId: template.id,
    expectedTemplateRevision: template.revision,
    title: 'Synthetic monthly request',
    periodLabel: 'Synthetic period',
    dueDate: '2020-01-01',
  };
  const first = await staff.post(`${root}/requests`, input, 'exit-retry');
  expect(first.status).toBe(201);
  const id = (first.body as { request: { id: string } }).request.id;
  const original = await staff.get(`${root}/requests/${id}`);
  expect(original.status).toBe(200);
  expect(original.body).toMatchObject({
    request: {
      items: [
        { label: 'Statement', order: 0 },
        { label: 'Receipts', order: 1 },
      ],
    },
  });
  expect(
    (await staff.post(`${root}/requests`, input, 'exit-retry')).body,
  ).toEqual(first.body);
  expect(
    (
      await staff.post(
        `${root}/requests`,
        { ...input, title: 'Changed intent' },
        'exit-retry',
      )
    ).status,
  ).toBe(409);
  expect(
    (
      await owner.patch(`${root}/templates/${template.id}`, {
        ...definition,
        expectedRevision: 1,
        items: [{ label: 'Changed definition' }],
      })
    ).status,
  ).toBe(200);
  expect(
    (await staff.post(`${root}/requests`, input, 'stale-preview')).status,
  ).toBe(409);
  expect(
    (await owner.post(`${root}/templates/${template.id}/archive`)).status,
  ).toBe(200);
  expect((await staff.get(`${root}/requests/${id}`)).body).toEqual(
    original.body,
  );
  expect(
    (await staff.post(`${root}/requests`, input, 'exit-retry')).body,
  ).toEqual(first.body);

  const foreignClient = await f.db.client.create({
    data: { organizationId: f.foreign.id, businessName: f.client.businessName },
  });
  const otherTemplateResponse = await foreign.post(
    `${otherRoot}/templates`,
    definition,
  );
  expect(otherTemplateResponse.status).toBe(201);
  const otherTemplate = (
    otherTemplateResponse.body as { template: { id: string } }
  ).template;
  const otherInput = {
    ...input,
    clientId: foreignClient.id,
    templateId: otherTemplate.id,
  };
  const otherRequestResponse = await foreign.post(
    `${otherRoot}/requests`,
    otherInput,
    'exit-retry',
  );
  expect(otherRequestResponse.status).toBe(201);
  const otherId = (otherRequestResponse.body as { request: { id: string } })
    .request.id;
  for (const [api, base, clientId, ownId] of [
    [staff, root, f.client.id, id],
    [foreign, otherRoot, foreignClient.id, otherId],
  ] as const) {
    const list = await api.get(
      `${base}/requests?search=Synthetic&clientId=${clientId}`,
    );
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ total: 1, items: [{ id: ownId }] });
    const dashboard = await api.get(`${base}/dashboard`);
    expect(dashboard.status).toBe(200);
    expect(dashboard.body).toMatchObject({
      counts: { open: 1, overdue: 1, completed: 0, pendingReview: 0 },
      recentActivity: [{ entityId: ownId }],
    });
  }
  // Staff belongs to both firms: mixing a valid organization and another firm's ID must still fail.
  for (const [base, guessedId, guessedClient, guessedTemplate] of [
    [root, otherId, foreignClient.id, otherTemplate.id],
    [otherRoot, id, f.client.id, template.id],
  ]) {
    for (const url of [
      `requests/${guessedId}`,
      `requests/${guessedId}/activity`,
      `requests?clientId=${guessedClient}`,
      `clients/${guessedClient}/request-summary`,
      `templates/${guessedTemplate}`,
    ])
      expect((await staff.get(`${base}/${url}`)).status).toBe(404);
    expect(
      (
        await staff.patch(`${base}/requests/${guessedId}`, {
          expectedRevision: 1,
          instructions: 'Forbidden',
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await staff.post(`${base}/requests/${guessedId}/cancel`, {
          expectedRevision: 1,
          reason: 'Forbidden',
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await staff.post(
          `${base}/requests`,
          {
            ...otherInput,
            clientId: guessedClient,
            templateId: guessedTemplate,
          },
          'guessed-create',
        )
      ).status,
    ).toBe(404);
  }
  for (const actor of [f.contact, f.another]) {
    const api = await http(actor.grant.token);
    for (const url of [
      'templates',
      `templates/${template.id}`,
      'requests?search=Synthetic',
      `requests/${id}`,
      `requests/${id}/activity`,
      'dashboard',
      `clients/${f.client.id}/request-summary`,
      `clients/${f.secondClient.id}/request-summary`,
    ])
      expect((await api.get(`${root}/${url}`)).status).toBe(403);
    expect((await api.post(`${root}/requests`, input)).status).toBe(403);
    expect((await api.post(`${root}/templates`, definition)).status).toBe(403);
    expect(
      (
        await api.patch(`${root}/requests/${id}`, {
          expectedRevision: 1,
          instructions: 'Forbidden',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await api.post(`${root}/requests/${id}/cancel`, {
          expectedRevision: 1,
          reason: 'Forbidden',
        })
      ).status,
    ).toBe(403);
  }
  expect(
    (
      await staff.patch(`${root}/requests/${id}`, {
        expectedRevision: 1,
        dueDate: '2020-02-01',
        instructions: 'Synthetic edit',
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await staff.patch(`${root}/requests/${id}`, {
        expectedRevision: 1,
        instructions: 'Stale',
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await staff.post(`${root}/requests/${id}/cancel`, {
        expectedRevision: 2,
        reason: 'Synthetic cancellation',
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await staff.patch(`${root}/requests/${id}`, {
        expectedRevision: 3,
        instructions: 'Terminal',
      })
    ).status,
  ).toBe(409);
  const activity = await staff.get(`${root}/requests/${id}/activity`);
  expect(activity.status).toBe(200);
  expect(activity.body).toMatchObject({
    total: 3,
    items: [
      { action: 'request.cancelled' },
      { action: 'request.updated' },
      { action: 'request.created' },
    ],
  });
  const dashboard = await staff.get(`${root}/dashboard`);
  expect(dashboard.body).toMatchObject({
    counts: { open: 0, overdue: 0, completed: 0, pendingReview: 0 },
    upcoming: [],
  });
  expect(
    (await staff.get(`${root}/clients/${f.client.id}/request-summary`)).body,
  ).toMatchObject({ open: 0, outstandingItems: 0, earliestDueAt: null });
  expect(await f.db.request.count()).toBe(2);
  expect(await f.db.idempotencyRecord.count()).toBe(2);
  await f.db.membership.update({
    where: { id: f.staff.member.id },
    data: { status: 'REVOKED' },
  });
  expect((await staff.get(`${root}/dashboard`)).status).toBe(404);
  expect(
    (await staff.post(`${root}/requests`, input, 'exit-retry')).status,
  ).toBe(404);
  expect((await staff.get(`${otherRoot}/requests/${otherId}`)).status).toBe(
    200,
  );
});

const portal = (org: string) => `/api/v1/organizations/${org}/portal`;
it('portal isolates two contacts, same-name clients and populated tenants across lists, searches, counts and detail', async () => {
  const f = await setup();
  const id = (await f.create('portal-own', { title: 'Literal %_\\' })).request
    .id;
  const otherId = (
    await f.create('portal-other', {
      clientId: f.secondClient.id,
      title: 'PRIVATE_OTHER',
    })
  ).request.id;
  const foreignClient = await f.db.client.create({
    data: { organizationId: f.foreign.id, businessName: f.client.businessName },
  });
  const foreignRequest = await f.db.request.create({
    data: {
      organizationId: f.foreign.id,
      clientId: foreignClient.id,
      title: 'PRIVATE_FOREIGN',
      periodLabel: 'Synthetic',
      dueAt: new Date(),
      dueDateTimezone: 'UTC',
      items: { create: { label: 'PRIVATE', order: 0 } },
    },
  });
  const colleague = await f.actor('CLIENT', f.org.id, f.client.id);
  const foreignContact = await f.actor(
    'CLIENT',
    f.foreign.id,
    foreignClient.id,
  );
  const api = await http(f.contact.grant.token);
  const second = await http(colleague.grant.token);
  const base = portal(f.org.id);
  const list = await api.get(`${base}/requests`);
  expect(list.status).toBe(200);
  expect(list.headers['cache-control']).toBe('no-store');
  expect(list.body).toMatchObject({
    total: 1,
    items: [
      {
        id,
        progress: {
          total: 2,
          approved: 0,
          outstanding: 2,
          pendingReview: 0,
          correctionNeeded: 0,
        },
      },
    ],
  });
  expect((await second.get(`${base}/requests`)).body).toEqual(list.body);
  expect((await second.get(`${base}/requests/${id}`)).body).toEqual(
    (await api.get(`${base}/requests/${id}`)).body,
  );
  expect(
    (await api.get(`${base}/requests?search=${encodeURIComponent('%_\\')}`))
      .body,
  ).toMatchObject({ total: 1 });
  for (const search of [
    'PRIVATE_OTHER',
    'PRIVATE_FOREIGN',
    f.client.businessName,
  ])
    expect(
      (await api.get(`${base}/requests?search=${encodeURIComponent(search)}`))
        .body,
    ).toMatchObject({ total: 0, items: [] });
  expect((await api.get(`${base}/home`)).body).toMatchObject({
    counts: { open: 1, outstanding: 2 },
  });
  for (const guessed of [otherId, foreignRequest.id, randomUUID()])
    expect((await api.get(`${base}/requests/${guessed}`)).status).toBe(404);
  expect(
    (await (await http(f.another.grant.token)).get(`${base}/requests/${id}`))
      .status,
  ).toBe(404);
  expect(
    (await (await http(f.another.grant.token)).get(`${base}/requests`)).body,
  ).toMatchObject({ total: 1, items: [{ id: otherId }] });
  expect(
    (
      await (
        await http(foreignContact.grant.token)
      ).get(`${portal(f.foreign.id)}/requests`)
    ).body,
  ).toMatchObject({ total: 1, items: [{ id: foreignRequest.id }] });
  for (const route of ['requests', 'home', `requests/${id}`]) {
    expect((await api.get(`${portal(f.foreign.id)}/${route}`)).status).toBe(
      404,
    );
    expect(
      (await (await http(foreignContact.grant.token)).get(`${base}/${route}`))
        .status,
    ).toBe(404);
  }
  const detail = await api.get(`${base}/requests/${id}`);
  expect(detail.body).toMatchObject({
    request: {
      items: [
        {
          label: 'Bank',
          order: 0,
          instructions: 'Synthetic first',
          feedback: null,
        },
        { label: 'Receipts', order: 1 },
      ],
    },
  });
  const projection = (
    detail.body as { request: { items: Record<string, unknown>[] } }
  ).request;
  expect(Object.keys(projection).sort()).toEqual(
    [
      'id',
      'title',
      'periodLabel',
      'state',
      'dueAt',
      'dueDateTimezone',
      'overdue',
      'progress',
      'instructions',
      'completedAt',
      'cancelledAt',
      'items',
    ].sort(),
  );
  expect(Object.keys(projection.items[0]!).sort()).toEqual(
    ['id', 'label', 'instructions', 'order', 'status', 'feedback'].sort(),
  );
  expect(JSON.stringify(detail.body)).not.toMatch(
    /PRIVATE|storageKey|password|actorId|contactEmail|cancellationReason/,
  );
});

it('portal reflects saved statuses, current feedback, terminal history and deterministic bounded pages', async () => {
  const f = await setup();
  const openId = (await f.create('portal-open', { dueDate: '2020-01-01' }))
    .request.id;
  const doneId = (await f.create('portal-done', { dueDate: '2020-01-01' }))
    .request.id;
  const cancelledId = (
    await f.create('portal-cancelled', { dueDate: '2020-01-01' })
  ).request.id;
  const items = await f.db.requestItem.findMany({
    where: { requestId: openId },
    orderBy: { order: 'asc' },
  });
  const item = items[0]!;
  const intent = await f.db.uploadIntent.create({
    data: {
      organizationId: f.org.id,
      clientId: f.client.id,
      requestId: openId,
      itemId: item.id,
      uploaderId: f.contact.user.id,
      storageKey: `PRIVATE/${randomUUID()}`,
      claimToken: randomUUID(),
      leaseExpiresAt: new Date(Date.now() + 60000),
      expiresAt: new Date(Date.now() + 120000),
    },
  });
  const submission = await f.db.submission.create({
    data: {
      organizationId: f.org.id,
      requestId: openId,
      itemId: item.id,
      uploadIntentId: intent.id,
      uploaderId: f.contact.user.id,
      version: 1,
      originalFilename: 'DEMO.pdf',
      mediaType: 'application/pdf',
      sizeBytes: 25n,
    },
  });
  await f.db.uploadIntent.update({
    where: { id: intent.id },
    data: { state: 'COMMITTED', claimToken: null, leaseExpiresAt: null },
  });
  const rejected = await f.db.submission.update({
    where: { id: submission.id },
    data: {
      status: 'REJECTED',
      reviewerId: f.staff.user.id,
      reviewedAt: new Date(),
      rejectionReason: 'Synthetic correction needed',
    },
  });
  await f.db.requestItem.update({
    where: { id: item.id },
    data: { status: 'REJECTED', currentSubmissionId: submission.id },
  });
  await f.db.requestItem.update({
    where: { id: items[1]!.id },
    data: { status: 'PENDING_REVIEW' },
  });
  await f.db.requestItem.updateMany({
    where: { requestId: doneId },
    data: { status: 'APPROVED' },
  });
  await f.db.request.update({
    where: { id: doneId },
    data: { state: 'COMPLETED', completedAt: new Date() },
  });
  await requests().cancel(f.owner.auth, f.org.id, cancelledId, {
    expectedRevision: 1,
    reason: 'PRIVATE_REASON',
  });
  const api = await http(f.contact.grant.token);
  const base = portal(f.org.id);
  const detail = await api.get(`${base}/requests/${openId}`);
  expect(detail.body).toMatchObject({
    request: {
      overdue: true,
      progress: {
        total: 2,
        approved: 0,
        outstanding: 1,
        pendingReview: 1,
        correctionNeeded: 1,
      },
      items: [
        { status: 'REJECTED', feedback: 'Synthetic correction needed' },
        { status: 'PENDING_REVIEW', feedback: null },
      ],
    },
  });
  expect(JSON.stringify(detail.body)).not.toContain('PRIVATE');
  const colleague = await f.actor('CLIENT', f.org.id, f.client.id);
  expect(
    (
      await (
        await http(colleague.grant.token)
      ).get(`${base}/requests/${openId}`)
    ).body,
  ).toEqual(detail.body);
  expect((await api.get(`${base}/home`)).body).toMatchObject({
    counts: {
      open: 1,
      completed: 1,
      cancelled: 1,
      overdue: 1,
      outstanding: 1,
      pendingReview: 1,
      correctionNeeded: 1,
    },
    earliestDueAt: '2020-01-01T23:59:59.999Z',
    latestDueAt: '2020-01-01T23:59:59.999Z',
  });
  const sorted = [openId, doneId, cancelledId].sort();
  for (let offset = 0; offset < 3; offset++)
    expect(
      (await api.get(`${base}/requests?limit=1&offset=${offset}`)).body,
    ).toMatchObject({
      total: 3,
      limit: 1,
      offset,
      items: [{ id: sorted[offset] }],
    });
  expect((await api.get(`${base}/requests?offset=100`)).body).toMatchObject({
    total: 3,
    items: [],
  });
  for (const [status, id] of [
    ['OPEN', openId],
    ['COMPLETED', doneId],
    ['CANCELLED', cancelledId],
  ]) {
    expect(
      (await api.get(`${base}/requests?status=${status}`)).body,
    ).toMatchObject({ total: 1, items: [{ id, overdue: status === 'OPEN' }] });
    expect((await api.get(`${base}/requests/${id}`)).body).toMatchObject({
      request: { id, state: status, overdue: status === 'OPEN' },
    });
  }
  // Synthetic replacement persistence: no upload/review producer is claimed.
  await f.db.$transaction(async (tx) => {
    const replacementIntent = await tx.uploadIntent.create({
      data: {
        organizationId: f.org.id,
        clientId: f.client.id,
        requestId: openId,
        itemId: item.id,
        uploaderId: colleague.user.id,
        storageKey: `PRIVATE/${randomUUID()}`,
        claimToken: randomUUID(),
        leaseExpiresAt: new Date(Date.now() + 60000),
        expiresAt: new Date(Date.now() + 120000),
      },
    });
    const replacement = await tx.submission.create({
      data: {
        organizationId: f.org.id,
        requestId: openId,
        itemId: item.id,
        uploadIntentId: replacementIntent.id,
        uploaderId: colleague.user.id,
        version: 2,
        originalFilename: 'DEMO-replacement.pdf',
        mediaType: 'application/pdf',
        sizeBytes: 30n,
      },
    });
    await tx.uploadIntent.update({
      where: { id: replacementIntent.id },
      data: { state: 'COMMITTED', claimToken: null, leaseExpiresAt: null },
    });
    await tx.requestItem.update({
      where: { id: item.id },
      data: {
        status: 'PENDING_REVIEW',
        currentSubmissionId: replacement.id,
        revision: { increment: 1 },
      },
    });
    await tx.request.update({
      where: { id: openId },
      data: { revision: { increment: 1 } },
    });
  });
  const progress = {
    total: 2,
    approved: 0,
    outstanding: 0,
    pendingReview: 2,
    correctionNeeded: 0,
  };
  for (const contact of [api, await http(colleague.grant.token)]) {
    const refreshed = await contact.get(`${base}/requests/${openId}`);
    expect(refreshed.status).toBe(200);
    expect(refreshed.body).toMatchObject({
      request: {
        progress,
        items: [
          { id: item.id, status: 'PENDING_REVIEW', feedback: null },
          { id: items[1]!.id, status: 'PENDING_REVIEW', feedback: null },
        ],
      },
    });
    expect(JSON.stringify(refreshed.body)).not.toContain(
      'Synthetic correction needed',
    );
    const list = await contact.get(`${base}/requests?status=OPEN`);
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({
      total: 1,
      items: [{ id: openId, progress }],
    });
    const home = await contact.get(`${base}/home`);
    expect(home.status).toBe(200);
    expect(home.body).toMatchObject({
      counts: {
        open: 1,
        completed: 1,
        cancelled: 1,
        overdue: 1,
        outstanding: 0,
        pendingReview: 2,
        correctionNeeded: 0,
      },
    });
  }
  expect(
    await f.db.submission.findUniqueOrThrow({ where: { id: rejected.id } }),
  ).toEqual(rejected);
  expect(
    await f.db.submission.count({
      where: { organizationId: f.org.id, requestId: openId, itemId: item.id },
    }),
  ).toBe(2);
});

it('portal has explicit empty/invalid contracts and preserves staff-only route policies', async () => {
  const f = await setup();
  const api = await http(f.contact.grant.token);
  const base = portal(f.org.id);
  expect((await api.get(`${base}/requests`)).body).toEqual({
    items: [],
    total: 0,
    limit: 20,
    offset: 0,
  });
  expect((await api.get(`${base}/home`)).body).toMatchObject({
    counts: {
      open: 0,
      completed: 0,
      cancelled: 0,
      overdue: 0,
      outstanding: 0,
      pendingReview: 0,
      correctionNeeded: 0,
    },
    earliestDueAt: null,
    latestDueAt: null,
  });
  const id = (await f.create()).request.id;
  for (const query of [
    'clientId=' + f.secondClient.id,
    'status=bad',
    'limit=101',
    'offset=-1',
    'search=a&search=b',
    'limit=1&limit=2',
    'search=%00',
    'search=' + 'x'.repeat(161),
  ])
    expect((await api.get(`${base}/requests?${query}`)).status).toBe(422);
  for (const url of [
    `${base}/home?limit=1`,
    `${base}/requests/${id}?search=x`,
    `${base}/requests/bad`,
  ])
    expect((await api.get(url)).status).toBe(422);
  for (const route of ['home', 'requests', `requests/${id}`]) {
    expect((await request(app()).get(`${base}/${route}`)).status).toBe(401);
    for (const actor of [f.owner, f.staff])
      expect(
        (await (await http(actor.grant.token)).get(`${base}/${route}`)).status,
      ).toBe(403);
  }
  for (const url of [
    path(f.org.id),
    `${path(f.org.id)}/${id}`,
    `${path(f.org.id)}/${id}/activity`,
    `/api/v1/organizations/${f.org.id}/dashboard`,
    `/api/v1/organizations/${f.org.id}/clients/${f.client.id}/contacts`,
    `/api/v1/organizations/${f.org.id}/audit-events`,
  ])
    expect((await api.get(url)).status).toBe(403);
  for (const suffix of [
    '/activity',
    `/items/${randomUUID()}`,
    `/items/${randomUUID()}/submissions`,
  ])
    expect((await api.get(`${base}/requests/${id}${suffix}`)).status).toBe(404);
});

it('portal rechecks revoked membership, archived client, disabled user and expired/revoked sessions despite alternate workspace access', async () => {
  const f = await setup();
  const id = (await f.create()).request.id;
  await f.db.membership.create({
    data: {
      userId: f.contact.user.id,
      organizationId: f.foreign.id,
      role: 'STAFF',
    },
  });
  const api = await http(f.contact.grant.token);
  const urls = ['home', 'requests', `requests/${id}`].map(
    (r) => `${portal(f.org.id)}/${r}`,
  );
  async function statuses(expected: number) {
    for (const url of urls) expect((await api.get(url)).status).toBe(expected);
  }
  await statuses(200);
  await f.db.membership.update({
    where: { id: f.contact.member.id },
    data: { status: 'REVOKED' },
  });
  await statuses(404);
  await f.db.membership.update({
    where: { id: f.contact.member.id },
    data: { status: 'ACTIVE' },
  });
  await f.db.client.update({
    where: { id: f.client.id },
    data: { archivedAt: new Date() },
  });
  await statuses(404);
  await f.db.client.update({
    where: { id: f.client.id },
    data: { archivedAt: null },
  });
  await statuses(200);
  await f.db.user.update({
    where: { id: f.contact.user.id },
    data: { status: 'DISABLED' },
  });
  await statuses(401);
  await f.db.user.update({
    where: { id: f.contact.user.id },
    data: { status: 'ACTIVE' },
  });
  await f.db.session.update({
    where: { id: f.contact.auth.id },
    data: {
      createdAt: new Date(Date.now() - 3600000),
      expiresAt: new Date(Date.now() - 1),
    },
  });
  await statuses(401);
  await f.db.session.update({
    where: { id: f.contact.auth.id },
    data: { expiresAt: new Date(Date.now() + 60000), revokedAt: new Date() },
  });
  await statuses(401);
});
