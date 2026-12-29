import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { workerProcess } from '../support/worker-process.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import {
  settings,
  startSink,
  stopSink,
  cleanupSink,
} from '../../../../infra/email/local-email.js';
import { openTestPersistence, clearTestData } from '../support/postgres.js';
import { createDatabase } from '../../src/infrastructure/database/connection.js';
import type { EnabledEmail } from '../../src/config/email.js';
import {
  DeliveryError,
  decryptPayload,
} from '../../src/modules/notifications/payload.js';
import {
  assertPayloadKeys,
  jobContext,
  claimJob,
  enqueueTenantNotification,
  enqueueAccountReset,
  finishJob,
  queueSummary,
  recoverJobs,
  tenantJobStatus,
  type TokenEnqueueInput as EnqueueInput,
  type EligibilityHandler,
} from '../../src/modules/notifications/store.js';
import {
  createDeliveryRunner,
  type HandlerRegistry,
} from '../../src/modules/notifications/runner.js';
import {
  createSmtpTransport,
  type MailTransport,
} from '../../src/modules/notifications/smtp.js';
import { createLogger } from '../../src/runtime/logger.js';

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
const token = () => randomBytes(32).toString('base64url');
const lines: string[] = [];
const logger = createLogger('worker', (line) => lines.push(line));
const yes: EligibilityHandler = () => Promise.resolve(true);
const handlers: HandlerRegistry = {
  'tenant:SYNTHETIC': yes,
  'account:PASSWORD_RESET': async (tx, job, payload) => {
    if (!payload.token) return false;
    const source = await tx.passwordResetToken.findFirst({
      where: {
        id: job.sourceId,
        userId: job.scopeId,
        consumedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        tokenHash: createHash('sha256').update(payload.token).digest('hex'),
        user: { status: 'ACTIVE', email: payload.recipient },
      },
    });
    return Boolean(source);
  },
};
beforeAll(async () => {
  opened = await openTestPersistence();
  await startSink(sink);
}, 20000);
afterEach(async () => {
  await clearTestData(opened.persistence);
  lines.length = 0;
});
afterAll(async () => {
  try {
    await stopSink(sink);
    await cleanupSink(sink);
  } finally {
    await opened?.persistence.close();
  }
}, 15000);
async function tenant(extra: Partial<EnqueueInput> = {}) {
  const org = await opened.persistence.client.organization.create({
    data: { name: 'Synthetic Mail Firm' },
  });
  const input: EnqueueInput = {
    scopeId: org.id,
    sourceId: randomUUID(),
    eventType: 'SYNTHETIC',
    logicalEventKey: randomUUID(),
    expiresAt: new Date(Date.now() + 600000),
    payload: { recipient: 'synthetic@example.test', token: token() },
    ...extra,
  };
  const id = await opened.persistence.client.$transaction((tx) =>
    enqueueTenantNotification(tx, email, input),
  );
  return { id, input, org };
}
async function account() {
  const user = await opened.persistence.client.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      displayName: 'Synthetic Recovery',
      passwordHash: 'SYNTHETIC_HASH',
    },
  });
  const raw = token();
  const reset = await opened.persistence.client.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash: createHash('sha256').update(raw).digest('hex'),
      expiresAt: new Date(Date.now() + 600000),
    },
  });
  const input: EnqueueInput = {
    scopeId: user.id,
    sourceId: reset.id,
    eventType: 'PASSWORD_RESET',
    logicalEventKey: `reset:${reset.id}`,
    expiresAt: reset.expiresAt,
    payload: { recipient: user.email, token: raw },
  };
  const id = await opened.persistence.client.$transaction((tx) =>
    enqueueAccountReset(tx, email, input),
  );
  return { id, input, user, reset };
}
const row = (id: string) =>
  opened.persistence.client.notificationJob.findUniqueOrThrow({
    where: { id },
  });
const tick = (transport: MailTransport, registry = handlers) =>
  createDeliveryRunner(
    opened.persistence,
    email,
    transport,
    registry,
    logger,
    () => 0.5,
  );
