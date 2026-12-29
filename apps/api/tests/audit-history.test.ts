import { expect, it, vi } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { auditQuerySchema } from '../src/modules/audit/audit-query.js';
import { createApp } from '../src/app.js';
import { dependencies } from './helpers.js';

it.each([
  { limit: '101' },
  { limit: '0' },
  { offset: '1000001' },
  { offset: '-1' },
  { limit: ['20'] },
  { limit: '1.5' },
  { action: 'unknown' },
  { entityType: 'SESSION' },
  { organizationId: randomUUID() },
  { orderBy: 'actorId' },
  { from: '2026-02-30T00:00:00Z' },
  { from: '2026-01-02T00:00:00Z', to: '2026-01-01T00:00:00Z' },
  { to: '2026-01-01' },
  { from: '0000-01-01T00:00:00Z' },
  { to: '0000-01-01T00:00:00Z' },
])('rejects unsupported audit query %#', (value) => {
  expect(auditQuerySchema.safeParse(value).success).toBe(false);
});
it('accepts bounded filters and compares date instants across optional fractions', () => {
  expect(auditQuerySchema.parse({})).toEqual({ limit: 20, offset: 0 });
  expect(
    auditQuerySchema.safeParse({
      action: 'client.created',
      entityType: 'CLIENT',
      limit: '100',
      offset: '1000000',
      from: '2026-01-01T00:00:00Z',
      to: '2026-01-01T00:00:00.001Z',
    }).success,
  ).toBe(true);
});
it('requires authentication and exposes no audit mutation routes', async () => {
  const dep = dependencies();
  const app = createApp(dep);
  const path = `/api/v1/organizations/${randomUUID()}/audit-events`;
  expect((await request(app).get(path)).status).toBe(401);
  for (const method of ['post', 'patch', 'delete'] as const)
    expect((await request(app)[method](path).send({})).status).toBe(404);
  expect(dep.organizations.auditEvents).not.toHaveBeenCalled();
});

it('accepts PostgreSQL-supported timestamp boundary years in both filters', () => {
  for (const field of ['from', 'to']) {
    for (const value of ['0001-01-01T00:00:00Z', '9999-12-31T23:59:59.999Z']) {
      expect(auditQuerySchema.safeParse({ [field]: value }).success).toBe(true);
    }
  }
});
it('requires the production audit service to use repeatable-read isolation', async () => {
  const { createOrganizationService } =
    await import('../src/modules/orgs/org-service.js');
  const transaction = vi
    .fn()
    .mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 });
  const client = {
    $transaction: transaction,
  } as unknown as import('../src/generated/prisma/client.js').PrismaClient;
  await createOrganizationService(client).auditEvents(
    { id: randomUUID(), userId: randomUUID() },
    randomUUID(),
    { limit: 20, offset: 0 },
  );
  expect(transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
    isolationLevel: 'RepeatableRead',
  });
});

it('accepts request creation and request entity audit filters', () => {
  expect(
    auditQuerySchema.parse({
      action: 'request.created',
      entityType: 'REQUEST',
    }),
  ).toEqual({
    action: 'request.created',
    entityType: 'REQUEST',
    limit: 20,
    offset: 0,
  });
});
