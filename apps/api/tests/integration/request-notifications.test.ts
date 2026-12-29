import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import {
  settings,
  startSink,
  stopSink,
  cleanupSink,
} from '../../../../infra/email/local-email.js';
import type { EnabledEmail } from '../../src/config/email.js';
import { openTestPersistence, clearTestData } from '../support/postgres.js';
import { createSessionGrant } from '../../src/modules/auth/session-token.js';
import { createTemplateService } from '../../src/modules/templates/template-service.js';
import { createRequestService } from '../../src/modules/requests/request-service.js';
import { createRequestSchema } from '../../src/modules/requests/request-schema.js';
import { requestDeliveryEligible } from '../../src/modules/requests/request-notifications.js';
import {
  enqueueTenantNotification,
  enqueueAccountReset,
  jobContext,
  tenantJobStatus,
} from '../../src/modules/notifications/store.js';
import { decryptPayload } from '../../src/modules/notifications/payload.js';
import { createDeliveryRunner } from '../../src/modules/notifications/runner.js';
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
beforeAll(async () => {
  opened = await openTestPersistence();
});
afterEach(async () => {
  await clearTestData(opened.persistence);
});
afterAll(async () => {
  await opened?.persistence.close();
});
async function fixture() {
  const db = opened.persistence.client;
  const org = await db.organization.create({
    data: { name: 'Synthetic Notification Firm' },
  });
  const foreign = await db.organization.create({
    data: { name: 'Synthetic Other Firm' },
  });
  const client = await db.client.create({
    data: {
      organizationId: org.id,
      businessName: 'Synthetic Client',
      contactEmail: 'metadata@example.test',
      internalNotes: 'PRIVATE_INTERNAL_NOTE',
    },
  });
  const other = await db.client.create({
    data: { organizationId: org.id, businessName: 'Synthetic Other Client' },
  });
  async function actor(
    role: 'OWNER' | 'CLIENT' = 'CLIENT',
    organizationId = org.id,
    clientId: string | null = client.id,
  ) {
    const user = await db.user.create({
      data: {
        email: `${randomUUID()}@example.test`,
        displayName: 'Synthetic User',
        passwordHash: 'SYNTHETIC_HASH',
      },
    });
    const member = await db.membership.create({
      data: {
        organizationId,
        clientId: role === 'CLIENT' ? clientId : null,
        userId: user.id,
        role,
      },
    });
    return { user, member };
  }
  const owner = await actor('OWNER');
  const grant = createSessionGrant(600);
  const session = await db.session.create({
    data: {
      userId: owner.user.id,
      tokenHash: grant.tokenHash,
      expiresAt: grant.expiresAt,
    },
  });
  const auth = { id: session.id, userId: owner.user.id };
  const template = (
    await createTemplateService(db).create(auth, org.id, {
      name: 'Synthetic Template',
      items: [{ label: 'PRIVATE_DOCUMENT_LABEL' }],
    })
  ).template;
  const input = createRequestSchema.parse({
    clientId: client.id,
    templateId: template.id,
    expectedTemplateRevision: 1,
    title: 'PRIVATE_REQUEST_TITLE',
    periodLabel: 'Synthetic period',
    instructions: 'PRIVATE_INSTRUCTIONS',
    dueDate: '2027-01-15',
  });
  const service = createRequestService(db, email);
  const create = (key = 'synthetic-request') =>
    service.create(auth, org.id, key, input);
  return {
    db,
    org,
    foreign,
    client,
    other,
    owner,
    auth,
    actor,
    input,
    create,
    service,
  };
}
const rows = () =>
  opened.persistence.client.notificationJob.findMany({
    orderBy: { id: 'asc' },
  });
