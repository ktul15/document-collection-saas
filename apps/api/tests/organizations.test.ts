import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { dependencies } from './helpers.js';
import {
  settingsSchema,
  membersQuerySchema,
} from '../src/modules/orgs/org-schema.js';
import {
  requireOwner,
  requireRevocation,
} from '../src/middleware/workspace-authorization.js';
import { createSessionGrant } from '../src/modules/auth/session-token.js';
import { parseAuditEvent } from '../src/modules/audit/audit-events.js';

it.each([
  {},
  { name: ' ' },
  { name: 'a'.repeat(161) },
  { timezone: 'Invalid/Zone' },
  { timezone: '+05:30' },
  { timezone: '' },
  { remindersEnabled: 'false' },
  { remindersEnabled: null },
  { name: 'Firm', role: 'OWNER' },
  { organizationId: randomUUID() },
])('rejects invalid or privileged settings (%#)', (value) => {
  expect(settingsSchema.safeParse(value).success).toBe(false);
});
it('accepts strict partial settings, IANA zones/aliases/UTC, and bounded integer list options', () => {
  expect(
    settingsSchema.parse({
      name: '  Synthetic Firm  ',
      remindersEnabled: false,
    }),
  ).toEqual({ name: 'Synthetic Firm', remindersEnabled: false });
  for (const timezone of ['UTC', 'Asia/Kolkata', 'US/Eastern'])
    expect(settingsSchema.safeParse({ timezone }).success).toBe(true);
  expect(membersQuerySchema.parse({})).toEqual({ limit: 20, offset: 0 });
  expect(
    membersQuerySchema.parse({
      limit: '100',
      offset: '1000000',
      status: 'REVOKED',
      role: 'CLIENT',
    }),
  ).toEqual({ limit: 100, offset: 1000000, status: 'REVOKED', role: 'CLIENT' });
  for (const value of [
    { limit: '0' },
    { limit: '101' },
    { offset: '-1' },
    { offset: '1000001' },
    { limit: '1.5' },
    { limit: ['2'] },
    { orderBy: 'email' },
  ])
    expect(membersQuerySchema.safeParse(value).success).toBe(false);
});
it('enforces the revocation capability matrix independently of browser roles', () => {
  for (const role of ['OWNER', 'STAFF', 'CLIENT'] as const) {
    if (role === 'OWNER') expect(() => requireOwner(role)).not.toThrow();
    else expect(() => requireOwner(role)).toThrow('FORBIDDEN');
    for (const target of ['OWNER', 'STAFF', 'CLIENT'] as const) {
      const allowed =
        role === 'OWNER' || (role === 'STAFF' && target === 'CLIENT');
      if (allowed) expect(() => requireRevocation(role, target)).not.toThrow();
      else expect(() => requireRevocation(role, target)).toThrow('FORBIDDEN');
    }
  }
});
it('permits exact business audit schemas and rejects setting values and role escalation', () => {
  const base = {
    organizationId: randomUUID(),
    actorType: 'USER',
    actorId: randomUUID(),
    entityId: randomUUID(),
  };
  const revocation = {
    ...base,
    action: 'membership.revoked',
    entityType: 'MEMBERSHIP',
    metadata: { role: 'CLIENT' },
  };
  expect(parseAuditEvent(revocation)).toEqual(revocation);
  expect(() =>
    parseAuditEvent({ ...revocation, metadata: { role: 'OWNER' } }),
  ).toThrow('Invalid audit event.');
  expect(() =>
    parseAuditEvent({
      ...revocation,
      metadata: { role: 'CLIENT', email: 'secret@example.test' },
    }),
  ).toThrow('Invalid audit event.');
  const settings = {
    ...base,
    action: 'workspace.settings_updated',
    entityType: 'ORGANIZATION',
    metadata: {
      nameChanged: true,
      timezoneChanged: false,
      remindersEnabledChanged: false,
    },
  };
  expect(parseAuditEvent(settings)).toEqual(settings);
  expect(() =>
    parseAuditEvent({ ...settings, metadata: { name: 'private' } }),
  ).toThrow('Invalid audit event.');
});
it('requires authentication and shared auth-bootstrap CSRF before organization mutations', async () => {
  const dep = dependencies();
  const app = createApp(dep);
  const path = `/api/v1/organizations/${randomUUID()}`;
  expect((await request(app).get(path)).status).toBe(401);
  const grant = createSessionGrant(600);
  dep.sessions.findSession.mockResolvedValue({
    id: randomUUID(),
    userId: randomUUID(),
    tokenHash: grant.tokenHash,
    expiresAt: grant.expiresAt,
    identity: {
      user: {
        id: randomUUID(),
        email: 'test@example.test',
        displayName: 'Test',
      },
      session: { expiresAt: grant.expiresAt.toISOString() },
      workspaces: [],
    },
  });
  const agent = request.agent(app);
  const boot = await agent
    .get('/api/v1/auth/csrf')
    .set('Cookie', `dcs_session=${grant.token}`);
  for (const method of ['patch', 'delete'] as const) {
    const target =
      method === 'patch' ? path : `${path}/members/${randomUUID()}`;
    expect(
      (
        await agent[method](target)
          .set('Cookie', `dcs_session=${grant.token}`)
          .send({ name: 'Firm' })
      ).status,
    ).toBe(403);
    expect(
      (
        await agent[method](target)
          .set('Cookie', `dcs_session=${grant.token}`)
          .set('Origin', 'https://foreign.test')
          .set('X-CSRF-Token', (boot.body as { csrfToken: string }).csrfToken)
          .send({})
      ).status,
    ).toBe(403);
  }
  dep.organizations.settings.mockResolvedValue({
    organization: {
      id: randomUUID(),
      name: 'Firm',
      timezone: 'UTC',
      remindersEnabled: true,
    },
  });
  const result = await agent
    .patch(path)
    .set('Cookie', `dcs_session=${grant.token}`)
    .set('Origin', dep.config.appOrigin)
    .set('X-CSRF-Token', (boot.body as { csrfToken: string }).csrfToken)
    .send({ name: 'Firm' });
  expect(result.status).toBe(200);
  expect(result.headers['cache-control']).toBe('no-store');
  expect(dep.organizations.settings).toHaveBeenCalledOnce();
  expect(
    (
      await agent
        .get('/api/v1/organizations/not-a-uuid')
        .set('Cookie', `dcs_session=${grant.token}`)
    ).status,
  ).toBe(422);
  expect(
    (
      await agent
        .get(`${path}/members?limit=101`)
        .set('Cookie', `dcs_session=${grant.token}`)
    ).status,
  ).toBe(422);
  expect(dep.organizations.members).not.toHaveBeenCalled();
});