const noTransport: MailTransport = {
  send: () => Promise.resolve(),
  close: () => {},
};
async function makeDue(id: string) {
  await opened.persistence.client.notificationJob.update({
    where: { id },
    data: { scheduledAt: new Date(0) },
  });
}

it('deduplicates concurrent enqueues, rejects changed content even after purge and isolates tenant status', async () => {
  const { id, input } = await tenant();
  const duplicates = await Promise.all(
    Array.from({ length: 4 }, () =>
      opened.persistence.client.$transaction((tx) =>
        enqueueTenantNotification(tx, email, input),
      ),
    ),
  );
  expect(new Set(duplicates)).toEqual(new Set([id]));
  expect(await opened.persistence.client.notificationJob.count()).toBe(1);
  await expect(
    opened.persistence.client.$transaction((tx) =>
      enqueueTenantNotification(tx, email, {
        ...input,
        payload: { ...input.payload, token: token() },
      }),
    ),
  ).rejects.toThrow('EVENT_CONFLICT');
  const runner = tick(noTransport);
  await runner.tick();
  await runner.stop();
  expect((await row(id)).payload).toBeNull();
  expect(
    await opened.persistence.client.$transaction((tx) =>
      enqueueTenantNotification(tx, email, input),
    ),
  ).toBe(id);
  expect(
    await opened.persistence.client.$transaction((tx) =>
      tenantJobStatus(tx, randomUUID(), id),
    ),
  ).toEqual([]);
  const status = await opened.persistence.client.$transaction((tx) =>
    tenantJobStatus(tx, input.scopeId, id),
  );
  expect(JSON.stringify(status)).not.toContain(input.payload.token);
  expect(JSON.stringify(status)).not.toContain(input.payload.recipient);
});

it('rolls back source and job together; enforces schema and account source/user constraints', async () => {
  const orgId = randomUUID();
  await expect(
    opened.persistence.client.$transaction(async (tx) => {
      await tx.organization.create({
        data: { id: orgId, name: 'Synthetic Rollback' },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: orgId,
          actorType: 'SYSTEM',
          action: 'client.created',
          entityType: 'CLIENT',
          entityId: randomUUID(),
        },
      });
      await enqueueTenantNotification(tx, email, {
        scopeId: orgId,
        sourceId: randomUUID(),
        eventType: 'SYNTHETIC',
        logicalEventKey: randomUUID(),
        expiresAt: new Date(Date.now() + 600000),
        payload: { recipient: 'synthetic@example.test', token: token() },
      });
      throw new Error('ROLLBACK');
    }),
  ).rejects.toThrow('ROLLBACK');
  expect(await opened.persistence.client.organization.count()).toBe(0);
  expect(await opened.persistence.client.auditEvent.count()).toBe(0);
  expect(await opened.persistence.client.notificationJob.count()).toBe(0);
  const a = await account();
  const b = await account();
  await expect(
    opened.persistence.client.$transaction((tx) =>
      enqueueAccountReset(tx, email, {
        ...a.input,
        scopeId: b.user.id,
        logicalEventKey: randomUUID(),
      }),
    ),
  ).rejects.toThrow();
  const t = await tenant();
  for (const data of [
    { state: 'OTHER' },
    { state: 'SENT' },
    { claimToken: randomUUID() },
    { payload: null },
    { attempts: 11 },
    { maxAttempts: 0 },
    { eventType: 'PASSWORD_RESET' },
  ]) {
    await expect(
      opened.persistence.client.notificationJob.update({
        where: { id: t.id },
        data,
      }),
    ).rejects.toThrow();
  }
  await expect(
    opened.persistence.client.$transaction((tx) =>
      enqueueTenantNotification(tx, { enabled: false }, t.input),
    ),
  ).rejects.toThrow('EMAIL_UNAVAILABLE');
});