function inputFor(
  job: Awaited<ReturnType<typeof rows>>[number],
  recipient: string,
) {
  return {
    scopeId: job.organizationId,
    sourceId: job.sourceId,
    eventType: 'NEW_REQUEST' as const,
    recipientMembershipId: job.recipientMembershipId!,
    logicalEventKey: job.logicalEventKey,
    expiresAt: job.expiresAt,
    payload: { recipient },
  };
}
function runner(transport: MailTransport, lines: string[] = []) {
  return createDeliveryRunner(
    opened.persistence,
    email,
    transport,
    { 'tenant:NEW_REQUEST': requestDeliveryEligible },
    createLogger('worker', (line) => lines.push(line)),
  );
}
it('atomically queues one encrypted logical job per eligible contact and preserves the receipt on concurrent replay', async () => {
  const f = await fixture();
  const first = await f.actor();
  const second = await f.actor();
  const revoked = await f.actor();
  await f.db.membership.update({
    where: { id: revoked.member.id },
    data: { status: 'REVOKED' },
  });
  const disabled = await f.actor();
  await f.db.user.update({
    where: { id: disabled.user.id },
    data: { status: 'DISABLED' },
  });
  await f.actor('CLIENT', f.org.id, f.other.id);
  await f.actor('OWNER', f.foreign.id);
  const receipts = await Promise.all([f.create(), f.create(), f.create()]);
  expect(receipts[0]).toEqual(receipts[1]);
  expect(receipts[0]).toEqual(receipts[2]);
  expect(receipts[0].notification.status).toBe('QUEUED');
  const jobs = await rows();
  expect(jobs).toHaveLength(2);
  expect(jobs.map((j) => j.recipientMembershipId).sort()).toEqual(
    [first.member.id, second.member.id].sort(),
  );
  for (const job of jobs) {
    const context = {
      ...job,
      lane: 'tenant' as const,
      scopeId: job.organizationId,
    };
    const payload = decryptPayload(
      email,
      jobContext(context),
      job.payload!,
      'NEW_REQUEST',
    );
    expect(Object.keys(payload)).toEqual(['recipient']);
    expect(job.payload).not.toContain(payload.recipient);
    expect(job).toMatchObject({
      eventType: 'NEW_REQUEST',
      requestId: receipts[0].request.id,
      sourceId: receipts[0].request.id,
    });
    const input = inputFor(job, payload.recipient);
    const duplicates = await Promise.all(
      [1, 2].map(() =>
        f.db.$transaction((tx) => enqueueTenantNotification(tx, email, input)),
      ),
    );
    expect(duplicates).toEqual([job.id, job.id]);
    await expect(
      f.db.$transaction((tx) =>
        enqueueTenantNotification(tx, email, {
          ...input,
          payload: { recipient: 'changed@example.test' },
        }),
      ),
    ).rejects.toMatchObject({ code: 'EVENT_CONFLICT' });
    await expect(
      f.db.$transaction((tx) =>
        enqueueTenantNotification(tx, email, {
          ...input,
          logicalEventKey: 'different-key',
        }),
      ),
    ).rejects.toMatchObject({ code: 'EVENT_CONFLICT' });
    await expect(
      f.db.$transaction((tx) => enqueueAccountReset(tx, email, input)),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_EVENT' });
    const status = await f.db.$transaction((tx) =>
      tenantJobStatus(tx, f.org.id, job.id),
    );
    expect(JSON.stringify(status)).not.toContain(payload.recipient);
    expect(JSON.stringify(status)).not.toContain('payload');
    expect(
      await f.db.$transaction((tx) =>
        tenantJobStatus(tx, f.foreign.id, job.id),
      ),
    ).toEqual([]);
    expect(() =>
      decryptPayload(
        email,
        jobContext({ ...context, recipientMembershipId: randomUUID() }),
        job.payload!,
        'NEW_REQUEST',
      ),
    ).toThrow('PAYLOAD_INVALID');
  }
  await f.db.membership.updateMany({
    where: { clientId: f.client.id },
    data: { status: 'REVOKED' },
  });
  expect(
    await createRequestService(f.db).create(
      f.auth,
      f.org.id,
      'synthetic-request',
      f.input,
    ),
  ).toEqual(receipts[0]);
  expect(await f.db.request.count()).toBe(1);
  expect(await f.db.requestItem.count()).toBe(1);
  expect(await f.db.notificationJob.count()).toBe(2);
  expect(
    await f.db.auditEvent.findMany({
      where: { action: 'request.created' },
      select: { metadata: true },
    }),
  ).toEqual([{ metadata: {} }]);
});
it('creates explicit stable no-recipient and disabled-email outcomes without using client contact metadata or later backfill', async () => {
  const f = await fixture();
  const noRecipient = await f.create();
  expect(noRecipient.notification.status).toBe('NO_RECIPIENT');
  await f.actor();
  expect(await f.create()).toEqual(noRecipient);
  const disabled = await createRequestService(f.db).create(
    f.auth,
    f.org.id,
    'disabled',
    f.input,
  );
  expect(disabled.notification.status).toBe('EMAIL_UNAVAILABLE');
  expect(await f.create('disabled')).toEqual(disabled);
  expect(await rows()).toEqual([]);
  expect(await f.db.request.count()).toBe(2);
});
it('rolls back request, snapshots, audit, receipt and all jobs when an enabled queue insertion fails', async () => {
  const f = await fixture();
  await f.actor();
  await f.actor();
  await f.db.$executeRawUnsafe(
    `CREATE FUNCTION reject_new_request_mail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS (SELECT 1 FROM notification_jobs WHERE event_type='NEW_REQUEST') THEN RAISE EXCEPTION 'synthetic queue failure'; END IF; RETURN NEW; END $$`,
  );
  await f.db.$executeRawUnsafe(
    `CREATE TRIGGER reject_new_request_mail BEFORE INSERT ON notification_jobs FOR EACH ROW EXECUTE FUNCTION reject_new_request_mail()`,
  );
  try {
    await expect(f.create()).rejects.toThrow();
  } finally {
    await f.db.$executeRawUnsafe(
      'DROP TRIGGER reject_new_request_mail ON notification_jobs',
    );
    await f.db.$executeRawUnsafe('DROP FUNCTION reject_new_request_mail()');
  }
  expect(await f.db.request.count()).toBe(0);
  expect(await f.db.requestItem.count()).toBe(0);
  expect(await f.db.idempotencyRecord.count()).toBe(0);
  expect(
    await f.db.auditEvent.count({ where: { action: 'request.created' } }),
  ).toBe(0);
  expect(await rows()).toEqual([]);
});
it.each([
  'cancelled',
  'completed',
  'archived',
  'revoked',
  'disabled',
  'address-changed',
  'client-changed',
  'role-changed',
] as const)(
  'skips and purges mail after fresh %s eligibility changes',
  async (change) => {
    const f = await fixture();
    const contact = await f.actor();
    const receipt = await f.create();
    if (change === 'cancelled')
      await f.service.cancel(f.auth, f.org.id, receipt.request.id, {
        expectedRevision: 1,
        reason: 'Synthetic cancellation',
      });
    if (change === 'completed') {
      await f.db.requestItem.updateMany({ data: { status: 'APPROVED' } });
      await f.db.request.update({
        where: { id: receipt.request.id },
        data: { state: 'COMPLETED', completedAt: new Date() },
      });
    }
    if (change === 'archived')
      await f.db.client.update({
        where: { id: f.client.id },
        data: { archivedAt: new Date() },
      });
    if (change === 'revoked')
      await f.db.membership.update({
        where: { id: contact.member.id },
        data: { status: 'REVOKED' },
      });
    if (change === 'disabled')
      await f.db.user.update({
        where: { id: contact.user.id },
        data: { status: 'DISABLED' },
      });
    if (change === 'address-changed')
      await f.db.user.update({
        where: { id: contact.user.id },
        data: { email: 'changed@example.test' },
      });
    if (change === 'client-changed')
      await f.db.membership.update({
        where: { id: contact.member.id },
        data: { clientId: f.other.id },
      });
    if (change === 'role-changed')
      await f.db.membership.update({
        where: { id: contact.member.id },
        data: { role: 'STAFF', clientId: null },
      });
    let sent = false;
    const delivery = runner({
      send: () => {
        sent = true;
        return Promise.resolve();
      },
      close() {},
    });
    try {
      expect(await delivery.tick()).toBe(true);
    } finally {
      await delivery.stop();
    }
    expect(sent).toBe(false);
    expect(await rows()).toMatchObject([{ state: 'SKIPPED', payload: null }]);
  },
);
it('enforces SQL event/source and same-tenant request/recipient references', async () => {
  const f = await fixture();
  await f.actor();
  await f.create();
  const job = (await rows())[0]!;
  const foreignContact = await f.actor('OWNER', f.foreign.id);
  const foreignClient = await f.db.client.create({
    data: {
      organizationId: f.foreign.id,
      businessName: 'Synthetic Foreign Client',
    },
  });
  const foreignRequest = await f.db.request.create({
    data: {
      organizationId: f.foreign.id,
      clientId: foreignClient.id,
      title: 'Synthetic Foreign Request',
      periodLabel: 'Synthetic period',
      dueAt: new Date('2027-01-15T23:59:59.999Z'),
      dueDateTimezone: 'UTC',
    },
  });
  // Keep the source-equality check satisfied so only the Request FK rejects these.
  for (const requestId of [randomUUID(), foreignRequest.id]) {
    await expect(
      f.db.notificationJob.update({
        where: { id: job.id },
        data: { requestId, sourceId: requestId },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  }
  for (const data of [
    { requestId: null },
    { recipientMembershipId: null },
    { sourceId: randomUUID() },
    { recipientMembershipId: foreignContact.member.id },
    { requestId: randomUUID() },
    { eventType: 'SYNTHETIC' },
    { eventType: 'UNKNOWN' },
  ])
    await expect(
      f.db.notificationJob.update({ where: { id: job.id }, data }),
    ).rejects.toThrow();
});
it('delivers generic non-bearer workspace mail through native SMTP and purges encrypted payloads without logging recipients', async () => {
  const f = await fixture();
  const contact = await f.actor();
  await f.create();
  const job = (await rows())[0]!;
  const lines: string[] = [];
  await startSink(sink);
  const delivery = runner(
    createSmtpTransport(email, opened.config.appOrigin),
    lines,
  );
  try {
    expect(await delivery.tick()).toBe(true);
    expect(await rows()).toMatchObject([{ state: 'SENT', payload: null }]);
    // Terminal logical deduplication still works after encrypted content is purged.
    expect(
      await f.db.$transaction((tx) =>
        enqueueTenantNotification(tx, email, inputFor(job, contact.user.email)),
      ),
    ).toBe(job.id);
    const listing = (await (
      await fetch(`http://127.0.0.1:${sink.uiPort}/api/v1/messages`)
    ).json()) as { messages: { ID: string; MessageID: string }[] };
    const message = listing.messages.find((m) => m.MessageID.includes(job.id));
    expect(message).toBeDefined();
    const detail = (await (
      await fetch(
        `http://127.0.0.1:${sink.uiPort}/api/v1/message/${message!.ID}`,
      )
    ).json()) as {
      Text: string;
      To: { Address: string }[];
      Attachments: unknown[];
    };
    expect(detail.To.map((to) => to.Address)).toEqual([contact.user.email]);
    const links = detail.Text.match(/https?:\/\/\S+/g);
    expect(links).toEqual([
      new URL('/workspace', opened.config.appOrigin).href,
    ]);
    expect(new URL(links![0]).hash).toBe('');
    expect(new URL(links![0]).search).toBe('');
    expect(detail.Text).not.toMatch(/token|PRIVATE_|metadata@example/);
    expect(detail.Attachments).toEqual([]);
    expect(lines.join()).not.toContain(contact.user.email);
    expect(lines.join()).not.toContain(job.payload);
  } finally {
    await delivery.stop();
    await stopSink(sink);
    await cleanupSink(sink);
  }
});
