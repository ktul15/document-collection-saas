import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { dependencies } from './helpers.js';
import {
  createSessionGrant,
  validSessionToken,
} from '../src/modules/auth/session-token.js';
import type { AuthenticatedSession } from '../src/modules/auth/session-service.js';

const origin = 'http://127.0.0.1:5173';
const login = { email: 'owner@example.test', password: 'synthetic password' };
function cookies(response: { headers: Record<string, unknown> }) {
  const values = response.headers['set-cookie'];
  return (Array.isArray(values) ? (values as string[]) : [])
    .map((v) => v.split(';')[0])
    .join('; ');
}
function proof(response: { body: unknown }) {
  return (response.body as { csrfToken: string }).csrfToken;
}
function principal(grant = createSessionGrant(604800)): AuthenticatedSession {
  return {
    id: 'session',
    userId: 'user',
    tokenHash: grant.tokenHash,
    expiresAt: grant.expiresAt,
    identity: {
      user: { id: 'user', displayName: 'Owner', email: login.email },
      session: { expiresAt: grant.expiresAt.toISOString() },
      workspaces: [],
    },
  };
}
it('rejects missing/wrong/null origins, missing proofs and cross-site bootstrap before credentials', async () => {
  const dep = dependencies();
  const app = createApp(dep);
  const boot = await request(app).get('/api/v1/auth/csrf');
  for (const candidate of [undefined, 'null', 'https://unrelated.test']) {
    let operation = request(app)
      .post('/api/v1/auth/login')
      .set('Cookie', cookies(boot))
      .set('X-CSRF-Token', proof(boot));
    if (candidate) operation = operation.set('Origin', candidate);
    expect((await operation.send(login)).status).toBe(403);
  }
  expect(
    (
      await request(app)
        .post('/api/v1/auth/register')
        .set('Origin', origin)
        .send(login)
    ).status,
  ).toBe(403);
  expect(
    (await request(app).get('/api/v1/auth/csrf').set('Origin', 'null')).status,
  ).toBe(403);
  expect(
    (
      await request(app)
        .get('/api/v1/auth/csrf')
        .set('Sec-Fetch-Site', 'cross-site')
    ).status,
  ).toBe(403);
  expect(dep.sessions.login).not.toHaveBeenCalled();
  expect(dep.registerOwner).not.toHaveBeenCalled();
});
it('reuses anonymous context/proof across tabs and rotates binding on authentication', async () => {
  const dep = dependencies();
  const app = createApp(dep);
  const boot = await request(app).get('/api/v1/auth/csrf');
  const again = await request(app)
    .get('/api/v1/auth/csrf')
    .set('Cookie', cookies(boot));
  expect(proof(again)).toBe(proof(boot));
  expect(again.headers['set-cookie']).not.toEqual(
    expect.arrayContaining([expect.stringContaining('dcs_anon=')]),
  );
  const grant = createSessionGrant(604800);
  dep.sessions.findSession.mockImplementation((token) =>
    Promise.resolve(token === grant.token ? principal(grant) : null),
  );
  dep.sessions.login.mockResolvedValue(grant);
  const logged = await request(app)
    .post('/api/v1/auth/login')
    .set('Origin', origin)
    .set('Cookie', cookies(boot))
    .set('X-CSRF-Token', proof(boot))
    .send(login);
  expect(logged.status).toBe(200);
  expect(JSON.stringify(logged.body)).not.toContain(grant.token);
  const stale = await request(app)
    .post('/api/v1/auth/logout')
    .set('Origin', origin)
    .set('Cookie', `dcs_session=${grant.token}; ${cookies(boot)}`)
    .set('X-CSRF-Token', proof(boot));
  expect(stale.status).toBe(403);
  expect(dep.sessions.logout).not.toHaveBeenCalled();
  const fresh = await request(app)
    .get('/api/v1/auth/csrf')
    .set('Cookie', `dcs_session=${grant.token}`);
  const logout = await request(app)
    .post('/api/v1/auth/logout')
    .set('Origin', origin)
    .set('Cookie', `dcs_session=${grant.token}; ${cookies(fresh)}`)
    .set('X-CSRF-Token', proof(fresh));
  expect(logout.status).toBe(204);
  expect(logout.headers['set-cookie']).toEqual(
    expect.arrayContaining([expect.stringContaining('dcs_session=;')]),
  );
});
it('rejects duplicate cookies, mismatched proofs, forged/expired anonymous contexts and malformed sessions safely', async () => {
  const dep = dependencies();
  const app = createApp(dep);
  const first = await request(app).get('/api/v1/auth/csrf');
  const other = await request(app).get('/api/v1/auth/csrf');
  const denied = await request(app)
    .post('/api/v1/auth/login')
    .set('Origin', origin)
    .set('Cookie', cookies(first))
    .set('X-CSRF-Token', proof(other))
    .send(login);
  expect(denied.status).toBe(403);
  expect(
    (
      await request(app)
        .get('/api/v1/auth/me')
        .set('Cookie', 'dcs_session=one; dcs_session=two')
    ).status,
  ).toBe(403);
  expect(
    (
      await request(app)
        .get('/api/v1/auth/me')
        .set('Cookie', 'dcs_session=one; dcs_session =two')
    ).status,
  ).toBe(403);
  for (const malformed of ['j:{}', 'a'.repeat(200), '%ZZ', 's:forged']) {
    const me = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', `dcs_session=${malformed}`);
    expect(me.status).toBe(401);
  }
  const forged = await request(app)
    .post('/api/v1/auth/login')
    .set('Origin', origin)
    .set(
      'Cookie',
      `dcs_anon=forged; ${cookies(first)
        .split('; ')
        .filter((c) => !c.startsWith('dcs_anon='))
        .join('; ')}`,
    )
    .set('X-CSRF-Token', proof(first))
    .send(login);
  expect(forged.status).toBe(403);
  const malformedCsrf = await request(app)
    .get('/api/v1/auth/csrf')
    .set('Cookie', 'dcs_csrf=j:{}');
  expect(malformedCsrf.status).toBe(200);
  expect(dep.sessions.findSession).not.toHaveBeenCalled();
});
it('invalidates authentication-bound proofs for a different session and rejects non-JSON login', async () => {
  const dep = dependencies();
  const app = createApp(dep);
  const a = createSessionGrant(604800),
    b = createSessionGrant(604800);
  dep.sessions.findSession.mockImplementation((token) =>
    Promise.resolve(principal(token === a.token ? a : b)),
  );
  const first = await request(app)
    .get('/api/v1/auth/csrf')
    .set('Cookie', `dcs_session=${a.token}`);
  const denied = await request(app)
    .post('/api/v1/auth/logout')
    .set('Cookie', `dcs_session=${b.token}; ${cookies(first)}`)
    .set('Origin', origin)
    .set('X-CSRF-Token', proof(first));
  expect(denied.status).toBe(403);
  const nonJson = await request(app)
    .post('/api/v1/auth/login')
    .set('Cookie', `dcs_session=${a.token}; ${cookies(first)}`)
    .set('Origin', origin)
    .set('X-CSRF-Token', proof(first))
    .type('form')
    .send(login);
  expect(nonJson.status).toBe(415);
});
it('sets production Host cookies with Secure/HttpOnly/Lax and clears matching attributes', async () => {
  const dep = dependencies();
  dep.config.environment = 'production';
  dep.config.appOrigin = 'https://example.test';
  const app = createApp(dep);
  const boot = await request(app).get('/api/v1/auth/csrf');
  expect(boot.headers['cache-control']).toBe('no-store');
  for (const cookie of boot.headers['set-cookie'] as unknown as string[]) {
    expect(cookie).toMatch(/^__Host-dcs_/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).not.toContain('Domain=');
  }
  const grant = createSessionGrant(604800);
  dep.sessions.login.mockResolvedValue(grant);
  dep.sessions.findSession.mockResolvedValue(principal(grant));
  const logged = await request(app)
    .post('/api/v1/auth/login')
    .set('Origin', dep.config.appOrigin)
    .set('Cookie', cookies(boot))
    .set('X-CSRF-Token', proof(boot))
    .send(login);
  expect(logged.status).toBe(200);
  expect(logged.headers['set-cookie']).toEqual(
    expect.arrayContaining([
      expect.stringMatching(
        /^__Host-dcs_session=.*; Path=\/; Expires=.*; HttpOnly; Secure; SameSite=Lax$/,
      ),
    ]),
  );
  const fresh = await request(app)
    .get('/api/v1/auth/csrf')
    .set('Cookie', `__Host-dcs_session=${grant.token}`);
  const loggedOut = await request(app)
    .post('/api/v1/auth/logout')
    .set('Origin', dep.config.appOrigin)
    .set('Cookie', `__Host-dcs_session=${grant.token}; ${cookies(fresh)}`)
    .set('X-CSRF-Token', proof(fresh));
  expect(loggedOut.status).toBe(204);
  expect(loggedOut.headers['set-cookie']).toEqual(
    expect.arrayContaining([
      expect.stringMatching(
        /^__Host-dcs_session=; Path=\/; Expires=.*; HttpOnly; Secure; SameSite=Lax$/,
      ),
    ]),
  );
  expect(validSessionToken(grant.token)).toBe(true);
});
it('allows idempotent anonymous logout and validates login schema without invoking password verification', async () => {
  const dep = dependencies();
  const agent = request.agent(createApp(dep));
  const boot = await agent.get('/api/v1/auth/csrf');
  const invalid = await agent
    .post('/api/v1/auth/login')
    .set('Origin', origin)
    .set('X-CSRF-Token', proof(boot))
    .send({ ...login, role: 'OWNER' });
  expect(invalid.status).toBe(422);
  expect(dep.sessions.login).not.toHaveBeenCalled();
  expect(
    (
      await agent
        .post('/api/v1/auth/logout')
        .set('Origin', origin)
        .set('X-CSRF-Token', proof(boot))
    ).status,
  ).toBe(204);
});

