import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import {
  openTestPersistence,
  clearTestData,
  ownerFixture,
} from '../support/postgres.js';
import { csrfPost } from '../support/http.js';
import { createApp } from '../../src/app.js';
import { createPasswordResetService } from '../../src/modules/auth/password-reset-service.js';
import { resetDeliveryEligible } from '../../src/modules/auth/password-reset-store.js';
import { createSessionService } from '../../src/modules/auth/session-service.js';
import { createPasswordWork } from '../../src/modules/auth/password-work.js';
import { createRegistrationService } from '../../src/modules/auth/registration-service.js';
import { createRegistrationStore } from '../../src/modules/auth/registration-store.js';
import { createClientService } from '../../src/modules/clients/client-service.js';
import { createOrganizationService } from '../../src/modules/orgs/org-service.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import {
  createSessionGrant,
  hashSessionToken,
} from '../../src/modules/auth/session-token.js';
import type { EnabledEmail } from '../../src/config/email.js';
import {
  decryptPayload,
  DeliveryError,
} from '../../src/modules/notifications/payload.js';
import { jobContext } from '../../src/modules/notifications/store.js';
import { createDeliveryRunner } from '../../src/modules/notifications/runner.js';
import { createSmtpTransport } from '../../src/modules/notifications/smtp.js';
import {
  settings,
  startSink,
  stopSink,
  cleanupSink,
} from '../../../../infra/email/local-email.js';

