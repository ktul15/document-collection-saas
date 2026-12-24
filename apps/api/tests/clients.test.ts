import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { dependencies } from './helpers.js';
import { createSessionGrant } from '../src/modules/auth/session-token.js';
import {
  createClientSchema,
  editClientSchema,
  clientsQuerySchema,
  contactsQuerySchema,
  emptyBodySchema,
} from '../src/modules/clients/client-schema.js';
import { parseAuditEvent } from '../src/modules/audit/audit-events.js';

it('normalizes nullable metadata, preserves PATCH omission and enforces all field limits', () => {
  expect(
    createClientSchema.parse({
      businessName: ' Demo ',
      contactEmail: ' A@EXAMPLE.TEST ',
      internalNotes: '  ',
    }),
  ).toEqual({
    businessName: 'Demo',
    contactEmail: 'a@example.test',
    internalNotes: null,
  });
  expect(editClientSchema.parse({ contactEmail: '' })).toEqual({
    contactEmail: null,
  });
  expect(editClientSchema.parse({ referenceCode: null })).toEqual({
    referenceCode: null,
  });
  const limits = {
    businessName: 160,
    referenceCode: 80,
    contactName: 120,
    contactPhone: 64,
    internalNotes: 4000,
  };
  for (const [field, length] of Object.entries(limits)) {
    expect(
      createClientSchema.safeParse({
        businessName: 'Demo',
        [field]: 'a'.repeat(length),
      }).success,
    ).toBe(true);
    expect(
      createClientSchema.safeParse({
        businessName: 'Demo',
        [field]: 'a'.repeat(length + 1),
      }).success,
    ).toBe(false);
  }
  for (const value of [
    {},
    { businessName: null },
    { businessName: ' ' },
    { contactEmail: 'invalid' },
    { contactEmail: 'a'.repeat(321) },
    { role: 'OWNER' },
    { organizationId: randomUUID() },
    { archivedAt: null },
    { contactPhone: 123 },
  ])
    expect(editClientSchema.safeParse(value).success).toBe(false);
  expect(
    createClientSchema.safeParse({ internalNotes: 'Missing name' }).success,
  ).toBe(false);
  for (const value of [[], null, { archivedAt: null }])
    expect(emptyBodySchema.safeParse(value).success).toBe(false);
});
it.each([
  'businessName',
  'referenceCode',
  'contactName',
  'contactEmail',
  'contactPhone',
  'internalNotes',
])('rejects PostgreSQL-incompatible NUL in %s before persistence', (field) => {
  const input = { [field]: 'demo\0@example.test' };
  expect(
    createClientSchema.safeParse({ businessName: 'Demo', ...input }).success,
  ).toBe(false);
  expect(editClientSchema.safeParse(input).success).toBe(false);
});
it('bounds lists, rejects repeated query keys and forbids browser-controlled sorting', () => {
  expect(clientsQuerySchema.parse({})).toEqual({
    search: '',
    status: 'active',
    limit: 20,
    offset: 0,
  });
  expect(contactsQuerySchema.parse({})).toEqual({
    status: 'ACTIVE',
    limit: 20,
    offset: 0,
  });
  expect(
    clientsQuerySchema.parse({
      search: ' Demo ',
      limit: '100',
      offset: '1000000',
      status: 'all',
    }),
  ).toEqual({ search: 'Demo', limit: 100, offset: 1000000, status: 'all' });
  for (const value of [
    { limit: '0' },
    { limit: '101' },
    { offset: '-1' },
    { offset: '1000001' },
    { limit: '1.5' },
    { search: ['a', 'b'] },
    { status: ['active'] },
    { search: 'a'.repeat(161) },
    { search: '\0' },
    { orderBy: 'id' },
  ])
    expect(clientsQuerySchema.safeParse(value).success).toBe(false);
});
it('allows only fixed sanitized client audit metadata', () => {
  const base = {
    organizationId: randomUUID(),
    actorType: 'USER',
    actorId: randomUUID(),
    entityType: 'CLIENT',
    entityId: randomUUID(),
  };
  for (const action of [
    'client.created',
    'client.archived',
    'client.reactivated',
  ]) {
    expect(parseAuditEvent({ ...base, action, metadata: {} }).action).toBe(
      action,
    );
    expect(() =>
      parseAuditEvent({
        ...base,
        action,
        metadata: { email: 'private@example.test' },
      }),
    ).toThrow();
  }
  const metadata = {
    businessNameChanged: false,
    referenceCodeChanged: false,
    contactNameChanged: false,
    contactEmailChanged: false,
    contactPhoneChanged: false,
    internalNotesChanged: true,
  };
  expect(
    parseAuditEvent({ ...base, action: 'client.updated', metadata }).metadata,
  ).toEqual(metadata);
  expect(() =>
    parseAuditEvent({
      ...base,
      action: 'client.updated',
      metadata: { ...metadata, internalNotes: 'PRIVATE' },
    }),
  ).toThrow();
});
it('guards every client mutation with shared authentication/CSRF and validates transport before service calls', async () => {
  const dep = dependencies();
  const app = createApp(dep);
  const base = `/api/v1/organizations/${randomUUID()}/clients`;
  expect((await request(app).get(base)).status).toBe(401);
  const grant = createSessionGrant(600);
  const userId = randomUUID();
  dep.sessions.findSession.mockResolvedValue({
    id: randomUUID(),
    userId,
    tokenHash: grant.tokenHash,
    expiresAt: grant.expiresAt,
    identity: {
      user: { id: userId, email: 'demo@example.test', displayName: 'Demo' },
      session: { expiresAt: grant.expiresAt.toISOString() },
      workspaces: [],
    },
  });
  const agent = request.agent(app);
  const cookie = `dcs_session=${grant.token}`;
  const boot = await agent.get('/api/v1/auth/csrf').set('Cookie', cookie);
  const proof = (boot.body as { csrfToken: string }).csrfToken;
  for (const [method, target, body] of [
    ['post', base, { businessName: 'Demo' }],
    ['patch', `${base}/${randomUUID()}`, { businessName: 'Demo' }],
    ['post', `${base}/${randomUUID()}/archive`, {}],
    ['post', `${base}/${randomUUID()}/reactivate`, {}],
  ] as const) {
    expect(
      (await agent[method](target).set('Cookie', cookie).send(body)).status,
    ).toBe(403);
    expect(
      (
        await agent[method](target)
          .set('Cookie', cookie)
          .set('Origin', 'https://foreign.test')
          .set('X-CSRF-Token', proof)
          .send(body)
      ).status,
    ).toBe(403);
  }
  const post = (path: string) =>
    agent
      .post(path)
      .set('Cookie', cookie)
      .set('Origin', dep.config.appOrigin)
      .set('X-CSRF-Token', proof);
  expect(
    (await post(base).send({ role: 'OWNER', businessName: 'Demo' })).status,
  ).toBe(422);
  expect((await post(base).type('text').send('bad')).status).toBe(415);
  expect(
    (
      await post(base).send({
        businessName: 'Demo',
        internalNotes: 'a'.repeat(17000),
      })
    ).status,
  ).toBe(413);
  expect(
    (await post(`${base}/${randomUUID()}/archive`).send({ archivedAt: null }))
      .status,
  ).toBe(422);
  expect(
    (await agent.get(`${base}?limit=1&limit=2`).set('Cookie', cookie)).status,
  ).toBe(422);
  expect(
    (
      await agent
        .get(base.replace(/organizations\/[^/]+/, 'organizations/invalid'))
        .set('Cookie', cookie)
    ).status,
  ).toBe(422);
  expect(
    (
      await post(`${base}/${randomUUID()}/archive`)
        .type('text')
        .send('ignored body')
    ).status,
  ).toBe(415);
  for (const field of [
    'businessName',
    'referenceCode',
    'contactName',
    'contactEmail',
    'contactPhone',
    'internalNotes',
  ]) {
    const body = { [field]: 'demo\0@example.test' };
    expect(
      (await post(base).send({ businessName: 'Demo', ...body })).status,
    ).toBe(422);
    expect(
      (
        await agent
          .patch(`${base}/${randomUUID()}`)
          .set('Cookie', cookie)
          .set('Origin', dep.config.appOrigin)
          .set('X-CSRF-Token', proof)
          .send(body)
      ).status,
    ).toBe(422);
  }
  expect(
    (await agent.get(`${base}?search=%00`).set('Cookie', cookie)).status,
  ).toBe(422);
  expect(dep.clients.edit).not.toHaveBeenCalled();
  expect(dep.clients.list).not.toHaveBeenCalled();
  expect(dep.clients.create).not.toHaveBeenCalled();
  const client = {
    id: randomUUID(),
    businessName: 'Demo',
    referenceCode: null,
    contactName: null,
    contactEmail: null,
    contactPhone: null,
    internalNotes: null,
    archivedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  dep.clients.create.mockResolvedValue({ client });
  const created = await post(base).send({ businessName: ' Demo ' });
  expect(created.status).toBe(201);
  expect(created.headers['cache-control']).toBe('no-store');
  expect(dep.clients.create).toHaveBeenCalledWith(
    expect.anything(),
    expect.any(String),
    { businessName: 'Demo' },
  );
  dep.clients.setArchived.mockResolvedValue({ client });
  expect((await post(`${base}/${client.id}/archive`)).status).toBe(200);
});
