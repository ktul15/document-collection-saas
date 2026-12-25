import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { openTestPersistence, clearTestData } from '../support/postgres.js';
import type { EnabledEmail } from '../../src/config/email.js';
import { createInvitationService } from '../../src/modules/invitations/invitation-service.js';
import { invitationDeliveryEligible } from '../../src/modules/invitations/invitation-store.js';
import { createSessionGrant } from '../../src/modules/auth/session-token.js';
import {
  decryptPayload,
  DeliveryError,
} from '../../src/modules/notifications/payload.js';
import { jobContext, type Job } from '../../src/modules/notifications/store.js';
import { createDeliveryRunner } from '../../src/modules/notifications/runner.js';
import { createSmtpTransport } from '../../src/modules/notifications/smtp.js';
import {
  settings,
  startSink,
  stopSink,
  cleanupSink,
} from '../../../../infra/email/local-email.js';
import { createApp } from '../../src/app.js';
import { createSessionService } from '../../src/modules/auth/session-service.js';
import { createClientService } from '../../src/modules/clients/client-service.js';
import { createOrganizationService } from '../../src/modules/orgs/org-service.js';
import { createRegistrationService } from '../../src/modules/auth/registration-service.js';
import { createRegistrationStore } from '../../src/modules/auth/registration-store.js';
import type { MembershipRole } from '../../src/generated/prisma/client.js';

let opened: Awaited<ReturnType<typeof openTestPersistence>>;
let pool: pg.Pool;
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
  pool = new pg.Pool({
    connectionString: opened.config.databaseUrl,
    max: 3,
    connectionTimeoutMillis: 1000,
    query_timeout: 4000,
    statement_timeout: 3000,
    options: '',
  });
});
afterEach(async () => {
  await clearTestData(opened.persistence);
});
afterAll(async () => {
  await pool?.end();
  await opened?.persistence.close();
});
const db = () => opened.persistence.client;
const service = () =>
  createInvitationService(db(), { ...opened.config, email });
async function user(emailAddress = `${randomUUID()}@example.test`) {
  const account = await db().user.create({
    data: {
      email: emailAddress,
      displayName: 'Synthetic Invitee',
      passwordHash: 'SYNTHETIC_HASH',
    },
  });
  const grant = createSessionGrant(600);
  const session = await db().session.create({
    data: {
      userId: account.id,
      tokenHash: grant.tokenHash,
      expiresAt: grant.expiresAt,
    },
  });
  return { user: account, auth: { id: session.id, userId: account.id }, grant };
}
async function fixture() {
  const org = await db().organization.create({
    data: { name: 'Synthetic Invitation Firm' },
  });
  const foreign = await db().organization.create({
    data: { name: 'Synthetic Invitation Firm' },
  });
  const client = await db().client.create({
    data: { organizationId: org.id, businessName: 'Synthetic Client' },
  });
  async function actor(role: MembershipRole, organizationId = org.id) {
    const account = await user();
    const member = await db().membership.create({
      data: {
        userId: account.user.id,
        organizationId,
        role,
        clientId: role === 'CLIENT' ? client.id : null,
      },
    });
    return { ...account, member };
  }
  return {
    org,
    foreign,
    client,
    owner: await actor('OWNER'),
    staff: await actor('STAFF'),
    contact: await actor('CLIENT'),
    outsider: await actor('OWNER', foreign.id),
  };
}
async function issued(
  f: Awaited<ReturnType<typeof fixture>>,
  role: 'STAFF' | 'CLIENT' = 'STAFF',
  address = `${randomUUID()}@example.test`,
) {
  const { invitation } = await service().create(
    f.owner.auth,
    f.org.id,
    role === 'STAFF'
      ? { role, email: address }
      : { role, email: address, clientId: f.client.id },
  );
  const job = await db().notificationJob.findFirstOrThrow({
    where: { sourceId: invitation.id },
  });
  const context = {
    ...job,
    lane: 'tenant',
    scopeId: job.organizationId,
  } as Job;
  const payload = decryptPayload(email, jobContext(context), job.payload!);
  return { invitation, job, payload, token: payload.token, context };
}
const fresh = (token: string) => ({
  token,
  name: 'Synthetic Invitee',
  password: 'Synthetic invitation password!',
});