it('claims exclusively across independent pools and fences a reclaimed lease', async () => {
  const { id } = await tenant();
  const other = createDatabase(opened.config, () => {});
  try {
    const claims = await Promise.all([
      opened.persistence.client.$transaction((tx) =>
        claimJob(tx, 'tenant', email),
      ),
      other.client.$transaction((tx) => claimJob(tx, 'tenant', email)),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    const first = claims.find(Boolean)!;
    await opened.persistence.client.notificationJob.update({
      where: { id },
      data: { leaseExpiresAt: new Date(0) },
    });
    expect(
      await opened.persistence.client.$transaction((tx) =>
        finishJob(tx, first, 'SENT'),
      ),
    ).toBe(false);
    await opened.persistence.client.$transaction((tx) =>
      recoverJobs(tx, 'tenant'),
    );
    await makeDue(id);
    const second = await other.client.$transaction((tx) =>
      claimJob(tx, 'tenant', email),
    );
    expect(second!.claimToken).not.toBe(first.claimToken);
    for (const state of ['SENT', 'SKIPPED', 'FAILED', 'PENDING'] as const)
      expect(
        await opened.persistence.client.$transaction((tx) =>
          finishJob(tx, first, state),
        ),
      ).toBe(false);
    expect(
      await other.client.$transaction((tx) => finishJob(tx, second!, 'SENT')),
    ).toBe(true);
    expect((await row(id)).attempts).toBe(2);
    expect((await row(id)).payload).toBeNull();
  } finally {
    await other.close();
  }
});

it('bounds retries, records permanent/exhausted failures, and purges expired pending/leased payloads', async () => {
  const t = await tenant();
  const temporary: MailTransport = {
    ...noTransport,
    send: () => Promise.reject(new DeliveryError('SMTP_TEMPORARY')),
  };
  const runner = tick(temporary);
  for (let n = 1; n <= 3; n++) {
    await makeDue(t.id);
    await runner.tick();
    expect((await row(t.id)).attempts).toBe(n);
  }
  await runner.stop();
  expect(await row(t.id)).toMatchObject({
    state: 'FAILED',
    lastErrorCode: 'ATTEMPTS_EXHAUSTED',
    payload: null,
  });
  const p = await tenant();
  const permanent = tick({
    ...noTransport,
    send: () => Promise.reject(new DeliveryError('SMTP_PERMANENT')),
  });
  await permanent.tick();
  await permanent.stop();
  expect(await row(p.id)).toMatchObject({
    state: 'FAILED',
    payload: null,
    lastErrorCode: 'SMTP_PERMANENT',
  });
  for (const processing of [false, true]) {
    const e = await tenant();
    if (processing)
      await opened.persistence.client.$transaction((tx) =>
        claimJob(tx, 'tenant', email),
      );
    await opened.persistence.client.notificationJob.update({
      where: { id: e.id },
      data: {
        createdAt: new Date(0),
        expiresAt: new Date(1000),
        ...(processing ? { leaseExpiresAt: new Date(0) } : {}),
      },
    });
    await opened.persistence.client.$transaction((tx) =>
      recoverJobs(tx, 'tenant'),
    );
    expect(await row(e.id)).toMatchObject({ state: 'EXPIRED', payload: null });
  }
  const summary = await opened.persistence.client.$transaction((tx) =>
    queueSummary(tx, 'tenant'),
  );
  expect(summary.find((s) => s.state === 'EXPIRED')!.count).toBe(2);
});

it('survives pool restart, delivers both lanes to native SMTP and removes token-bearing payloads', async () => {
  const t = await tenant();
  const a = await account();
  const restart = createDatabase(opened.config, () => {});
  await restart.check();
  const transport = createSmtpTransport(email, 'http://127.0.0.1:5173');
  const runner = createDeliveryRunner(
    restart,
    email,
    transport,
    handlers,
    logger,
  );
  try {
    await runner.tick();
    await runner.tick();
  } finally {
    await runner.stop();
    await restart.close();
  }
  expect(await row(t.id)).toMatchObject({ state: 'SENT', payload: null });
  expect(
    await opened.persistence.client.accountNotificationJob.findUniqueOrThrow({
      where: { id: a.id },
    }),
  ).toMatchObject({ state: 'SENT', payload: null });
  const response = await fetch(
    `http://127.0.0.1:${sink.uiPort}/api/v1/messages`,
  );
  const listing = (await response.json()) as {
    messages: { ID: string; MessageID: string }[];
  };
  for (const job of [t, a]) {
    const message = listing.messages.find((m) => m.MessageID.includes(job.id));
    expect(message).toBeDefined();
    const detail = (await (
      await fetch(
        `http://127.0.0.1:${sink.uiPort}/api/v1/message/${message!.ID}`,
      )
    ).json()) as { Text: string; To: { Address: string }[] };
    expect(detail.Text).toContain(job.input.payload.token);
    expect(detail.Text).toContain('#token=');
    expect(detail.To[0]!.Address).toBe(job.input.payload.recipient);
  }
  await stopSink(sink);
  await startSink(sink);
  await startSink(sink);
  const retained = (await (
    await fetch(`http://127.0.0.1:${sink.uiPort}/api/v1/messages`)
  ).json()) as { messages: { MessageID: string }[] };
  expect(retained.messages.some((m) => m.MessageID.includes(t.id))).toBe(true);
  expect(lines.join()).not.toContain(t.input.payload.token);
  expect(lines.join()).not.toContain(a.input.payload.recipient);
});

it('keeps account recovery independent of memberships and skips consumed/disabled tokens', async () => {
  const a = await account();
  expect(await opened.persistence.client.membership.count()).toBe(0);
  const runner = tick(noTransport);
  await runner.tick();
  expect(
    (
      await opened.persistence.client.accountNotificationJob.findUniqueOrThrow({
        where: { id: a.id },
      })
    ).state,
  ).toBe('SENT');
  for (const kind of ['consumed', 'revoked', 'disabled'] as const) {
    const b = await account();
    if (kind === 'disabled')
      await opened.persistence.client.user.update({
        where: { id: b.user.id },
        data: { status: 'DISABLED' },
      });
    else
      await opened.persistence.client.passwordResetToken.update({
        where: { id: b.reset.id },
        data:
          kind === 'consumed'
            ? { consumedAt: new Date() }
            : { revokedAt: new Date() },
      });
    await runner.tick();
    expect(
      (
        await opened.persistence.client.accountNotificationJob.findUniqueOrThrow(
          { where: { id: b.id } },
        )
      ).state,
    ).toBe('SKIPPED');
  }
  await runner.stop();
});

it('fails closed on missing handlers and corrupt ciphertext; an eligibility change immediately before send skips', async () => {
  const missing = await tenant();
  const r = tick(noTransport, {});
  await r.tick();
  await r.stop();
  expect(await row(missing.id)).toMatchObject({
    state: 'FAILED',
    lastErrorCode: 'UNSUPPORTED_EVENT',
    payload: null,
  });
  const corrupt = await tenant();
  await opened.persistence.client.notificationJob.update({
    where: { id: corrupt.id },
    data: { payload: 'synthetic-corrupt-envelope' },
  });
  const c = tick(noTransport);
  await c.tick();
  await c.stop();
  expect(await row(corrupt.id)).toMatchObject({
    state: 'FAILED',
    lastErrorCode: 'PAYLOAD_INVALID',
    payload: null,
  });
  const skipped = await tenant();
  let sends = 0;
  const s = tick(
    {
      ...noTransport,
      send: () => {
        sends++;
        return Promise.resolve();
      },
    },
    { 'tenant:SYNTHETIC': () => Promise.resolve(false) },
  );
  await s.tick();
  await s.stop();
  expect(sends).toBe(0);
  expect((await row(skipped.id)).state).toBe('SKIPPED');
});

it('retains ambiguous acceptance for recovery and documents duplicate transport after an ack crash', async () => {
  const t = await tenant();
  const transport = createSmtpTransport(email, 'http://127.0.0.1:5173');
  const first = await opened.persistence.client.$transaction((tx) =>
    claimJob(tx, 'tenant', email),
  );
  expect(first).toBeDefined();
  // Simulate worker dying after SMTP acceptance, before acknowledgment.
  await transport.send(first!, t.input.payload, new AbortController().signal);
  transport.close();
  await opened.persistence.client.notificationJob.update({
    where: { id: t.id },
    data: { leaseExpiresAt: new Date(0) },
  });
  await opened.persistence.client.$transaction((tx) =>
    recoverJobs(tx, 'tenant'),
  );
  await makeDue(t.id);
  const runner = tick(createSmtpTransport(email, 'http://127.0.0.1:5173'));
  await runner.tick();
  await runner.stop();
  const listing = (await (
    await fetch(`http://127.0.0.1:${sink.uiPort}/api/v1/messages`)
  ).json()) as { messages: { MessageID: string }[] };
  expect(
    listing.messages.filter((m) => m.MessageID.includes(t.id)),
  ).toHaveLength(2);
  expect(await opened.persistence.client.notificationJob.count()).toBe(1);
  expect((await row(t.id)).state).toBe('SENT');
});

it('stops new claims while draining a send, and fences expired ownership before SMTP', async () => {
  const t = await tenant();
  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let sends = 0;
  const runner = tick({
    ...noTransport,
    send: async () => {
      sends++;
      enter();
      await released;
    },
  });
  const active = runner.tick();
  await entered;
  const stopping = runner.stop();
  release();
  await active;
  await stopping;
  expect((await row(t.id)).state).toBe('SENT');
  await tenant();
  expect(await runner.tick()).toBe(false);
  expect(sends).toBe(1);
  const expired = tick(
    {
      ...noTransport,
      send: () => {
        sends++;
        return Promise.resolve();
      },
    },
    {
      'tenant:SYNTHETIC': async (tx, job) => {
        await tx.notificationJob.update({
          where: { id: job.id },
          data: { leaseExpiresAt: new Date(0) },
        });
        return true;
      },
    },
  );
  await expired.tick();
  await expired.stop();
  expect(sends).toBe(1);
});

it('uses source and compiled worker entry points with real SMTP and graceful signals', async () => {
  for (const compiled of [false, true]) {
    const t = await tenant();
    const output = await workerProcess(
      compiled,
      {
        NODE_ENV: 'test',
        DCS_TEST_RUNNER: '1',
        DATABASE_URL: opened.config.databaseUrl,
        CSRF_SECRET: randomBytes(32).toString('hex'),
        EMAIL_ENABLED: 'true',
        SMTP_HOST: email.host,
        SMTP_PORT: String(email.port),
        EMAIL_FROM: email.from,
        EMAIL_PAYLOAD_KEY_ID: email.keyId,
        EMAIL_PAYLOAD_KEYS: JSON.stringify(email.keys),
        EMAIL_POLL_MS: '100',
        EMAIL_SEND_TIMEOUT_MS: '1000',
      },
      async () => (await row(t.id)).state === 'SENT',
    );
    expect(output).not.toContain(t.input.payload.token);
    expect(output).not.toContain(t.input.payload.recipient);
  }
}, 20000);

it('refuses a missing retained key before claiming and leaves payload recoverable', async () => {
  const t = await tenant();
  await expect(
    opened.persistence.client.$transaction((tx) =>
      assertPayloadKeys(tx, {
        ...email,
        keyId: 'next',
        keys: { next: randomBytes(32).toString('hex') },
      }),
    ),
  ).rejects.toThrow('Invalid runtime configuration.');
  expect(await row(t.id)).toMatchObject({ state: 'PENDING', attempts: 0 });
  expect((await row(t.id)).payload).not.toBeNull();
});

it('uses UTC on the runtime pool for database-created times and bound expiries', async () => {
  const [times] = await opened.persistence.client.$queryRaw<
    { zone: string; now: Date }[]
  >`SELECT current_setting('TimeZone') AS zone, clock_timestamp() AS now`;
  expect(times!.zone).toBe('UTC');
  expect(Math.abs(times!.now.getTime() - Date.now())).toBeLessThan(2000);
  const t = await tenant();
  expect((await row(t.id)).expiresAt).toEqual(t.input.expiresAt);
});

it('keeps one account job across multiple and revoked memberships', async () => {
  const a = await account();
  const orgs = await Promise.all(
    [1, 2].map(() =>
      opened.persistence.client.organization.create({
        data: { name: 'Synthetic Recovery Workspace' },
      }),
    ),
  );
  await opened.persistence.client.membership.createMany({
    data: orgs.map((org) => ({
      organizationId: org.id,
      userId: a.user.id,
      role: 'STAFF' as const,
    })),
  });
  const ids = await Promise.all(
    [1, 2, 3].map(() =>
      opened.persistence.client.$transaction((tx) =>
        enqueueAccountReset(tx, email, a.input),
      ),
    ),
  );
  expect(new Set(ids)).toEqual(new Set([a.id]));
  expect(await opened.persistence.client.accountNotificationJob.count()).toBe(
    1,
  );
  await opened.persistence.client.membership.updateMany({
    where: { userId: a.user.id },
    data: { status: 'REVOKED' },
  });
  const r = tick(noTransport);
  await r.tick();
  await r.stop();
  expect(
    (
      await opened.persistence.client.accountNotificationJob.findUniqueOrThrow({
        where: { id: a.id },
      })
    ).state,
  ).toBe('SENT');
});

it('skips a locked claim without waiting for the competing transaction', async () => {
  await tenant();
  const other = createDatabase(opened.config, () => {});
  let entered!: () => void;
  let release!: () => void;
  const claimed = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = opened.persistence.client.$transaction(async (tx) => {
    const job = await claimJob(tx, 'tenant', email);
    entered();
    await released;
    return job;
  });
  try {
    await claimed;
    expect(
      await other.client.$transaction((tx) => claimJob(tx, 'tenant', email)),
    ).toBeUndefined();
  } finally {
    release();
    await first;
    await other.close();
  }
});

it('bounds expiry batches, preserves future work and alternates lane priority', async () => {
  const expired = await tenant();
  const base = await row(expired.id);
  await opened.persistence.client.notificationJob.createMany({
    data: Array.from({ length: 100 }, () => ({
      organizationId: base.organizationId,
      sourceId: randomUUID(),
      eventType: 'SYNTHETIC',
      logicalEventKey: randomUUID(),
      payload: base.payload,
      contentHash: base.contentHash,
      createdAt: new Date(0),
      expiresAt: new Date(1000),
    })),
  });
  await opened.persistence.client.notificationJob.update({
    where: { id: expired.id },
    data: { createdAt: new Date(0), expiresAt: new Date(1000) },
  });
  await opened.persistence.client.$transaction((tx) =>
    recoverJobs(tx, 'tenant'),
  );
  expect(
    await opened.persistence.client.notificationJob.count({
      where: { state: 'EXPIRED' },
    }),
  ).toBe(100);
  expect(
    await opened.persistence.client.notificationJob.count({
      where: { state: 'PENDING' },
    }),
  ).toBe(1);
  await opened.persistence.client.$transaction((tx) =>
    recoverJobs(tx, 'tenant'),
  );
  const future = await tenant();
  await opened.persistence.client.notificationJob.update({
    where: { id: future.id },
    data: { scheduledAt: new Date(Date.now() + 120000) },
  });
  const first = await tenant();
  const second = await tenant();
  const a = await account();
  const sent: string[] = [];
  const r = tick({
    ...noTransport,
    send: (job) => {
      sent.push(job.lane);
      return Promise.resolve();
    },
  });
  await r.tick();
  await r.tick();
  await r.tick();
  await r.stop();
  expect(sent).toEqual(['tenant', 'account', 'tenant']);
  expect((await row(future.id)).attempts).toBe(0);
  expect((await row(first.id)).state).toBe('SENT');
  expect((await row(second.id)).state).toBe('SENT');
  expect(
    (
      await opened.persistence.client.accountNotificationJob.findUniqueOrThrow({
        where: { id: a.id },
      })
    ).state,
  ).toBe('SENT');
});

it('uses fresh tenant eligibility for archived clients and revoked recipients', async () => {
  for (const change of ['archive', 'revoke'] as const) {
    const t = await tenant();
    const user = await opened.persistence.client.user.create({
      data: {
        email: `${randomUUID()}@example.test`,
        displayName: 'Synthetic Contact',
        passwordHash: 'SYNTHETIC_HASH',
      },
    });
    const client = await opened.persistence.client.client.create({
      data: { organizationId: t.org.id, businessName: 'Synthetic Client' },
    });
    const membership = await opened.persistence.client.membership.create({
      data: {
        organizationId: t.org.id,
        userId: user.id,
        clientId: client.id,
        role: 'CLIENT',
      },
    });
    if (change === 'archive')
      await opened.persistence.client.client.update({
        where: { id: client.id },
        data: { archivedAt: new Date() },
      });
    else
      await opened.persistence.client.membership.update({
        where: { id: membership.id },
        data: { status: 'REVOKED' },
      });
    let sends = 0;
    const r = tick(
      {
        ...noTransport,
        send: () => {
          sends++;
          return Promise.resolve();
        },
      },
      {
        'tenant:SYNTHETIC': async (tx, job) =>
          Boolean(
            await tx.membership.findFirst({
              where: {
                organizationId: job.scopeId,
                id: membership.id,
                status: 'ACTIVE',
                client: { archivedAt: null },
                user: { status: 'ACTIVE' },
              },
            }),
          ),
      },
    );
    await r.tick();
    await r.stop();
    expect(sends).toBe(0);
    expect((await row(t.id)).state).toBe('SKIPPED');
  }
});

it('runs disabled worker without claiming existing mail or needing payload keys', async () => {
  const t = await tenant();
  const output = await workerProcess(
    false,
    {
      NODE_ENV: 'test',
      DATABASE_URL: opened.config.databaseUrl,
      CSRF_SECRET: randomBytes(32).toString('hex'),
      EMAIL_ENABLED: 'false',
    },
    async () => (await row(t.id)).attempts === 0,
    'delivery.disabled',
  );
  expect(output).toContain('delivery.disabled');
  expect(await row(t.id)).toMatchObject({ state: 'PENDING', attempts: 0 });
});

it('retires expired payload keys and purges expired work during source-worker restart', async () => {
  const t = await tenant();
  const a = await account();
  await opened.persistence.client.notificationJob.update({
    where: { id: t.id },
    data: { createdAt: new Date(0), expiresAt: new Date(1000) },
  });
  await opened.persistence.client.accountNotificationJob.update({
    where: { id: a.id },
    data: { createdAt: new Date(0), expiresAt: new Date(1000) },
  });
  const next = {
    ...email,
    keyId: 'next',
    keys: { next: randomBytes(32).toString('hex') },
  };
  await opened.persistence.client.$transaction((tx) =>
    assertPayloadKeys(tx, next),
  );
  await workerProcess(
    false,
    {
      NODE_ENV: 'test',
      DATABASE_URL: opened.config.databaseUrl,
      CSRF_SECRET: randomBytes(32).toString('hex'),
      EMAIL_ENABLED: 'true',
      SMTP_HOST: email.host,
      SMTP_PORT: String(email.port),
      EMAIL_FROM: email.from,
      EMAIL_PAYLOAD_KEY_ID: next.keyId,
      EMAIL_PAYLOAD_KEYS: JSON.stringify(next.keys),
      EMAIL_POLL_MS: '100',
      EMAIL_SEND_TIMEOUT_MS: '1000',
    },
    async () =>
      (await row(t.id)).state === 'EXPIRED' &&
      (
        await opened.persistence.client.accountNotificationJob.findUniqueOrThrow(
          { where: { id: a.id } },
        )
      ).state === 'EXPIRED',
  );
  expect(await row(t.id)).toMatchObject({
    state: 'EXPIRED',
    attempts: 0,
    payload: null,
  });
});

it('halts after a post-start new-key enqueue without spending attempts, then delivers after key rollout', async () => {
  const t = await tenant();
  await opened.persistence.client.notificationJob.delete({
    where: { id: t.id },
  });
  const next = {
    ...email,
    keyId: 'next',
    keys: { next: randomBytes(32).toString('hex') },
  };
  let id = '';
  const output = await workerProcess(
    false,
    {
      NODE_ENV: 'test',
      DATABASE_URL: opened.config.databaseUrl,
      CSRF_SECRET: randomBytes(32).toString('hex'),
      EMAIL_ENABLED: 'true',
      SMTP_HOST: email.host,
      SMTP_PORT: String(email.port),
      EMAIL_FROM: email.from,
      EMAIL_PAYLOAD_KEY_ID: email.keyId,
      EMAIL_PAYLOAD_KEYS: JSON.stringify(email.keys),
      EMAIL_POLL_MS: '100',
      EMAIL_SEND_TIMEOUT_MS: '1000',
    },
    async () => id !== '' && (await row(id)).attempts === 0,
    'configuration.invalid',
    1,
    async () => {
      id = await opened.persistence.client.$transaction((tx) =>
        enqueueTenantNotification(tx, next, t.input),
      );
    },
  );
  expect(output).toContain('configuration.invalid');
  expect(output).not.toContain('QUEUE_UNAVAILABLE');
  expect(await row(id)).toMatchObject({ state: 'PENDING', attempts: 0 });
  expect((await row(id)).payload).not.toBeNull();
  const current = createDeliveryRunner(
    opened.persistence,
    next,
    noTransport,
    handlers,
    logger,
  );
  await current.tick();
  await current.stop();
  expect((await row(id)).state).toBe('SENT');
});

it('rolls back the claim when a missing key is found in the claim transaction', async () => {
  const t = await tenant();
  const next = {
    ...email,
    keyId: 'next',
    keys: { next: randomBytes(32).toString('hex') },
  };
  await opened.persistence.client.notificationJob.delete({
    where: { id: t.id },
  });
  const id = await opened.persistence.client.$transaction((tx) =>
    enqueueTenantNotification(tx, next, t.input),
  );
  await expect(
    opened.persistence.client.$transaction(async (tx) => {
      const claimed = await claimJob(tx, 'tenant', email);
      decryptPayload(email, jobContext(claimed!), claimed!.payload!);
    }),
  ).rejects.toThrow('Invalid runtime configuration.');
  expect(await row(id)).toMatchObject({
    state: 'PENDING',
    attempts: 0,
    claimToken: null,
  });
});

it('serializes competing native starts and refuses running cleanup or mismatched live ownership', async () => {
  await stopSink(sink);
  const root = resolve(import.meta.dirname, '../../../..');
  const program = `import {startSink} from './infra/email/local-email.js';await startSink(${JSON.stringify(sink)});`;
  const run = promisify(execFile);
  const env = {
    ...process.env,
    MP_SMTP_RELAY_CONFIG: '/nonexistent/synthetic-relay.yaml',
    MP_SMTP_FORWARD_CONFIG: '/nonexistent/synthetic-forward.yaml',
    MP_WEBHOOK_URL: 'http://127.0.0.1:1/synthetic',
  };
  await Promise.all(
    [1, 2].map(() =>
      run(process.execPath, ['--input-type=module', '-e', program], {
        cwd: root,
        env,
        timeout: 20000,
      }),
    ),
  );
  expect(existsSync(sink.directory + '.lock')).toBe(false);
  await expect(cleanupSink(sink)).rejects.toThrow('Stop Mailpit');
  const path = join(sink.directory, 'owner.json');
  const saved = readFileSync(path, 'utf8');
  const owner = JSON.parse(saved) as { identity: string };
  const { writeFileSync } = await import('node:fs');
  try {
    writeFileSync(
      path,
      JSON.stringify({ ...owner, identity: 'synthetic mismatched identity' }),
    );
    await expect(stopSink(sink)).rejects.toThrow('ownership mismatch');
    await expect(cleanupSink(sink)).rejects.toThrow('ownership mismatch');
  } finally {
    writeFileSync(path, saved);
  }
  await startSink(sink);
  await stopSink(sink);
  await startSink(sink);
}, 30000);
