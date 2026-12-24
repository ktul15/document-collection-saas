import { createClientService } from '../../src/modules/clients/client-service.js';
import { createOrganizationService } from '../../src/modules/orgs/org-service.js';
import request from 'supertest';
import argon2 from 'argon2';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import {
  openTestPersistence,
  clearTestData,
  ownerFixture,
} from '../support/postgres.js';
import { createApp } from '../../src/app.js';
import { createRegistrationService } from '../../src/modules/auth/registration-service.js';
import { createRegistrationStore } from '../../src/modules/auth/registration-store.js';
import { createSessionService } from '../../src/modules/auth/session-service.js';
import { createPasswordWork } from '../../src/modules/auth/password-work.js';
import { hashSessionToken } from '../../src/modules/auth/session-token.js';
import {
  hashPassword,
  dummyPasswordHash,
} from '../../src/modules/auth/password.js';
import { lockUser } from '../../src/modules/auth/session-store.js';
import { csrfPost } from '../support/http.js';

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
const origin = 'http://127.0.0.1:5173';
function services() {
  const work = createPasswordWork();
  const db = opened.persistence.client;
  return {
    registerOwner: createRegistrationService(
      createRegistrationStore(db),
      hashPassword,
      work,
    ),
    sessions: createSessionService(db, 604800, work),
  };
}
function app() {
  return createApp({
    clients: createClientService(opened.persistence.client),
    ...services(),
    config: opened.config,
    organizations: createOrganizationService(opened.persistence.client),
    database: opened.persistence,
    logger: () => {},
  });
}
async function owner() {
  const fixture = ownerFixture('sessions');
  const result = await services().registerOwner(fixture);
  return { fixture, ...result };
}
function proof(r: { body: unknown }) {
  return (r.body as { csrfToken: string }).csrfToken;
}
function sessionCookie(r: { headers: Record<string, unknown> }) {
  return (r.headers['set-cookie'] as string[])
    .find(
      (c) => c.startsWith('dcs_session=') && !c.startsWith('dcs_session=;'),
    )!
    .split(';')[0]!;
}
it('establishes a real hashed registration session, authenticates across requests and logs out durably', async () => {
  const server = app();
  const agent = request.agent(server);
  const fixture = ownerFixture();
  const csrf = await agent.get('/api/v1/auth/csrf');
  const created = await agent
    .post('/api/v1/auth/register')
    .set('Origin', origin)
    .set('X-CSRF-Token', proof(csrf))
    .send(fixture);
  expect(created.status).toBe(201);
  const cookie = sessionCookie(created),
    token = cookie.split('=')[1]!;
  const stored = await opened.persistence.client.session.findFirstOrThrow();
  expect(stored.tokenHash).toBe(hashSessionToken(token));
  expect(stored.tokenHash).not.toBe(token);
  expect((await agent.get('/api/v1/auth/me')).status).toBe(200);
  const rebound = await agent.get('/api/v1/auth/csrf');
  expect(
    (
      await agent
        .post('/api/v1/auth/logout')
        .set('Origin', origin)
        .set('X-CSRF-Token', proof(rebound))
    ).status,
  ).toBe(204);
  expect(
    (await request(server).get('/api/v1/auth/me').set('Cookie', cookie)).status,
  ).toBe(401);
  expect(
    (await opened.persistence.client.session.findFirstOrThrow()).revokedAt,
  ).not.toBeNull();
  const again = await agent.get('/api/v1/auth/csrf');
  expect(
    (
      await agent
        .post('/api/v1/auth/logout')
        .set('Origin', origin)
        .set('X-CSRF-Token', proof(again))
    ).status,
  ).toBe(204);
  expect(JSON.stringify(created.body)).not.toMatch(
    /grant|tokenHash|passwordHash/,
  );
});
it('verifies normalized email/exact password, rotates login and filters live membership access without cross-user leaks', async () => {
  const first = await owner(),
    second = await owner();
  const server = app();
  await opened.persistence.client.membership.create({
    data: {
      userId: first.user.id,
      organizationId: second.organization.id,
      role: 'STAFF',
    },
  });
  const agent = request.agent(server);
  const csrf = await agent.get('/api/v1/auth/csrf');
  const logged = await agent
    .post('/api/v1/auth/login')
    .set('Origin', origin)
    .set('X-CSRF-Token', proof(csrf))
    .send({
      email: first.fixture.email.toUpperCase(),
      password: first.fixture.password,
    });
  expect(logged.status).toBe(200);
  expect((logged.body as { workspaces: unknown[] }).workspaces).toHaveLength(2);
  expect(JSON.stringify(logged.body)).not.toContain(second.fixture.email);
  const oldCookie = sessionCookie(logged);
  const authProof = await agent.get('/api/v1/auth/csrf');
  const rotated = await agent
    .post('/api/v1/auth/login')
    .set('Origin', origin)
    .set('X-CSRF-Token', proof(authProof))
    .send({ email: first.fixture.email, password: first.fixture.password });
  expect(rotated.status).toBe(200);
  expect(sessionCookie(rotated)).not.toBe(oldCookie);
  expect(
    (await request(server).get('/api/v1/auth/me').set('Cookie', oldCookie))
      .status,
  ).toBe(401);
  await opened.persistence.client.membership.updateMany({
    where: { userId: first.user.id },
    data: { status: 'REVOKED' },
  });
  expect((await agent.get('/api/v1/auth/me')).body).toMatchObject({
    workspaces: [],
  });
  await opened.persistence.client.user.update({
    where: { id: first.user.id },
    data: { status: 'DISABLED' },
  });
  expect((await agent.get('/api/v1/auth/me')).status).toBe(401);
});
it('enforces absolute expiry and rejects expired/revoked/disabled sessions even before cleanup', async () => {
  const saved = await owner();
  const server = app();
  const id = (await opened.persistence.client.session.findFirstOrThrow()).id;
  await opened.persistence.client.session.update({
    where: { id },
    data: {
      createdAt: new Date(Date.now() - 3600000),
      expiresAt: new Date(Date.now() - 1),
    },
  });
  const response = await request(server)
    .get('/api/v1/auth/me')
    .set('Cookie', `dcs_session=${saved.grant.token}`);
  expect(response.status).toBe(401);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.headers['set-cookie']).toEqual(
    expect.arrayContaining([expect.stringContaining('dcs_session=;')]),
  );
  expect(await opened.persistence.client.session.count()).toBe(1);
});
it('returns the same credential error for unknown, wrong-password and disabled users using bounded dummy verification', async () => {
  const saved = await owner();
  const server = app();
  const body = {
    email: saved.fixture.email,
    password: 'wrong synthetic password',
  };
  const wrong = await csrfPost(server, '/api/v1/auth/login', body);
  const unknown = await csrfPost(server, '/api/v1/auth/login', {
    ...body,
    email: 'unknown@example.test',
  });
  await opened.persistence.client.user.update({
    where: { id: saved.user.id },
    data: { status: 'DISABLED' },
  });
  const disabled = await csrfPost(server, '/api/v1/auth/login', {
    ...body,
    password: saved.fixture.password,
  });
  for (const r of [wrong, unknown, disabled]) {
    expect(r.status).toBe(401);
    expect(r.body).toMatchObject({
      error: {
        code: 'INVALID_CREDENTIALS',
        message: 'Email or password is incorrect.',
      },
    });
  }
  const verify = vi.fn().mockResolvedValue(false);
  const sessions = createSessionService(
    opened.persistence.client,
    604800,
    createPasswordWork(),
    verify,
  );
  await expect(
    sessions.login({ email: saved.fixture.email, password: 'not logged' }),
  ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  expect(verify).toHaveBeenCalledWith(dummyPasswordHash, 'not logged');
});
it('allows only one concurrent rotation of the same presented valid session', async () => {
  const saved = await owner();
  const sessions = services().sessions;
  const previous = await sessions.findSession(saved.grant.token);
  expect(previous).not.toBeNull();
  const results = await Promise.allSettled([
    sessions.login(saved.fixture, previous!),
    sessions.login(saved.fixture, previous!),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  expect(await sessions.findSession(saved.grant.token)).toBeNull();
  expect(
    await opened.persistence.client.session.count({
      where: { revokedAt: null },
    }),
  ).toBe(1);
  const actions = (await opened.persistence.client.auditEvent.findMany())
    .map((event) => event.action)
    .sort();
  expect(actions).toEqual([
    'auth.login_succeeded',
    'auth.owner_registered',
    'auth.session_replaced',
  ]);
});
it('rolls back registration/session revocation on session insertion failure and does not mislabel session uniqueness as duplicate email', async () => {
  const saved = await owner();
  const previous = await services().sessions.findSession(saved.grant.token);
  const fixture = ownerFixture('collision');
  const store = createRegistrationStore(opened.persistence.client);
  await expect(
    store(
      fixture,
      await hashPassword(fixture.password),
      saved.grant,
      previous!,
    ),
  ).rejects.not.toMatchObject({ code: 'EMAIL_ALREADY_REGISTERED' });
  expect(
    await opened.persistence.client.user.findUnique({
      where: { email: fixture.email },
    }),
  ).toBeNull();
  expect(await opened.persistence.client.organization.count()).toBe(1);
  expect(
    await services().sessions.findSession(saved.grant.token),
  ).not.toBeNull();
  await opened.persistence.client.$executeRawUnsafe(
    "CREATE FUNCTION issue28_reject_session() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'SYNTHETIC_SESSION_FAILURE'; END $$",
  );
  try {
    await opened.persistence.client.$executeRawUnsafe(
      'CREATE TRIGGER issue28_failure BEFORE INSERT ON sessions FOR EACH ROW EXECUTE FUNCTION issue28_reject_session()',
    );
    const response = await csrfPost(app(), '/api/v1/auth/register', fixture);
    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ error: { code: 'INTERNAL_ERROR' } });
    expect(JSON.stringify(response.body)).not.toContain(
      'SYNTHETIC_SESSION_FAILURE',
    );
    expect(await opened.persistence.client.user.count()).toBe(1);
    expect(await opened.persistence.client.organization.count()).toBe(1);
    expect(await opened.persistence.client.session.count()).toBe(1);
  } finally {
    await opened.persistence.client.$executeRawUnsafe(
      'DROP TRIGGER IF EXISTS issue28_failure ON sessions',
    );
    await opened.persistence.client.$executeRawUnsafe(
      'DROP FUNCTION issue28_reject_session()',
    );
  }
});
it('cannot issue an old-password session when credentials are replaced after verification', async () => {
  const saved = await owner();
  const replacement = await hashPassword('replacement synthetic passphrase');
  let markVerified!: () => void;
  let resume!: () => void;
  const verified = new Promise<void>((resolve) => {
    markVerified = resolve;
  });
  const resumeVerification = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const sessions = createSessionService(
    opened.persistence.client,
    604800,
    createPasswordWork(),
    async (hash, password) => {
      const valid = await argon2.verify(hash, password);
      markVerified();
      await resumeVerification;
      return valid;
    },
  );
  const outcome = sessions.login(saved.fixture).then(
    () => 'created',
    (error: unknown) => error,
  );
  try {
    await verified;
    await opened.persistence.client.$transaction(async (tx) => {
      await lockUser(tx, saved.user.id);
      await tx.user.update({
        where: { id: saved.user.id },
        data: { passwordHash: replacement },
      });
      await tx.session.updateMany({
        where: { userId: saved.user.id },
        data: { revokedAt: new Date() },
      });
    });
  } finally {
    resume();
  }
  expect(await outcome).toMatchObject({ code: 'INVALID_CREDENTIALS' });
  expect(
    await opened.persistence.client.session.count({
      where: { revokedAt: null },
    }),
  ).toBe(0);
});
it('revokes a login that commits before a subsequent credential replacement under the shared lock', async () => {
  const saved = await owner();
  const sessions = services().sessions;
  const logged = await sessions.login(saved.fixture);
  expect(await sessions.findSession(logged.token)).not.toBeNull();
  const replacement = await hashPassword('replacement synthetic passphrase');
  await opened.persistence.client.$transaction(async (tx) => {
    await lockUser(tx, saved.user.id);
    await tx.user.update({
      where: { id: saved.user.id },
      data: { passwordHash: replacement },
    });
    await tx.session.updateMany({
      where: { userId: saved.user.id },
      data: { revokedAt: new Date() },
    });
  });
  expect(await sessions.findSession(logged.token)).toBeNull();
});

it('shares password-work capacity between registration and login and releases it afterward', async () => {
  const saved = await owner();
  const fixture = ownerFixture('capacity');
  const work = createPasswordWork(1);
  let release!: () => void;
  const pause = new Promise<void>((resolve) => {
    release = resolve;
  });
  const register = createRegistrationService(
    createRegistrationStore(opened.persistence.client),
    async (password) => {
      await pause;
      return hashPassword(password);
    },
    work,
  );
  const sessions = createSessionService(
    opened.persistence.client,
    604800,
    work,
  );
  const registering = register(fixture);
  try {
    await expect(sessions.login(saved.fixture)).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
  } finally {
    release();
    await registering;
  }
  expect(await sessions.login(saved.fixture)).toHaveProperty('expiresAt');
});