it('persists hash-only issuance, safe bounded lists and encrypted single logical mail event', async () => {
  const f = await fixture();
  const i = await issued(f);
  const row = await db().invitation.findUniqueOrThrow({
    where: { id: i.invitation.id },
  });
  expect(row.tokenHash).not.toBe(i.token);
  expect(i.job.invitationId).toBe(row.id);
  expect(i.job.payload).not.toContain(i.token);
  const list = await service().list(f.owner.auth, f.org.id, {
    limit: 1,
    offset: 0,
  });
  expect(list.total).toBe(1);
  expect(list.items).toHaveLength(1);
  expect(JSON.stringify(list)).not.toContain(row.tokenHash);
  expect(JSON.stringify(list)).not.toContain(i.token);
  expect(
    await db().auditEvent.count({ where: { action: 'invitation.created' } }),
  ).toBe(1);
  expect(await db().notificationJob.count()).toBe(1);
});
it('enforces owner/staff/contact authority and tenant/client scoping', async () => {
  const f = await fixture();
  const s = service();
  const input = { role: 'STAFF' as const, email: 'synthetic@example.test' };
  await expect(s.create(f.staff.auth, f.org.id, input)).rejects.toMatchObject({
    code: 'FORBIDDEN',
  });
  await expect(s.create(f.contact.auth, f.org.id, input)).rejects.toMatchObject(
    { code: 'FORBIDDEN' },
  );
  await expect(
    s.create(f.outsider.auth, f.org.id, input),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(
    s.create(f.owner.auth, f.foreign.id, input),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  const foreignClient = await db().client.create({
    data: { organizationId: f.foreign.id, businessName: 'Synthetic Client' },
  });
  await expect(
    s.create(f.staff.auth, f.org.id, {
      ...input,
      role: 'CLIENT',
      clientId: foreignClient.id,
    }),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await s.create(f.staff.auth, f.org.id, {
    ...input,
    role: 'CLIENT',
    clientId: f.client.id,
  });
  const staffInvite = await issued(f);
  expect(
    (await s.list(f.staff.auth, f.org.id, { limit: 25, offset: 0 })).total,
  ).toBe(1);
  await expect(
    s.revoke(f.staff.auth, f.org.id, staffInvite.invitation.id),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(
    s.reissue(f.staff.auth, f.org.id, staffInvite.invitation.id),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(
    s.revoke(f.outsider.auth, f.foreign.id, staffInvite.invitation.id),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(
    s.list(f.contact.auth, f.org.id, { limit: 25, offset: 0 }),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
});
it('accepts new users atomically, establishes a session and prevents reuse without enqueueing acceptance mail', async () => {
  const f = await fixture();
  const i = await issued(f, 'CLIENT');
  const result = await service().accept(fresh(i.token));
  expect(result.membership).toMatchObject({
    role: 'CLIENT',
    status: 'ACTIVE',
    clientId: f.client.id,
  });
  expect(
    (await createSessionService(db()).findSession(result.grant.token))?.identity
      .workspaces,
  ).toHaveLength(1);
  expect(
    (await db().user.findUniqueOrThrow({ where: { id: result.user.id } }))
      .passwordHash,
  ).toMatch(/^\$argon2id\$/);
  expect(await db().notificationJob.count()).toBe(1);
  expect(
    await db().auditEvent.count({ where: { action: 'invitation.accepted' } }),
  ).toBe(1);
  await expect(service().accept(fresh(i.token))).rejects.toMatchObject({
    code: 'INVITATION_INVALID',
  });
});
it('requires exact invited existing account session and rotates it while reactivating compatible membership', async () => {
  const f = await fixture();
  const account = await user();
  const member = await db().membership.create({
    data: {
      organizationId: f.org.id,
      userId: account.user.id,
      role: 'STAFF',
      status: 'REVOKED',
    },
  });
  const i = await issued(f, 'STAFF', account.user.email);
  await expect(service().accept({ token: i.token })).rejects.toMatchObject({
    code: 'INVITATION_INVALID',
  });
  await expect(
    service().accept({ token: i.token }, f.owner.auth),
  ).rejects.toMatchObject({ code: 'INVITATION_INVALID' });
  await expect(
    service().accept(fresh(i.token), account.auth),
  ).rejects.toMatchObject({ code: 'INVITATION_INVALID' });
  const result = await service().accept({ token: i.token }, account.auth);
  expect(result.membership.id).toBe(member.id);
  expect(result.membership.status).toBe('ACTIVE');
  expect(
    (await db().session.findUniqueOrThrow({ where: { id: account.auth.id } }))
      .revokedAt,
  ).not.toBeNull();
  expect(
    await createSessionService(db()).findSession(result.grant.token),
  ).not.toBeNull();
});
it('rejects expired, revoked, malformed and disabled recipients with the same public invalid result', async () => {
  const f = await fixture();
  const revoked = await issued(f);
  await service().revoke(f.owner.auth, f.org.id, revoked.invitation.id);
  await expect(service().accept(fresh(revoked.token))).rejects.toMatchObject({
    code: 'INVITATION_INVALID',
  });
  const expired = await issued(f);
  await db().invitation.update({
    where: { id: expired.invitation.id },
    data: {
      createdAt: new Date(Date.now() - 120000),
      expiresAt: new Date(Date.now() - 60000),
    },
  });
  await expect(service().accept(fresh(expired.token))).rejects.toMatchObject({
    code: 'INVITATION_INVALID',
  });
  await expect(
    service().accept(fresh(randomBytes(32).toString('base64url'))),
  ).rejects.toMatchObject({ code: 'INVITATION_INVALID' });
  const account = await user();
  const disabled = await issued(f, 'STAFF', account.user.email);
  await db().user.update({
    where: { id: account.user.id },
    data: { status: 'DISABLED' },
  });
  await expect(
    service().accept({ token: disabled.token }, account.auth),
  ).rejects.toMatchObject({ code: 'INVITATION_INVALID' });
  await expect(issued(f, 'STAFF', account.user.email)).rejects.toMatchObject({
    code: 'INVITATION_CONFLICT',
  });
});
it('rejects archived clients and incompatible memberships at both issuance and acceptance', async () => {
  const f = await fixture();
  const i = await issued(f, 'CLIENT');
  await db().client.update({
    where: { id: f.client.id },
    data: { archivedAt: new Date() },
  });
  await expect(service().accept(fresh(i.token))).rejects.toMatchObject({
    code: 'INVITATION_INVALID',
  });
  await expect(issued(f, 'CLIENT')).rejects.toMatchObject({
    code: 'NOT_FOUND',
  });
  await db().client.update({
    where: { id: f.client.id },
    data: { archivedAt: null },
  });
  await expect(issued(f, 'STAFF', f.owner.user.email)).rejects.toMatchObject({
    code: 'INVITATION_CONFLICT',
  });
  const account = await user();
  const changed = await issued(f, 'CLIENT', account.user.email);
  await db().membership.create({
    data: { organizationId: f.org.id, userId: account.user.id, role: 'STAFF' },
  });
  await expect(
    service().accept({ token: changed.token }, account.auth),
  ).rejects.toMatchObject({ code: 'INVITATION_INVALID' });
  const other = await db().client.create({
    data: { organizationId: f.org.id, businessName: 'Synthetic Other' },
  });
  await db().membership.update({
    where: {
      organizationId_userId: {
        organizationId: f.org.id,
        userId: account.user.id,
      },
    },
    data: { role: 'CLIENT', clientId: other.id },
  });
  await expect(
    service().accept({ token: changed.token }, account.auth),
  ).rejects.toMatchObject({ code: 'INVITATION_INVALID' });
});
it.each(['pending', 'expired'])(
  'explicitly reissues %s invitations with fresh token/job and invalidates prior delivery',
  async (state) => {
    const f = await fixture();
    const old = await issued(f);
    if (state === 'expired') {
      await db().invitation.update({
        where: { id: old.invitation.id },
        data: {
          createdAt: new Date(Date.now() - 120000),
          expiresAt: new Date(Date.now() - 60000),
        },
      });
    }
    await expect(
      service().create(f.owner.auth, f.org.id, {
        role: 'STAFF',
        email: old.invitation.email,
      }),
    ).rejects.toMatchObject({ code: 'INVITATION_CONFLICT' });
    const next = await service().reissue(
      f.owner.auth,
      f.org.id,
      old.invitation.id,
    );
    expect(next.invitation.id).not.toBe(old.invitation.id);
    expect(await db().notificationJob.count()).toBe(2);
    expect(
      await db().auditEvent.count({ where: { action: 'invitation.revoked' } }),
    ).toBe(1);
    await expect(service().accept(fresh(old.token))).rejects.toMatchObject({
      code: 'INVITATION_INVALID',
    });
    expect(
      await db().$transaction((tx) =>
        invitationDeliveryEligible(tx, old.context, old.payload),
      ),
    ).toBe(false);
  },
);
it('serializes concurrent acceptance and accept/revoke races coherently', async () => {
  const f = await fixture();
  const account = await user();
  const i = await issued(f, 'STAFF', account.user.email);
  const results = await Promise.allSettled([
    service().accept({ token: i.token }, account.auth),
    service().accept({ token: i.token }, account.auth),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((r) => r.status === 'rejected')).toMatchObject({
    status: 'rejected',
    reason: { code: 'INVITATION_INVALID' },
  });
  expect(
    await db().membership.count({
      where: { userId: account.user.id, organizationId: f.org.id },
    }),
  ).toBe(1);
  const nextAccount = await user();
  const next = await issued(f, 'STAFF', nextAccount.user.email);
  const race = await Promise.allSettled([
    service().accept({ token: next.token }, nextAccount.auth),
    service().revoke(f.owner.auth, f.org.id, next.invitation.id),
  ]);
  expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(race[0].status === 'fulfilled' ? race[1] : race[0]).toMatchObject({
    status: 'rejected',
    reason: {
      code:
        race[0].status === 'fulfilled'
          ? 'INVITATION_CONFLICT'
          : 'INVITATION_INVALID',
    },
  });
  const row = await db().invitation.findUniqueOrThrow({
    where: { id: next.invitation.id },
  });
  expect(Boolean(row.consumedAt)).not.toBe(Boolean(row.revokedAt));
});
async function failure(
  table: string,
  action: () => Promise<unknown>,
  operation: 'INSERT' | 'UPDATE' = 'INSERT',
) {
  // Closed test-owned identifiers; no production/request input enters DDL.
  const tables = [
    'audit_events',
    'notification_jobs',
    'sessions',
    'memberships',
    'invitations',
  ];
  if (!tables.includes(table) || !['INSERT', 'UPDATE'].includes(operation))
    throw new Error('Unknown failure target');
  await pool.query(
    `CREATE FUNCTION invitation_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic failure'; END $$`,
  );
  await pool.query(
    `CREATE TRIGGER invitation_test_fail BEFORE ${operation} ON ${table} FOR EACH STATEMENT EXECUTE FUNCTION invitation_test_fail()`,
  );
  try {
    await expect(action()).rejects.toThrow();
  } finally {
    await pool.query(`DROP TRIGGER invitation_test_fail ON ${table}`);
    await pool.query('DROP FUNCTION invitation_test_fail()');
  }
}
it('rolls back creation and reissue across invitation/audit/enqueue failures independently', async () => {
  const f = await fixture();
  for (const table of ['audit_events', 'notification_jobs']) {
    await failure(table, () => issued(f));
    expect(await db().invitation.count()).toBe(0);
    expect(await db().notificationJob.count()).toBe(0);
    expect(await db().auditEvent.count()).toBe(0);
  }
  const old = await issued(f);
  for (const table of ['audit_events', 'notification_jobs']) {
    await failure(table, () =>
      service().reissue(f.owner.auth, f.org.id, old.invitation.id),
    );
    expect(
      (
        await db().invitation.findUniqueOrThrow({
          where: { id: old.invitation.id },
        })
      ).revokedAt,
    ).toBeNull();
    expect(await db().invitation.count()).toBe(1);
    expect(await db().notificationJob.count()).toBe(1);
    expect(await db().auditEvent.count()).toBe(1);
  }
});
it.each([
  ['memberships', 'INSERT'],
  ['invitations', 'UPDATE'],
  ['audit_events', 'INSERT'],
  ['sessions', 'INSERT'],
] as const)(
  'rolls back new-user acceptance after %s %s failure',
  async (table, operation) => {
    const f = await fixture();
    const i = await issued(f);
    const before = {
      users: await db().user.count(),
      members: await db().membership.count(),
      sessions: await db().session.count(),
    };
    await failure(table, () => service().accept(fresh(i.token)), operation);
    expect(await db().user.count()).toBe(before.users);
    expect(
      await db().user.count({ where: { email: i.invitation.email } }),
    ).toBe(0);
    expect(await db().membership.count()).toBe(before.members);
    expect(await db().session.count()).toBe(before.sessions);
    expect(
      (
        await db().invitation.findUniqueOrThrow({
          where: { id: i.invitation.id },
        })
      ).consumedAt,
    ).toBeNull();
    expect(await db().auditEvent.count()).toBe(1);
    expect(await db().notificationJob.count()).toBe(1);
  },
);
it.each([
  ['memberships', 'UPDATE'],
  ['invitations', 'UPDATE'],
  ['audit_events', 'INSERT'],
  ['sessions', 'INSERT'],
] as const)(
  'rolls back existing-account reactivation/rotation after %s %s failure',
  async (table, operation) => {
    const f = await fixture();
    const account = await user();
    const member = await db().membership.create({
      data: {
        userId: account.user.id,
        organizationId: f.org.id,
        role: 'STAFF',
        status: 'REVOKED',
      },
    });
    const i = await issued(f, 'STAFF', account.user.email);
    const sessionCount = await db().session.count();
    await failure(
      table,
      () => service().accept({ token: i.token }, account.auth),
      operation,
    );
    expect(await db().session.count()).toBe(sessionCount);
    expect(await db().auditEvent.count()).toBe(1);
    expect(
      (await db().membership.findUniqueOrThrow({ where: { id: member.id } }))
        .status,
    ).toBe('REVOKED');
    expect(
      (await db().session.findUniqueOrThrow({ where: { id: account.auth.id } }))
        .revokedAt,
    ).toBeNull();
    expect(
      (
        await db().invitation.findUniqueOrThrow({
          where: { id: i.invitation.id },
        })
      ).consumedAt,
    ).toBeNull();
  },
);
it('fails issuance honestly when delivery is disabled, while revocation and acceptance remain available', async () => {
  const f = await fixture();
  const i = await issued(f);
  const disabled = createInvitationService(db(), {
    ...opened.config,
    email: { enabled: false },
  });
  await expect(
    disabled.create(f.owner.auth, f.org.id, {
      role: 'STAFF',
      email: 'disabled@example.test',
    }),
  ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  await expect(
    disabled.reissue(f.owner.auth, f.org.id, i.invitation.id),
  ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  await disabled.accept(fresh(i.token));
  const next = await issued(f);
  await disabled.revoke(f.owner.auth, f.org.id, next.invitation.id);
});
it('registers real delivery eligibility, captures invitation SMTP and keeps committed issuance after SMTP failure', async () => {
  const f = await fixture();
  const i = await issued(f, 'CLIENT');
  const broken = createDeliveryRunner(
    opened.persistence,
    email,
    {
      send() {
        return Promise.reject(new DeliveryError('SMTP_TEMPORARY'));
      },
      close() {},
    },
    { 'tenant:INVITATION': invitationDeliveryEligible },
    () => {},
  );
  await broken.tick();
  await broken.stop();
  expect(
    (await db().notificationJob.findUniqueOrThrow({ where: { id: i.job.id } }))
      .state,
  ).toBe('PENDING');
  expect(await db().invitation.count()).toBe(1);
  expect(await db().auditEvent.count()).toBe(1);
  await db().notificationJob.update({
    where: { id: i.job.id },
    data: { scheduledAt: new Date() },
  });
  await startSink(sink);
  const transport = createSmtpTransport(email, opened.config.appOrigin);
  const runner = createDeliveryRunner(
    opened.persistence,
    email,
    transport,
    { 'tenant:INVITATION': invitationDeliveryEligible },
    () => {},
  );
  try {
    await runner.tick();
    expect(
      (
        await db().notificationJob.findUniqueOrThrow({
          where: { id: i.job.id },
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
    // Boolean assertion avoids exposing token-bearing mail content in failure diffs.
    expect(
      capture.Text.includes(
        `${opened.config.appOrigin}/invitations/accept#token=${i.token}`,
      ),
    ).toBe(true);
  } finally {
    await runner.stop();
    await stopSink(sink);
    await cleanupSink(sink);
  }
});
it('skips unsent mail after revoke, acceptance, archive, account disable or incompatible membership', async () => {
  const f = await fixture();
  const revoked = await issued(f);
  const accepted = await issued(f);
  const archived = await issued(f, 'CLIENT');
  const account = await user();
  const disabled = await issued(f, 'STAFF', account.user.email);
  await service().revoke(f.owner.auth, f.org.id, revoked.invitation.id);
  await service().accept(fresh(accepted.token));
  await db().client.update({
    where: { id: f.client.id },
    data: { archivedAt: new Date() },
  });
  await db().user.update({
    where: { id: account.user.id },
    data: { status: 'DISABLED' },
  });
  const other = await user();
  const changed = await issued(f, 'STAFF', other.user.email);
  await db().membership.create({
    data: { organizationId: f.org.id, userId: other.user.id, role: 'OWNER' },
  });
  let sends = 0;
  const runner = createDeliveryRunner(
    opened.persistence,
    email,
    {
      send() {
        sends++;
        return Promise.resolve();
      },
      close() {},
    },
    { 'tenant:INVITATION': invitationDeliveryEligible },
    () => {},
  );
  try {
    for (let n = 0; n < 5; n++) await runner.tick();
  } finally {
    await runner.stop();
  }
  expect(sends).toBe(0);
  for (const i of [revoked, accepted, archived, disabled, changed])
    expect(
      (
        await db().notificationJob.findUniqueOrThrow({
          where: { id: i.job.id },
        })
      ).state,
    ).toBe('SKIPPED');
});
it('enforces database role/client, same-tenant source and pending uniqueness constraints', async () => {
  const f = await fixture();
  const i = await issued(f);
  const data = {
    organizationId: f.org.id,
    email: `${randomUUID()}@example.test`,
    role: 'STAFF' as const,
    tokenHash: createSessionGrant(600).tokenHash,
    expiresAt: new Date(Date.now() + 600000),
  };
  await expect(
    db().invitation.create({ data: { ...data, role: 'OWNER' } }),
  ).rejects.toThrow();
  await expect(
    db().invitation.create({ data: { ...data, role: 'CLIENT' } }),
  ).rejects.toThrow();
  await expect(
    db().invitation.create({ data: { ...data, clientId: f.client.id } }),
  ).rejects.toThrow();
  await expect(
    db().invitation.create({
      data: {
        ...data,
        organizationId: f.foreign.id,
        role: 'CLIENT',
        clientId: f.client.id,
      },
    }),
  ).rejects.toThrow();
  await expect(
    db().invitation.create({ data: { ...data, email: i.invitation.email } }),
  ).rejects.toThrow();
  await expect(
    db().notificationJob.update({
      where: { id: i.job.id },
      data: { organizationId: f.foreign.id },
    }),
  ).rejects.toThrow();
  await expect(
    db().notificationJob.update({
      where: { id: i.job.id },
      data: { sourceId: randomUUID() },
    }),
  ).rejects.toThrow();
});
it('exposes real scoped creation and acceptance HTTP contracts with fresh session after commit', async () => {
  const f = await fixture();
  const app = createApp({
    config: opened.config,
    database: opened.persistence,
    logger: () => {},
    invitations: service(),
    clients: createClientService(db()),
    organizations: createOrganizationService(db()),
    sessions: createSessionService(db()),
    registerOwner: createRegistrationService(createRegistrationStore(db())),
  });
  const agent = request.agent(app);
  const csrf = await agent
    .get('/api/v1/auth/csrf')
    .set('Cookie', `dcs_session=${f.owner.grant.token}`);
  const response = await agent
    .post(`/api/v1/organizations/${f.org.id}/invitations`)
    .set('Cookie', `dcs_session=${f.owner.grant.token}`)
    .set('Origin', opened.config.appOrigin)
    .set('X-CSRF-Token', (csrf.body as { csrfToken: string }).csrfToken)
    .send({ role: 'STAFF', email: 'http-invitee@example.test' });
  expect(response.status).toBe(201);
  const invitation = (response.body as { invitation: { id: string } })
    .invitation;
  const job = await db().notificationJob.findFirstOrThrow({
    where: { sourceId: invitation.id },
  });
  const payload = decryptPayload(
    email,
    jobContext({ ...job, lane: 'tenant', scopeId: job.organizationId }),
    job.payload!,
  );
  const anonymous = request.agent(app);
  const proof = await anonymous.get('/api/v1/auth/csrf');
  const accepted = await anonymous
    .post('/api/v1/invitations/accept')
    .set('Origin', opened.config.appOrigin)
    .set('X-CSRF-Token', (proof.body as { csrfToken: string }).csrfToken)
    .send(fresh(payload.token));
  expect(accepted.status).toBe(200);
  expect(JSON.stringify(accepted.body).includes(payload.token)).toBe(false);
  const me = await anonymous.get('/api/v1/auth/me');
  expect(me.status).toBe(200);
  expect((me.body as { workspaces: unknown[] }).workspaces).toHaveLength(1);
});
it('consumes a new-account invitation once under concurrent acceptance', async () => {
  const f = await fixture();
  const i = await issued(f);
  const outcomes = await Promise.allSettled([
    service().accept(fresh(i.token)),
    service().accept(fresh(i.token)),
  ]);
  expect(outcomes.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(outcomes.find((r) => r.status === 'rejected')).toMatchObject({
    status: 'rejected',
    reason: { code: 'INVITATION_INVALID' },
  });
  const account = await db().user.findUniqueOrThrow({
    where: { email: i.invitation.email },
  });
  expect(
    await db().membership.count({
      where: { userId: account.id, organizationId: f.org.id },
    }),
  ).toBe(1);
  expect(await db().session.count({ where: { userId: account.id } })).toBe(1);
});
async function waitBlocked(pid: number, count = 1) {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const result = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))',
      [pid],
    );
    if (result.rows[0]!.count >= count) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error('Expected blocked invitation transaction');
}
it('rechecks active-client state after acceptance waits for organization serialization', async () => {
  const f = await fixture();
  const account = await user();
  const i = await issued(f, 'CLIENT', account.user.email);
  const blocker = await pool.connect();
  let outcomes: ReturnType<typeof Promise.allSettled> | undefined;
  try {
    await blocker.query('BEGIN');
    const held = await blocker.query<{ pid: number }>(
      'SELECT pg_backend_pid() AS pid FROM organizations WHERE id=$1 FOR UPDATE',
      [f.org.id],
    );
    outcomes = Promise.allSettled([
      service().accept({ token: i.token }, account.auth),
    ]);
    await waitBlocked(held.rows[0]!.pid);
    await blocker.query('UPDATE clients SET archived_at=now() WHERE id=$1', [
      f.client.id,
    ]);
    await blocker.query('COMMIT');
    expect((await outcomes)[0]).toMatchObject({
      status: 'rejected',
      reason: { code: 'INVITATION_INVALID' },
    });
    expect(
      (
        await db().invitation.findUniqueOrThrow({
          where: { id: i.invitation.id },
        })
      ).consumedAt,
    ).toBeNull();
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
    if (outcomes) await outcomes;
  }
});
it('rechecks actor authority after issuance waits for organization serialization', async () => {
  const f = await fixture();
  const blocker = await pool.connect();
  let outcomes: ReturnType<typeof Promise.allSettled> | undefined;
  try {
    await blocker.query('BEGIN');
    const held = await blocker.query<{ pid: number }>(
      'SELECT pg_backend_pid() AS pid FROM organizations WHERE id=$1 FOR UPDATE',
      [f.org.id],
    );
    outcomes = Promise.allSettled([
      service().create(f.staff.auth, f.org.id, {
        role: 'CLIENT',
        clientId: f.client.id,
        email: 'waiting@example.test',
      }),
    ]);
    await waitBlocked(held.rows[0]!.pid);
    await blocker.query("UPDATE memberships SET status='REVOKED' WHERE id=$1", [
      f.staff.member.id,
    ]);
    await blocker.query('COMMIT');
    expect((await outcomes)[0]).toMatchObject({
      status: 'rejected',
      reason: { code: 'NOT_FOUND' },
    });
    expect(await db().invitation.count()).toBe(0);
    expect(await db().notificationJob.count()).toBe(0);
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
    if (outcomes) await outcomes;
  }
});
it('accepts opposite-workspace invitations concurrently without cross-organization audit locks', async () => {
  const f = await fixture();
  const first = await user();
  const second = await user();
  // Both accounts have active compatible membership in both organizations.
  await db().membership.createMany({
    data: [first, second].flatMap((account) =>
      [f.org.id, f.foreign.id].map((organizationId) => ({
        organizationId,
        userId: account.user.id,
        role: 'STAFF' as const,
      })),
    ),
  });
  const firstInvite = await issued(f, 'STAFF', first.user.email);
  const { invitation: secondInvitation } = await service().create(
    f.outsider.auth,
    f.foreign.id,
    { role: 'STAFF', email: second.user.email },
  );
  const secondJob = await db().notificationJob.findFirstOrThrow({
    where: { sourceId: secondInvitation.id },
  });
  const secondPayload = decryptPayload(
    email,
    jobContext({ ...secondJob, lane: 'tenant', scopeId: f.foreign.id }),
    secondJob.payload!,
  );
  const blocker = await pool.connect();
  let outcomes: ReturnType<typeof Promise.allSettled> | undefined;
  try {
    // Hold both accepts at their first audit insertion, after each owns its
    // distinct Organization lock. This forces the former fanout lock inversion.
    await blocker.query('SELECT pg_advisory_lock(330033)');
    await pool.query(`CREATE FUNCTION invitation_test_audit_gate() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(330033); RETURN NEW; END $$`);
    await pool.query(`CREATE TRIGGER invitation_test_audit_gate BEFORE INSERT ON audit_events
      FOR EACH ROW WHEN (NEW.action='invitation.accepted') EXECUTE FUNCTION invitation_test_audit_gate()`);
    const held = await blocker.query<{ pid: number }>(
      'SELECT pg_backend_pid() AS pid',
    );
    outcomes = Promise.allSettled([
      service().accept({ token: firstInvite.token }, first.auth),
      service().accept({ token: secondPayload.token }, second.auth),
    ]);
    await waitBlocked(held.rows[0]!.pid, 2);
    await blocker.query('SELECT pg_advisory_unlock(330033)');
    expect((await outcomes).map((result) => result.status)).toEqual([
      'fulfilled',
      'fulfilled',
    ]);
    const events = await db().auditEvent.findMany({
      where: { action: 'auth.session_replaced' },
      select: { organizationId: true, actorId: true, metadata: true },
    });
    expect(events).toHaveLength(2);
    expect(events).toEqual(
      expect.arrayContaining([
        {
          organizationId: f.org.id,
          actorId: first.user.id,
          metadata: { reason: 'INVITATION' },
        },
        {
          organizationId: f.foreign.id,
          actorId: second.user.id,
          metadata: { reason: 'INVITATION' },
        },
      ]),
    );
    for (const account of [first, second]) {
      expect(
        (
          await db().session.findUniqueOrThrow({
            where: { id: account.auth.id },
          })
        ).revokedAt,
      ).not.toBeNull();
      expect(
        await db().session.count({
          where: { userId: account.user.id, revokedAt: null },
        }),
      ).toBe(1);
      expect(
        await db().membership.count({ where: { userId: account.user.id } }),
      ).toBe(2);
    }
    expect(
      await db().invitation.count({ where: { consumedAt: { not: null } } }),
    ).toBe(2);
  } finally {
    await blocker.query('SELECT pg_advisory_unlock(330033)');
    blocker.release();
    if (outcomes) await outcomes;
    await pool.query(
      'DROP TRIGGER IF EXISTS invitation_test_audit_gate ON audit_events',
    );
    await pool.query('DROP FUNCTION IF EXISTS invitation_test_audit_gate()');
  }
});
