import { createClientService } from '../../src/modules/clients/client-service.js';
import { createOrganizationService } from '../../src/modules/orgs/org-service.js';
import { csrfPost } from '../support/http.js';
import { createSessionService } from '../../src/modules/auth/session-service.js';
import argon2 from 'argon2';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { openTestPersistence, clearTestData } from '../support/postgres.js';
import { createApp } from '../../src/app.js';
import type { parseConfiguration } from '../../src/config/environment.js';
import type { createDatabase } from '../../src/infrastructure/database/connection.js';
import { createLogger } from '../../src/runtime/logger.js';
import { createRegistrationStore } from '../../src/modules/auth/registration-store.js';
import { createRegistrationService } from '../../src/modules/auth/registration-service.js';

let db: ReturnType<typeof createDatabase>;
let config: ReturnType<typeof parseConfiguration>;
const lines: string[] = [];
const password = '  Synthetic password for issue6  ';
const payload = {
  name: ' Synthetic Owner ',
  email: ' ISSUE6.OWNER@EXAMPLE.TEST ',
  password,
  organizationName: 'Issue6 Synthetic Firm',
};
function app(
  registerOwner = createRegistrationService(createRegistrationStore(db.client)),
) {
  return createApp({
    clients: createClientService(db.client),
    config,
    organizations: createOrganizationService(db.client),
    database: db,
    registerOwner,
    sessions: createSessionService(db.client),
    logger: createLogger('api', (line) => lines.push(line)),
  });
}
beforeAll(async () => {
  const opened = await openTestPersistence();
  config = opened.config;
  db = opened.persistence;
});
afterEach(async () => {
  await clearTestData(db);
  lines.length = 0;
});
afterAll(async () => {
  await db?.close();
});
it('persists exactly one linked owner set with verifiable salted Argon2id and safe response', async () => {
  const response = await csrfPost(app(), '/api/v1/auth/register', payload);
  expect(response.status).toBe(201);
  expect(Object.keys(response.body as Record<string, unknown>).sort()).toEqual([
    'membership',
    'organization',
    'user',
  ]);
  expect(
    Object.keys(
      (response.body as { user: Record<string, unknown> }).user,
    ).sort(),
  ).toEqual(['displayName', 'email', 'id']);
  expect(
    Object.keys(
      (response.body as { membership: Record<string, unknown> }).membership,
    ).sort(),
  ).toEqual(['id', 'role', 'status']);
  expect(
    Object.keys(
      (response.body as { organization: Record<string, unknown> }).organization,
    ).sort(),
  ).toEqual(['id', 'name', 'remindersEnabled', 'timezone']);
  const user = await db.client.user.findUniqueOrThrow({
    where: { email: 'issue6.owner@example.test' },
    include: { memberships: { include: { organization: true } } },
  });
  expect(user.memberships).toHaveLength(1);
  expect(user.memberships[0]).toMatchObject({
    role: 'OWNER',
    status: 'ACTIVE',
    organization: {
      name: payload.organizationName,
      timezone: 'UTC',
      remindersEnabled: true,
    },
  });
  expect(user.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  expect(await argon2.verify(user.passwordHash, password)).toBe(true);
  expect(await argon2.verify(user.passwordHash, password.trim())).toBe(false);
  expect(await db.client.user.count()).toBe(1);
  expect(await db.client.organization.count()).toBe(1);
  expect(await db.client.membership.count()).toBe(1);
  expect(await db.client.session.count()).toBe(1);
  expect(response.headers['set-cookie']).toBeDefined();
  expect(JSON.stringify(response.body) + lines.join('')).not.toContain(
    password,
  );
  expect(JSON.stringify(response.body) + lines.join('')).not.toContain(
    user.passwordHash,
  );
});
it('handles concurrent normalized duplicates without orphan organizations', async () => {
  const instance = app();
  const results = await Promise.all(
    [payload, { ...payload, email: 'issue6.owner@example.test' }].map((body) =>
      csrfPost(instance, '/api/v1/auth/register', body),
    ),
  );
  expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
  expect(results.find((result) => result.status === 409)?.body).toMatchObject({
    error: { code: 'EMAIL_ALREADY_REGISTERED' },
  });
  const repeat = await csrfPost(instance, '/api/v1/auth/register', payload);
  expect(repeat.status).toBe(409);
  expect(await db.client.user.count()).toBe(1);
  expect(await db.client.organization.count()).toBe(1);
  expect(await db.client.membership.count()).toBe(1);
  expect(await db.client.auditEvent.count()).toBe(1);
});
it('rejects invalid registration without database writes', async () => {
  const response = await csrfPost(app(), '/api/v1/auth/register', {
    ...payload,
    organizationId: 'forged',
    password: 'short',
  });
  expect(response.status).toBe(422);
  expect(response.body).toMatchObject({ error: { fields: ['password'] } });
  expect(await db.client.user.count()).toBe(0);
  expect(await db.client.organization.count()).toBe(0);
});
it('rolls back user and organization when the final membership write fails', async () => {
  await db.client.$executeRawUnsafe(
    "CREATE FUNCTION issue6_reject_membership() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'SYNTHETIC_PRIVATE_FAILURE'; END $$",
  );
  try {
    await db.client.$executeRawUnsafe(
      'CREATE TRIGGER issue6_failure BEFORE INSERT ON memberships FOR EACH ROW EXECUTE FUNCTION issue6_reject_membership()',
    );
    const response = await csrfPost(app(), '/api/v1/auth/register', payload);
    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ error: { code: 'INTERNAL_ERROR' } });
    expect(JSON.stringify(response.body) + lines.join('')).not.toMatch(
      /SYNTHETIC_PRIVATE_FAILURE|argon2id|Synthetic password/,
    );
    expect(await db.client.user.count()).toBe(0);
    expect(await db.client.organization.count()).toBe(0);
    expect(await db.client.membership.count()).toBe(0);
  } finally {
    await db.client.$executeRawUnsafe(
      'DROP TRIGGER IF EXISTS issue6_failure ON memberships',
    );
    await db.client.$executeRawUnsafe(
      'DROP FUNCTION issue6_reject_membership()',
    );
  }
});
it('handles hashing failure without persistence or sensitive diagnostics', async () => {
  const register = createRegistrationService(
    createRegistrationStore(db.client),
    () => Promise.reject(new Error(password)),
  );
  const response = await csrfPost(
    app(register),
    '/api/v1/auth/register',
    payload,
  );
  expect(response.status).toBe(500);
  expect(JSON.stringify(response.body) + lines.join('')).not.toContain(
    password,
  );
  expect(await db.client.user.count()).toBe(0);
  expect(await db.client.organization.count()).toBe(0);
});
