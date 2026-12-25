import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { dependencies } from './helpers.js';
import type { InvitationService } from '../src/modules/invitations/invitation-service.js';
import {
  acceptInvitationSchema,
  createInvitationSchema,
  invitationsQuerySchema,
} from '../src/modules/invitations/invitation-schema.js';
import { compatible } from '../src/modules/invitations/invitation-store.js';
import { HttpError } from '../src/middleware/errors.js';
import { createSessionGrant } from '../src/modules/auth/session-token.js';

it('validates normalized invited email, role/client pairing, canonical tokens and bounded pagination', () => {
  expect(
    createInvitationSchema.parse({
      email: ' Staff@Example.test ',
      role: 'STAFF',
    }),
  ).toEqual({ email: 'staff@example.test', role: 'STAFF' });
  for (const input of [
    { email: 'a@example.test', role: 'OWNER' },
    { email: 'a@example.test', role: 'STAFF', clientId: randomUUID() },
    { email: 'a@example.test', role: 'CLIENT' },
    { email: 'a@example.test', role: 'CLIENT', clientId: 'bad' },
  ])
    expect(createInvitationSchema.safeParse(input).success).toBe(false);
  expect(acceptInvitationSchema.safeParse({ token: 'bad' }).success).toBe(
    false,
  );
  expect(
    acceptInvitationSchema.safeParse({
      token: randomBytes(32).toString('base64url'),
      password: 'short',
    }).success,
  ).toBe(false);
  expect(invitationsQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
  expect(invitationsQuerySchema.safeParse({ offset: -1 }).success).toBe(false);
});
it('allows only compatible existing membership without role or client reassignment', () => {
  const target = { role: 'CLIENT', clientId: randomUUID() };
  expect(compatible(null, target)).toBe(true);
  expect(compatible(target, target)).toBe(true);
  expect(compatible({ role: 'OWNER', clientId: null }, target)).toBe(false);
  expect(compatible({ role: 'CLIENT', clientId: randomUUID() }, target)).toBe(
    false,
  );
});
function setup() {
  const deps = dependencies();
  const invitations = {
    list: vi.fn<InvitationService['list']>(),
    create: vi.fn<InvitationService['create']>(),
    revoke: vi.fn<InvitationService['revoke']>(),
    reissue: vi.fn<InvitationService['reissue']>(),
    accept: vi.fn<InvitationService['accept']>(),
  };
  return { deps, invitations, app: createApp({ ...deps, invitations }) };
}
it('requires authentication for scoped lists and CSRF/Origin before acceptance', async () => {
  const { app, invitations } = setup();
  expect(
    (
      await request(app).get(
        `/api/v1/organizations/${randomUUID()}/invitations`,
      )
    ).status,
  ).toBe(401);
  const res = await request(app)
    .post('/api/v1/invitations/accept')
    .send({ token: randomBytes(32).toString('base64url') });
  expect(res.status).toBe(403);
  expect(invitations.accept).not.toHaveBeenCalled();
});
it('sets a session cookie only after successful acceptance, never returns raw grant or token', async () => {
  const { app, invitations } = setup();
  const agent = request.agent(app);
  async function accept() {
    const csrf = await agent.get('/api/v1/auth/csrf');
    return agent
      .post('/api/v1/invitations/accept')
      .set('Origin', 'http://127.0.0.1:5173')
      .set('X-CSRF-Token', (csrf.body as { csrfToken: string }).csrfToken)
      .send({ token: randomBytes(32).toString('base64url') });
  }
  invitations.accept.mockRejectedValueOnce(new HttpError('INVITATION_INVALID'));
  const failed = await accept();
  expect(failed.status).toBe(400);
  expect(failed.headers['set-cookie']).toBeUndefined();
  const grant = createSessionGrant(600);
  invitations.accept.mockResolvedValueOnce({
    grant,
    user: {
      id: randomUUID(),
      email: 'synthetic@example.test',
      displayName: 'Synthetic',
    },
    membership: {
      id: randomUUID(),
      role: 'STAFF',
      status: 'ACTIVE',
      clientId: null,
    },
    organizationId: randomUUID(),
  });
  const success = await accept();
  expect(success.status).toBe(200);
  expect(JSON.stringify(success.body)).not.toContain(grant.token);
  expect(success.headers['set-cookie']).toEqual(
    expect.arrayContaining([expect.stringContaining('dcs_session=')]),
  );
});
it('bounds public acceptance attempts before service work', async () => {
  const { app, invitations } = setup();
  let status = 0;
  for (let i = 0; i < 31; i++)
    status = (await request(app).post('/api/v1/invitations/accept').send({}))
      .status;
  expect(status).toBe(429);
  expect(invitations.accept).not.toHaveBeenCalled();
});