let opened: Awaited<ReturnType<typeof openTestPersistence>>;
const sink = settings(true);
const email: EnabledEmail = {
  enabled: true,
  host: '127.0.0.1',
  port: sink.smtpPort,
  from: 'sender@example.test',
  keyId: 'test',
  keys: { test: randomBytes(32).toString('hex') },
  pollMs: 100,
  leaseMs: 60000,
  sendTimeoutMs: 1000,
  maxAttempts: 3,
};
beforeAll(async () => {
  opened = await openTestPersistence();
});
afterEach(async () => {
  await clearTestData(opened.persistence);
});
afterAll(async () => {
  await opened?.persistence.close();
});
const db = () => opened.persistence.client;
const config = () => ({ ...opened.config, email });
const service = () => createPasswordResetService(db(), config());
const password = 'Replacement synthetic passphrase!';
async function account() {
  const input = ownerFixture('reset');
  const user = await db().user.create({
    data: {
      email: input.email,
      displayName: input.name,
      passwordHash: await hashPassword(input.password),
    },
  });
  return { user, input };
}
async function issue(address: string) {
  await service().request(address);
  const job = await db().accountNotificationJob.findFirstOrThrow({
    where: { user: { email: address } },
    orderBy: { createdAt: 'desc' },
  });
  const context = {
    ...job,
    lane: 'account' as const,
    scopeId: job.userId,
    sourceId: job.resetTokenId,
  };
  const payload = decryptPayload(email, jobContext(context), job.payload!);
  return { job, context, payload, token: payload.token };
}
async function ageTokens() {
  await db().passwordResetToken.updateMany({
    data: { createdAt: new Date(Date.now() - 120000) },
  });
}
function app(enabled = true) {
  return createApp({
    config: config(),
    database: opened.persistence,
    logger: () => {},
    resets: createPasswordResetService(
      db(),
      enabled ? config() : opened.config,
    ),
    sessions: createSessionService(db()),
    clients: createClientService(db()),
    organizations: createOrganizationService(db()),
    registerOwner: createRegistrationService(createRegistrationStore(db())),
  });
}
it('returns equivalent safe HTTP responses, unavailable delivery, strict input, CSRF and rate limits', async () => {
  const a = await account();
  const server = app();
  const known = await csrfPost(server, '/api/v1/auth/password-reset/request', {
    email: a.user.email.toUpperCase(),
  });
  const unknown = await csrfPost(
    server,
    '/api/v1/auth/password-reset/request',
    { email: 'unknown@example.test' },
  );
  await db().user.update({
    where: { id: a.user.id },
    data: { status: 'DISABLED' },
  });
  const disabled = await csrfPost(
    server,
    '/api/v1/auth/password-reset/request',
    { email: a.user.email },
  );
  for (const response of [known, unknown, disabled]) {
    expect(response.status).toBe(202);
    expect(response.body).toEqual(known.body);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(response.body)).not.toMatch(/token|hash|userId/);
  }
  expect(await db().accountNotificationJob.count()).toBe(1);
  expect(
    (
      await csrfPost(app(false), '/api/v1/auth/password-reset/request', {
        email: a.user.email,
      })
    ).status,
  ).toBe(503);
  expect(
    (
      await csrfPost(app(false), '/api/v1/auth/password-reset/confirm', {
        token: (await issue(a.user.email)).token,
        password,
      })
    ).status,
  ).toBe(503);
  expect(
    (
      await csrfPost(server, '/api/v1/auth/password-reset/request', {
        email: a.user.email,
        role: 'OWNER',
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await request(server)
        .post('/api/v1/auth/password-reset/request')
        .send({ email: a.user.email })
    ).status,
  ).toBe(403);
  for (let n = 0; n < 5; n++)
    await csrfPost(server, '/api/v1/auth/password-reset/confirm', {});
  const limited = await csrfPost(
    server,
    '/api/v1/auth/password-reset/request',
    { email: 'unknown@example.test' },
  );
  expect(limited.status).toBe(429);
  expect(limited.headers['retry-after']).toBe('900');
});
it('issues one encrypted account job with zero/multiple memberships; cooldown and supersession serialize requests', async () => {
  const a = await account();
  const first = await issue(a.user.email);
  expect((await db().passwordResetToken.findFirstOrThrow()).tokenHash).toBe(
    hashSessionToken(first.token),
  );
  expect(first.job.payload!.includes(first.token)).toBe(false);
  for (let n = 0; n < 2; n++) {
    const org = await db().organization.create({
      data: { name: 'Synthetic reset firm' },
    });
    await db().membership.create({
      data: { userId: a.user.id, organizationId: org.id, role: 'STAFF' },
    });
  }
  await Promise.all([
    service().request(a.user.email),
    service().request(a.user.email),
  ]);
  expect(await db().accountNotificationJob.count()).toBe(1);
  await ageTokens();
  await Promise.all([
    service().request(a.user.email),
    service().request(a.user.email),
  ]);
  expect(await db().accountNotificationJob.count()).toBe(2);
  expect(
    (
      await db().passwordResetToken.findUniqueOrThrow({
        where: { id: first.job.resetTokenId },
      })
    ).revokedAt,
  ).not.toBeNull();
  await expect(
    service().confirm({ token: first.token, password }),
  ).rejects.toMatchObject({ code: 'PASSWORD_RESET_INVALID' });
  await db().membership.updateMany({ data: { status: 'REVOKED' } });
  const current = await issue(a.user.email);
  expect(
    await db().$transaction((tx) =>
      resetDeliveryEligible(tx, current.context, current.payload),
    ),
  ).toBe(true);
  await service().confirm({ token: current.token, password });
  expect(await db().auditEvent.count()).toBe(0);
});
it('confirms once, revokes every session and other token, audits eligible workspaces and requires fresh login', async () => {
  const a = await account();
  for (let n = 0; n < 2; n++) {
    const org = await db().organization.create({
      data: { name: 'Synthetic reset firm' },
    });
    await db().membership.create({
      data: { userId: a.user.id, organizationId: org.id, role: 'STAFF' },
    });
  }
  const sessions = createSessionService(db());
  const grants = await Promise.all([
    sessions.login(a.input),
    sessions.login(a.input),
  ]);
  const i = await issue(a.user.email);
  // Model another outstanding source (e.g. retained/imported history) independently
  // of issuance supersession, so confirmation's all-other-token revocation is tested.
  const otherGrant = createSessionGrant(600);
  const otherToken = await db().passwordResetToken.create({
    data: {
      userId: a.user.id,
      tokenHash: otherGrant.tokenHash,
      expiresAt: otherGrant.expiresAt,
    },
  });
  const results = await Promise.allSettled([
    service().confirm({ token: i.token, password }),
    service().confirm({ token: i.token, password }),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  expect(results.find((r) => r.status === 'rejected')).toMatchObject({
    status: 'rejected',
    reason: { code: 'PASSWORD_RESET_INVALID' },
  });
  expect(
    (
      await db().passwordResetToken.findUniqueOrThrow({
        where: { id: otherToken.id },
      })
    ).revokedAt,
  ).not.toBeNull();
  await expect(
    service().confirm({ token: otherGrant.token, password }),
  ).rejects.toMatchObject({ code: 'PASSWORD_RESET_INVALID' });
  for (const grant of grants)
    expect(await sessions.findSession(grant.token)).toBeNull();
  expect(await db().session.count({ where: { revokedAt: null } })).toBe(0);
  expect(
    await db().auditEvent.count({ where: { action: 'auth.password_reset' } }),
  ).toBe(2);
  await expect(sessions.login(a.input)).rejects.toMatchObject({
    code: 'INVALID_CREDENTIALS',
  });
  expect(
    await sessions.login({ email: a.user.email, password }),
  ).toHaveProperty('token');
  await expect(
    service().confirm({ token: i.token, password }),
  ).rejects.toMatchObject({ code: 'PASSWORD_RESET_INVALID' });
});
it('rejects expired, revoked, disabled and unknown tokens and clears cookies after successful HTTP confirmation', async () => {
  const a = await account();
  const i = await issue(a.user.email);
  const original = await db().passwordResetToken.findFirstOrThrow();
  await db().passwordResetToken.update({
    where: { id: original.id },
    data: {
      expiresAt: new Date(Date.now() - 1),
      createdAt: new Date(Date.now() - 120000),
    },
  });
  await expect(
    service().confirm({ token: i.token, password }),
  ).rejects.toMatchObject({ code: 'PASSWORD_RESET_INVALID' });
  await db().passwordResetToken.update({
    where: { id: original.id },
    data: { expiresAt: original.expiresAt, revokedAt: new Date() },
  });
  await expect(
    service().confirm({ token: i.token, password }),
  ).rejects.toMatchObject({ code: 'PASSWORD_RESET_INVALID' });
  await db().passwordResetToken.update({
    where: { id: original.id },
    data: { revokedAt: null },
  });
  await db().user.update({
    where: { id: a.user.id },
    data: { status: 'DISABLED' },
  });
  await expect(
    service().confirm({ token: i.token, password }),
  ).rejects.toMatchObject({ code: 'PASSWORD_RESET_INVALID' });
  await db().user.update({
    where: { id: a.user.id },
    data: { status: 'ACTIVE' },
  });
  const server = app();
  expect(
    (
      await csrfPost(server, '/api/v1/auth/password-reset/confirm', {
        token: randomBytes(32).toString('base64url'),
        password,
      })
    ).status,
  ).toBe(400);
  const response = await csrfPost(
    server,
    '/api/v1/auth/password-reset/confirm',
    { token: i.token, password },
  );
  expect(response.status).toBe(204);
  expect(String(response.headers['set-cookie']).includes('dcs_session=;')).toBe(
    true,
  );
  expect(await db().session.count()).toBe(0);
});
it('rolls back issuance/enqueue and password/consumption/session changes on database failure', async () => {
  const a = await account();
  const grant = await createSessionService(db()).login(a.input);
  await db().$executeRawUnsafe(
    "CREATE FUNCTION issue34_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'SYNTHETIC_RESET_FAILURE'; END $$",
  );
  try {
    await db().$executeRawUnsafe(
      'CREATE TRIGGER issue34_enqueue BEFORE INSERT ON account_notification_jobs FOR EACH ROW EXECUTE FUNCTION issue34_fail()',
    );
    await expect(service().request(a.user.email)).rejects.toThrow();
    expect(await db().passwordResetToken.count()).toBe(0);
    await db().$executeRawUnsafe(
      'DROP TRIGGER issue34_enqueue ON account_notification_jobs',
    );
    const i = await issue(a.user.email);
    const org = await db().organization.create({
      data: { name: 'Synthetic rollback firm' },
    });
    await db().membership.create({
      data: { userId: a.user.id, organizationId: org.id, role: 'STAFF' },
    });
    await db().$executeRawUnsafe(
      'CREATE TRIGGER issue34_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION issue34_fail()',
    );
    const response = await csrfPost(
      app(),
      '/api/v1/auth/password-reset/confirm',
      { token: i.token, password },
    );
    expect(response.status).toBe(500);
    expect(
      JSON.stringify(response.body).includes('SYNTHETIC_RESET_FAILURE'),
    ).toBe(false);
    expect(
      (await db().passwordResetToken.findFirstOrThrow()).consumedAt,
    ).toBeNull();
    expect(
      (await db().user.findUniqueOrThrow({ where: { id: a.user.id } }))
        .passwordHash,
    ).toBe(a.user.passwordHash);
    expect(
      await createSessionService(db()).findSession(grant.token),
    ).not.toBeNull();
  } finally {
    await db().$executeRawUnsafe(
      'DROP TRIGGER IF EXISTS issue34_enqueue ON account_notification_jobs',
    );
    await db().$executeRawUnsafe(
      'DROP TRIGGER IF EXISTS issue34_audit ON audit_events',
    );
    await db().$executeRawUnsafe('DROP FUNCTION issue34_fail()');
  }
});
it('synchronizes old-password login verification with real reset, in both commit orders', async () => {
  const a = await account();
  const i = await issue(a.user.email);
  let mark!: () => void, resume!: () => void;
  const verified = new Promise<void>((r) => {
    mark = r;
  });
  const paused = new Promise<void>((r) => {
    resume = r;
  });
  const sessions = createSessionService(
    db(),
    600,
    createPasswordWork(),
    async (hash, supplied) => {
      const valid = await argon2.verify(hash, supplied);
      mark();
      await paused;
      return valid;
    },
  );
  const login = sessions.login(a.input).then(
    () => 'created',
    (error: unknown) => error,
  );
  try {
    await verified;
    await service().confirm({ token: i.token, password });
  } finally {
    resume();
  }
  expect(await login).toMatchObject({ code: 'INVALID_CREDENTIALS' });
  expect(await db().session.count({ where: { revokedAt: null } })).toBe(0);
  // Reverse ordering: hold reset immediately before acquiring the User lock.
  await ageTokens();
  const next = await issue(a.user.email);
  let resetReady!: () => void, resumeReset!: () => void;
  const ready = new Promise<void>((r) => {
    resetReady = r;
  });
  const pauseReset = new Promise<void>((r) => {
    resumeReset = r;
  });
  const reset = createPasswordResetService(
    db(),
    config(),
    createPasswordWork(),
    async (supplied) => {
      const hash = await hashPassword(supplied);
      resetReady();
      await pauseReset;
      return hash;
    },
  );
  const resetting = reset.confirm({
    token: next.token,
    password: a.input.password,
  });
  let grant;
  try {
    await ready;
    grant = await createSessionService(db()).login({
      email: a.user.email,
      password,
    });
  } finally {
    resumeReset();
  }
  await resetting;
  expect(await createSessionService(db()).findSession(grant.token)).toBeNull();
});
it('skips superseded/expired/consumed/disabled reset mail and durably retries current account delivery', async () => {
  const a = await account();
  const old = await issue(a.user.email);
  await ageTokens();
  const current = await issue(a.user.email);
  const expiredAccount = await account(),
    usedAccount = await account(),
    disabledAccount = await account();
  const expired = await issue(expiredAccount.user.email),
    used = await issue(usedAccount.user.email),
    disabled = await issue(disabledAccount.user.email);
  await db().passwordResetToken.update({
    where: { id: expired.job.resetTokenId },
    data: {
      createdAt: new Date(Date.now() - 120000),
      expiresAt: new Date(Date.now() - 1),
    },
  });
  await service().confirm({ token: used.token, password });
  await db().user.update({
    where: { id: disabledAccount.user.id },
    data: { status: 'DISABLED' },
  });
  let sends = 0;
  const runner = createDeliveryRunner(
    opened.persistence,
    email,
    {
      send() {
        sends++;
        return Promise.reject(new DeliveryError('SMTP_TEMPORARY'));
      },
      close() {},
    },
    { 'account:PASSWORD_RESET': resetDeliveryEligible },
    () => {},
  );
  try {
    for (let n = 0; n < 5; n++) await runner.tick();
  } finally {
    await runner.stop();
  }
  expect(sends).toBe(1);
  for (const i of [old, expired, used, disabled])
    expect(
      (
        await db().accountNotificationJob.findUniqueOrThrow({
          where: { id: i.job.id },
        })
      ).state,
    ).toBe('SKIPPED');
  const pending = await db().accountNotificationJob.findUniqueOrThrow({
    where: { id: current.job.id },
  });
  expect(pending.state).toBe('PENDING');
  expect(pending.attempts).toBe(1);
  expect(pending.payload).not.toBeNull();
  await db().accountNotificationJob.update({
    where: { id: pending.id },
    data: { scheduledAt: new Date() },
  });
  await startSink(sink);
  const smtp = createDeliveryRunner(
    opened.persistence,
    email,
    createSmtpTransport(email, opened.config.appOrigin),
    { 'account:PASSWORD_RESET': resetDeliveryEligible },
    () => {},
  );
  try {
    await smtp.tick();
    expect(
      (
        await db().accountNotificationJob.findUniqueOrThrow({
          where: { id: pending.id },
        })
      ).state,
    ).toBe('SENT');
    const messages = (await fetch(
      `http://127.0.0.1:${sink.uiPort}/api/v1/messages`,
    ).then((r) => r.json())) as { messages: { ID: string }[] };
    expect(messages.messages).toHaveLength(1);
    const capture = (await fetch(
      `http://127.0.0.1:${sink.uiPort}/api/v1/message/${messages.messages[0]!.ID}`,
    ).then((r) => r.json())) as { Text: string };
    expect(
      capture.Text.includes(
        `${opened.config.appOrigin}/password-reset/confirm#token=${current.token}`,
      ),
    ).toBe(true);
  } finally {
    await smtp.stop();
    await stopSink(sink);
    await cleanupSink(sink);
  }
});

it.each([false, true])(
  'shares reset password capacity with login/registration and releases it after hash failure=%s',
  async (failHash) => {
    const a = await account();
    const issued = await issue(a.user.email);
    const work = createPasswordWork(1);
    let markHashing!: () => void;
    let releaseHash!: () => void;
    const hashing = new Promise<void>((resolve) => {
      markHashing = resolve;
    });
    const paused = new Promise<void>((resolve) => {
      releaseHash = resolve;
    });
    let firstHash = true;
    const resets = createPasswordResetService(
      db(),
      config(),
      work,
      async (supplied) => {
        if (firstHash) {
          firstHash = false;
          markHashing();
          await paused;
          if (failHash) throw new Error('SYNTHETIC_HASH_FAILURE');
        }
        return hashPassword(supplied);
      },
    );
    const sessions = createSessionService(db(), 600, work);
    const register = createRegistrationService(
      createRegistrationStore(db()),
      hashPassword,
      work,
    );
    const confirming = resets.confirm({ token: issued.token, password }).then(
      () => ({ status: 'confirmed' as const }),
      (error: unknown) => ({ status: 'failed' as const, error }),
    );
    try {
      await hashing;
      await expect(sessions.login(a.input)).rejects.toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
      });
      await expect(register(ownerFixture('capacity'))).rejects.toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
      });
      await expect(
        resets.confirm({ token: issued.token, password }),
      ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    } finally {
      releaseHash();
      await confirming;
    }
    const result = await confirming;
    if (failHash)
      expect(result).toMatchObject({
        status: 'failed',
        error: { message: 'SYNTHETIC_HASH_FAILURE' },
      });
    else expect(result).toEqual({ status: 'confirmed' });
    // Both other auth flows and reset itself can use the same capacity afterward.
    expect(
      await sessions.login({
        email: a.user.email,
        password: failHash ? a.input.password : password,
      }),
    ).toHaveProperty('token');
    if (failHash) {
      expect(
        (
          await db().passwordResetToken.findUniqueOrThrow({
            where: { id: issued.job.resetTokenId },
          })
        ).consumedAt,
      ).toBeNull();
      await resets.confirm({ token: issued.token, password });
    } else {
      await ageTokens();
      const next = await issue(a.user.email);
      await resets.confirm({ token: next.token, password });
    }
    expect(await db().session.count({ where: { revokedAt: null } })).toBe(0);
  },
);