it('rejects an expired signed anonymous context even when its CSRF cookie is replayed', async () => {
  const dep = dependencies();
  const app = createApp(dep);
  const boot = await request(app).get('/api/v1/auth/csrf');
  const clock = vi
    .spyOn(Date, 'now')
    .mockReturnValue(Date.now() + 31 * 60 * 1000);
  try {
    const denied = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .set('Cookie', cookies(boot))
      .set('X-CSRF-Token', proof(boot))
      .send(login);
    expect(denied.status).toBe(403);
    expect(dep.sessions.login).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

it('bounds login and CSRF bootstrap attempts even with spoofed forwarded addresses', async () => {
  const dep = dependencies();
  const app = createApp(dep);
  const agent = request.agent(app);
  const boot = await agent.get('/api/v1/auth/csrf');
  for (let index = 0; index < 20; index++) {
    expect(
      (
        await agent
          .post('/api/v1/auth/login')
          .set('Origin', origin)
          .set('X-CSRF-Token', proof(boot))
          .set('X-Forwarded-For', `198.51.100.${index + 1}`)
          .send({})
      ).status,
    ).toBe(422);
  }
  const limit = await agent
    .post('/api/v1/auth/login')
    .set('Origin', origin)
    .set('X-CSRF-Token', proof(boot))
    .send(login);
  expect(limit.status).toBe(429);
  expect(limit.headers['retry-after']).toBe('900');
  expect(dep.sessions.login).not.toHaveBeenCalled();
  // The first bootstrap above consumed one slot.
  for (let index = 1; index < 120; index++)
    expect((await agent.get('/api/v1/auth/csrf')).status).toBe(200);
  expect((await agent.get('/api/v1/auth/csrf')).status).toBe(429);
});
