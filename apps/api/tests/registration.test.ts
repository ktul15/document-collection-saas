import { csrfPost } from './support/http.js';
import { createSessionGrant } from '../src/modules/auth/session-token.js';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { createRegistrationService } from '../src/modules/auth/registration-service.js';
import type { RegistrationStore } from '../src/modules/auth/registration-store.js';
import { dependencies } from './helpers.js';

const payload = {
  name: ' Demo Owner ',
  email: ' OWNER@EXAMPLE.TEST ',
  password: '  synthetic password  ',
  organizationName: ' Demo Firm ',
};
it('normalizes allowed fields while preserving password bytes', async () => {
  const dep = dependencies();
  dep.registerOwner.mockResolvedValue({
    grant: createSessionGrant(604800),
    user: { id: 'u', email: 'owner@example.test', displayName: 'Demo Owner' },
    organization: {
      id: 'o',
      name: 'Demo Firm',
      timezone: 'UTC',
      remindersEnabled: true,
    },
    membership: { id: 'm', role: 'OWNER', status: 'ACTIVE' },
  });
  const response = await csrfPost(
    createApp(dep),
    '/api/v1/auth/register',
    payload,
  );
  expect(response.status).toBe(201);
  expect(dep.registerOwner).toHaveBeenCalledWith(
    {
      ...payload,
      name: 'Demo Owner',
      email: 'owner@example.test',
      organizationName: 'Demo Firm',
    },
    undefined,
  );
  expect(response.headers['set-cookie']).toBeDefined();
  expect(response.headers['cache-control']).toBe('no-store');
});
it('rejects invalid and privileged input without reflecting secrets or calling persistence', async () => {
  const dep = dependencies();
  const app = createApp(dep);
  for (const body of [
    { ...payload, role: 'OWNER' },
    { ...payload, password: 'short' },
    { ...payload, email: 'not email' },
    { ...payload, name: ' ' },
    { ...payload, organizationName: 'x'.repeat(161) },
    { ...payload, password: 'x'.repeat(129) },
    {},
  ]) {
    const response = await csrfPost(app, '/api/v1/auth/register', body);
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      error: { code: 'VALIDATION_ERROR' },
    });
    expect(JSON.stringify(response.body)).not.toContain(payload.password);
  }
  expect(dep.registerOwner).not.toHaveBeenCalled();
  expect(dep.lines.join('')).not.toContain(payload.password);
});
it('limits attempts before invoking registration and ignores spoofed forwarded IPs', async () => {
  const dep = dependencies();
  const app = createApp(dep);
  for (let index = 0; index < 10; index++)
    expect((await csrfPost(app, '/api/v1/auth/register', {})).status).toBe(422);
  const response = await csrfPost(app, '/api/v1/auth/register', payload);
  expect(response.status).toBe(429);
  expect(response.headers['retry-after']).toBe('900');
  expect(dep.registerOwner).not.toHaveBeenCalled();
});
it('bounds concurrent hashing, releases capacity after failure, and hashes before storage', async () => {
  const failures: ((error: Error) => void)[] = [];
  const hash = vi
    .fn<(password: string) => Promise<string>>()
    .mockImplementation(
      () =>
        new Promise((_resolve, fail) => {
          failures.push(fail);
        }),
    );
  const store = vi.fn<RegistrationStore>();
  const register = createRegistrationService(store, hash);
  const first = register(payload);
  const second = register(payload);
  await expect(register(payload)).rejects.toMatchObject({
    code: 'SERVICE_UNAVAILABLE',
  });
  expect(store).not.toHaveBeenCalled();
  const settled = Promise.allSettled([first, second]);
  failures.forEach((fail) => fail(new Error('hash failure')));
  expect((await settled).every((result) => result.status === 'rejected')).toBe(
    true,
  );
  hash.mockResolvedValue('synthetic hash');
  store.mockRejectedValue(new Error('store failure'));
  await expect(register(payload)).rejects.toThrow('store failure');
  expect(store).toHaveBeenCalledWith(
    payload,
    'synthetic hash',
    expect.objectContaining({
      tokenHash: expect.any(String) as unknown,
      expiresAt: expect.any(Date) as unknown,
    }),
    undefined,
  );
});

it('generates independent salts with encoded parameters and verifies the original password', async () => {
  const { hashPassword } = await import('../src/modules/auth/password.js');
  const { default: argon2 } = await import('argon2');
  const first = await hashPassword(payload.password);
  const second = await hashPassword(payload.password);
  expect(first).not.toBe(second);
  expect(await argon2.verify(first, payload.password)).toBe(true);
  expect(await argon2.verify(first, 'different synthetic password')).toBe(
    false,
  );
});
