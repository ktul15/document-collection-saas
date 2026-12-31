import pg from 'pg';
import { createServer } from 'node:http';
import { workerProcess } from '../support/worker-process.js';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { openTestPersistence, clearTestData } from '../support/postgres.js';
import { createApp } from '../../src/app.js';
import { createClientService } from '../../src/modules/clients/client-service.js';
import { createOrganizationService } from '../../src/modules/orgs/org-service.js';
import { createSessionService } from '../../src/modules/auth/session-service.js';
import { createSessionGrant } from '../../src/modules/auth/session-token.js';
import { createRequestService } from '../../src/modules/requests/request-service.js';
import {
  createUploadService,
  type UploadStorage,
} from '../../src/modules/submissions/upload-service.js';
import { createUploadStore } from '../../src/modules/submissions/upload-store.js';
import {
  cleanupUploads,
  uploadCleanupSummary,
  createUploadCleanup,
} from '../../src/modules/submissions/upload-cleanup.js';
import { defaultUploadConfig } from '../../src/config/uploads.js';
import type { StorageConfig } from '../../src/config/storage.js';
import type { MembershipRole } from '../../src/generated/prisma/client.js';

let pool: pg.Pool;
let opened: Awaited<ReturnType<typeof openTestPersistence>>;
beforeAll(async () => {
  opened = await openTestPersistence();
  pool = new pg.Pool({
    connectionString: opened.config.databaseUrl,
    max: 2,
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
const pdf = Buffer.from('%PDF-1.7\nDEMO — NOT REAL FINANCIAL DATA');
const storageConfig: Extract<StorageConfig, { enabled: true }> = {
  enabled: true,
  endpoint: 'http://127.0.0.1:19010',
  region: 'us-east-1',
  bucket: 'synthetic-test',
  accessKey: 'SYNTHETIC_ACCESS_KEY',
  secretKey: 'SYNTHETIC_SECRET_KEY_NOT_A_CREDENTIAL',
  timeoutMs: 1000,
  maxFileBytes: 256,
};
async function fixture(config = defaultUploadConfig, maxBytes = 256) {
  const db = opened.persistence.client;
  const org = await db.organization.create({
    data: { name: 'Synthetic Firm' },
  });
  const client = await db.client.create({
    data: { organizationId: org.id, businessName: 'Synthetic Client' },
  });
  const other = await db.client.create({
    data: { organizationId: org.id, businessName: 'Other Synthetic Client' },
  });
  async function actor(role: MembershipRole, clientId: string | null = null) {
    const user = await db.user.create({
      data: {
        email: `${randomUUID()}@example.test`,
        displayName: 'Synthetic',
        passwordHash: 'SYNTHETIC',
      },
    });
    const member = await db.membership.create({
      data: { userId: user.id, organizationId: org.id, role, clientId },
    });
    const grant = createSessionGrant(600);
    const session = await db.session.create({
      data: {
        userId: user.id,
        tokenHash: grant.tokenHash,
        expiresAt: grant.expiresAt,
      },
    });
    return { member, grant, auth: { id: session.id, userId: user.id } };
  }
  const contact = await actor('CLIENT', client.id);
  const second = await actor('CLIENT', client.id);
  const owner = await actor('OWNER');
  const staff = await actor('STAFF');
  const outsider = await actor('CLIENT', other.id);
  const req = await db.request.create({
    data: {
      organizationId: org.id,
      clientId: client.id,
      title: 'Synthetic Request',
      periodLabel: '2026-12',
      dueAt: new Date(),
      dueDateTimezone: 'UTC',
      items: {
        create: [
          { label: 'DEMO document', order: 0 },
          { label: 'Second DEMO document', order: 1 },
        ],
      },
    },
    include: { items: { orderBy: { order: 'asc' } } },
  });
  const objects = new Map<string, Buffer>();
  const retired = new Set<string>();
  const storage: UploadStorage = {
    put: vi.fn<UploadStorage['put']>(async (key, body) => {
      const chunks: Buffer[] = [];
      for await (const chunk of body) chunks.push(chunk as Buffer);
      if (objects.has(key) || retired.has(key))
        throw new Error('Synthetic immutable collision');
      objects.set(key, Buffer.concat(chunks));
    }),
    retire: vi.fn<UploadStorage['retire']>((key) => {
      objects.delete(key);
      retired.add(key);
      return Promise.resolve();
    }),
  };
  const uploads = createUploadService(
    db,
    storage,
    { ...storageConfig, maxFileBytes: maxBytes },
    config,
  );
  const app = createApp({
    config: opened.config,
    database: opened.persistence,
    logger: () => {},
    registerOwner: () => Promise.reject(new Error('unused')),
    sessions: createSessionService(db),
    organizations: createOrganizationService(db),
    clients: createClientService(db),
    requests: createRequestService(db),
    uploads,
  });
  const target = {
    organizationId: org.id,
    requestId: req.id,
    itemId: req.items[0]!.id,
    expectedRevision: 1,
  };
  const path = `/api/v1/organizations/${org.id}/requests/${req.id}/items/${target.itemId}/submissions`;
  async function http(who = contact) {
    const agent = request.agent(app);
    const cookie = `dcs_session=${who.grant.token}`;
    const boot = await agent.get('/api/v1/auth/csrf').set('Cookie', cookie);
    return (revision = 1, route = path) =>
      agent
        .post(route)
        .set('Cookie', cookie)
        .set('Origin', opened.config.appOrigin)
        .set('X-CSRF-Token', (boot.body as { csrfToken: string }).csrfToken)
        .set('If-Match', `"${revision}"`);
  }
  return {
    db,
    org,
    client,
    other,
    contact,
    second,
    owner,
    staff,
    outsider,
    req,
    objects,
    retired,
    storage,
    uploads,
    target,
    path,
    app,
    http,
  };
}
async function send(f: Awaited<ReturnType<typeof fixture>>, revision = 1) {
  return (await f.http())(revision).attach('file', pdf, {
    filename: 'DEMO.pdf',
    contentType: 'application/pdf',
  });
}
it('publishes private immutable metadata, revisions, current pointer and safe audit; stale replay conflicts', async () => {
  const f = await fixture();
  const response = await send(f);
  expect(response.status).toBe(201);
  expect(response.body).toMatchObject({
    submission: { version: 1, status: 'PENDING_REVIEW' },
    itemRevision: 2,
    requestRevision: 2,
  });
  const submission = await f.db.submission.findFirstOrThrow();
  const intent = await f.db.uploadIntent.findFirstOrThrow();
  expect(submission).toMatchObject({
    originalFilename: 'DEMO.pdf',
    sizeBytes: BigInt(pdf.length),
  });
  expect(intent).toMatchObject({
    state: 'COMMITTED',
    claimToken: null,
    reservedBytes: pdf.length,
  });
  expect(f.objects.get(intent.storageKey)).toEqual(pdf);
  expect(response.text).not.toContain(intent.storageKey);
  expect(
    await f.db.requestItem.findUnique({ where: { id: f.target.itemId } }),
  ).toMatchObject({
    revision: 2,
    status: 'PENDING_REVIEW',
    currentSubmissionId: submission.id,
  });
  expect(await f.db.auditEvent.findFirst()).toMatchObject({
    action: 'submission.uploaded',
    metadata: {},
  });
  expect((await send(f)).status).toBe(409);
  expect(await f.db.submission.count()).toBe(1);
  expect(await cleanupUploads(f.db, f.storage)).toBe(0);
});
it('retains rejected version and feedback when publishing a replacement', async () => {
  const f = await fixture();
  expect((await send(f)).status).toBe(201);
  const first = await f.db.submission.findFirstOrThrow();
  // Review producer belongs to #65; synthetic persisted review fixture only.
  await f.db.submission.update({
    where: { id: first.id },
    data: {
      status: 'REJECTED',
      reviewerId: f.owner.auth.userId,
      reviewedAt: new Date(),
      rejectionReason: 'DEMO correction requested',
    },
  });
  await f.db.requestItem.update({
    where: { id: f.target.itemId },
    data: { status: 'REJECTED', revision: { increment: 1 } },
  });
  expect((await send(f, 3)).status).toBe(201);
  expect(
    await f.db.submission.findUnique({ where: { id: first.id } }),
  ).toMatchObject({
    status: 'REJECTED',
    rejectionReason: 'DEMO correction requested',
    version: 1,
  });
  expect(await f.db.submission.count()).toBe(2);
  expect(await cleanupUploads(f.db, f.storage)).toBe(0);
  expect(f.storage.retire).not.toHaveBeenCalled();
  expect(f.objects.size).toBe(2);
  expect(
    await f.db.submission.findFirst({ where: { version: 2 } }),
  ).toMatchObject({ status: 'PENDING_REVIEW' });
});
it('denies staff, owner, foreign tenant/client/item, revoked and archived authority before storage', async () => {
  const f = await fixture();
  for (const who of [f.owner, f.staff, f.outsider]) {
    const response = await (
      await f.http(who)
    )().attach('file', pdf, 'DEMO.pdf');
    expect(response.status).toBe(who === f.outsider ? 404 : 403);
  }
  const foreign = await fixture();
  const otherRequest = await f.db.request.create({
    data: {
      organizationId: f.org.id,
      clientId: f.other.id,
      title: 'Other Synthetic Request',
      periodLabel: '2026-12',
      dueAt: new Date(),
      dueDateTimezone: 'UTC',
      items: { create: { label: 'Other DEMO', order: 0 } },
    },
    include: { items: true },
  });
  const ownRequest = await f.db.request.create({
    data: {
      organizationId: f.org.id,
      clientId: f.client.id,
      title: 'Another own Synthetic Request',
      periodLabel: '2026-12',
      dueAt: new Date(),
      dueDateTimezone: 'UTC',
      items: { create: { label: 'Own DEMO', order: 0 } },
    },
    include: { items: true },
  });
  const post = await f.http();
  for (const route of [
    foreign.path,
    f.path.replace(f.target.itemId, foreign.target.itemId),
    f.path.replace(f.req.id, foreign.req.id),
    f.path
      .replace(f.req.id, otherRequest.id)
      .replace(f.target.itemId, otherRequest.items[0]!.id),
    f.path.replace(f.target.itemId, ownRequest.items[0]!.id),

    f.path.replace(f.org.id, randomUUID()),
    f.path.replace(f.req.id, randomUUID()),
    f.path
      .replace(f.target.itemId, f.req.items[1]!.id)
      .replace(f.req.id, randomUUID()),
  ])
    expect((await post(1, route).attach('file', pdf, 'DEMO.pdf')).status).toBe(
      404,
    );
  expect(await f.db.uploadIntent.count()).toBe(0);
  expect(foreign.storage.put).not.toHaveBeenCalled();
  await f.db.client.update({
    where: { id: f.client.id },
    data: { archivedAt: new Date() },
  });
  expect((await send(f)).status).toBe(404);
  await f.db.client.update({
    where: { id: f.client.id },
    data: { archivedAt: null },
  });
  await f.db.membership.update({
    where: { id: f.contact.member.id },
    data: { status: 'REVOKED' },
  });
  expect((await send(f)).status).toBe(404);
  expect(f.storage.put).not.toHaveBeenCalled();
});
it('verifies Origin/CSRF before parsing; rejects invalid revision, type, parts and oversized files safely', async () => {
  const f = await fixture();
  expect(
    (await request(f.app).post(f.path).attach('file', pdf, 'DEMO.pdf')).status,
  ).toBe(401);
  expect(
    (
      await request(f.app)
        .post(f.path)
        .set('Cookie', `dcs_session=${f.contact.grant.token}`)
        .attach('file', pdf, 'DEMO.pdf')
    ).status,
  ).toBe(403);
  expect(
    (
      await (
        await f.http()
      )()
        .set('Origin', 'https://invalid.example')
        .attach('file', pdf, 'DEMO.pdf')
    ).status,
  ).toBe(403);
  expect(await f.db.uploadIntent.count()).toBe(0);
  expect(
    (
      await (
        await f.http()
      )()
        .set('If-Match', '1')
        .attach('file', pdf, 'DEMO.pdf')
    ).status,
  ).toBe(422);
  expect(
    (await (await f.http())().attach('file', pdf, 'DEMO.png')).status,
  ).toBe(415);
  expect(
    (await (await f.http())().attach('file', Buffer.alloc(300), 'DEMO.pdf'))
      .status,
  ).toBe(413);
  expect(
    (
      await (
        await f.http()
      )()
        .attach('file', pdf, 'DEMO.pdf')
        .attach('file', pdf, 'DEMO.pdf')
    ).status,
  ).toBe(422);
  expect(await f.db.submission.count()).toBe(0);
  expect(f.storage.put).not.toHaveBeenCalled();
  expect(
    await f.db.uploadIntent.count({ where: { state: 'CLEANUP_PENDING' } }),
  ).toBe(3);
  await cleanupUploads(f.db, f.storage);
  expect(await f.db.uploadIntent.count({ where: { state: 'DELETED' } })).toBe(
    3,
  );
});
it('denies terminal and ineligible item states', async () => {
  const f = await fixture();
  for (const status of ['PENDING_REVIEW', 'APPROVED'] as const) {
    await f.db.requestItem.update({
      where: { id: f.target.itemId },
      data: { status },
    });
    expect((await send(f)).status).toBe(409);
  }
  await f.db.requestItem.update({
    where: { id: f.target.itemId },
    data: { status: 'MISSING' },
  });
  await createRequestService(f.db).cancel(f.owner.auth, f.org.id, f.req.id, {
    expectedRevision: 1,
    reason: 'Synthetic cancellation',
  });
  expect((await send(f)).status).toBe(409);
  expect(f.storage.put).not.toHaveBeenCalled();
});
it('allows only one concurrent contact to publish the same expected state and reconciles loser', async () => {
  const f = await fixture();
  const a = await f.http();
  const b = await f.http(f.second);
  const responses = await Promise.all([
    a().attach('file', pdf, 'DEMO.pdf'),
    b().attach('file', pdf, 'DEMO.pdf'),
  ]);
  expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(await f.db.submission.count()).toBe(1);
  await cleanupUploads(f.db, f.storage);
  expect(f.objects.size).toBe(1);
});
it('rechecks cancellation, archive and revocation that commit during storage IO', async () => {
  for (const change of ['cancel', 'archive', 'revoke'] as const) {
    const f = await fixture();
    const original = f.storage.put;
    f.storage.put = async (...args) => {
      await original(...args);
      if (change === 'cancel')
        await createRequestService(f.db).cancel(
          f.owner.auth,
          f.org.id,
          f.req.id,
          { expectedRevision: 1, reason: 'Synthetic cancellation' },
        );
      if (change === 'archive')
        await createClientService(f.db).setArchived(
          f.owner.auth,
          f.org.id,
          f.client.id,
          true,
        );
      if (change === 'revoke')
        await createOrganizationService(f.db).revoke(
          f.owner.auth,
          f.org.id,
          f.contact.member.id,
        );
    };
    expect((await send(f)).status).toBe(change === 'cancel' ? 409 : 404);
    expect(
      await f.db.submission.count({ where: { organizationId: f.org.id } }),
    ).toBe(0);
    await cleanupUploads(f.db, f.storage);
    expect(f.objects.size).toBe(0);
  }
});
it('tracks uncertain storage failure and failed cleanup durably, then retries safely', async () => {
  const f = await fixture();
  const original = f.storage.put;
  f.storage.put = async (...args) => {
    await original(...args);
    throw new Error('Synthetic lost storage acknowledgement');
  };
  expect((await send(f)).status).toBe(503);
  expect(await f.db.submission.count()).toBe(0);
  expect(f.objects.size).toBe(1);
  const remove = f.storage.retire;
  f.storage.retire = () => Promise.reject(new Error('Synthetic unavailable'));
  await cleanupUploads(f.db, f.storage);
  expect(await f.db.uploadIntent.findFirst()).toMatchObject({
    state: 'CLEANUP_PENDING',
    attempts: 1,
    claimToken: null,
  });
  f.storage.retire = remove;
  await f.db.uploadIntent.updateMany({ data: { nextAttemptAt: new Date(0) } });
  await cleanupUploads(f.db, f.storage);
  expect(f.objects.size).toBe(0);
  expect(await f.db.uploadIntent.findFirst()).toMatchObject({
    state: 'DELETED',
    attempts: 2,
  });
});
it('rolls back publish and records compensation on a real audit failure', async () => {
  const f = await fixture();
  await f.db.$executeRawUnsafe(
    `CREATE FUNCTION synthetic_upload_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='submission.uploaded' THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF; RETURN NEW; END $$`,
  );
  await f.db.$executeRawUnsafe(
    `CREATE TRIGGER synthetic_upload_audit_failure BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION synthetic_upload_audit_failure()`,
  );
  try {
    expect((await send(f)).status).toBe(503);
  } finally {
    await f.db.$executeRawUnsafe(
      'DROP TRIGGER synthetic_upload_audit_failure ON audit_events',
    );
    await f.db.$executeRawUnsafe(
      'DROP FUNCTION synthetic_upload_audit_failure()',
    );
  }
  expect(await f.db.submission.count()).toBe(0);
  expect(
    await f.db.requestItem.findUnique({ where: { id: f.target.itemId } }),
  ).toMatchObject({
    revision: 1,
    currentSubmissionId: null,
    status: 'MISSING',
  });
  expect(
    await f.db.request.findUnique({ where: { id: f.req.id } }),
  ).toMatchObject({ revision: 1 });
  expect(await f.db.auditEvent.count()).toBe(0);
  await cleanupUploads(f.db, f.storage);
  expect(f.objects.size).toBe(0);
});
it('atomically enforces shared user/tenant byte, concurrency and attempt budgets; releases cleaned reservations', async () => {
  const f = await fixture({
    ...defaultUploadConfig,
    UPLOAD_TENANT_BYTES_PER_HOUR: 256,
  });
  const store = createUploadStore(f.db, {
    ...defaultUploadConfig,
    UPLOAD_TENANT_BYTES_PER_HOUR: 256,
  });
  const results = await Promise.allSettled([
    store.reserve(f.contact.auth, f.target, 256),
    store.reserve(f.second.auth, f.target, 256),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  const reservation = results.find((r) => r.status === 'fulfilled');
  if (reservation?.status !== 'fulfilled')
    throw new Error('Missing reservation');
  await store.abandon(reservation.value);
  await expect(
    store.reserve(f.contact.auth, f.target, 256),
  ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  await cleanupUploads(f.db, f.storage);
  const retry = await store.reserve(f.contact.auth, f.target, 256);
  await store.abandon(retry);
  await cleanupUploads(f.db, f.storage);
  const attempts = createUploadStore(f.db, {
    ...defaultUploadConfig,
    UPLOAD_USER_ATTEMPTS_PER_HOUR: 1,
  });
  await expect(
    attempts.reserve(f.contact.auth, f.target, 256),
  ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
});
it('reconciles an expired crashed producer and prevents later publish', async () => {
  const f = await fixture();
  // Identity/expiry fields are immutable; create an already expired synthetic intent.
  const now = Date.now();
  const intent = await f.db.uploadIntent.create({
    data: {
      organizationId: f.org.id,
      clientId: f.client.id,
      requestId: f.req.id,
      itemId: f.target.itemId,
      uploaderId: f.contact.auth.userId,
      storageKey: `objects/${randomUUID()}`,
      claimToken: randomUUID(),
      createdAt: new Date(now - 1200000),
      expiresAt: new Date(now - 1000),
      leaseExpiresAt: new Date(now - 1000),
      reservedBytes: 256,
    },
  });
  f.objects.set(intent.storageKey, pdf);
  await cleanupUploads(f.db, f.storage);
  expect(f.objects.size).toBe(0);
  expect(
    await f.db.uploadIntent.findUnique({ where: { id: intent.id } }),
  ).toMatchObject({ state: 'DELETED' });
  const store = createUploadStore(f.db, defaultUploadConfig);
  await expect(
    store.publish(
      f.contact.auth,
      f.target,
      { intent, currentSubmissionId: null },
      { filename: 'DEMO.pdf', mediaType: 'application/pdf', size: pdf.length },
    ),
  ).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
});
it.each(['cancel', 'archive', 'revoke', 'session'] as const)(
  'rechecks %s after a verified publication lock wait',
  async (change) => {
    const f = await fixture();
    const store = createUploadStore(f.db, defaultUploadConfig);
    const reservation = await store.reserve(f.contact.auth, f.target, 256);
    const held = await pool.connect();
    let result: Promise<string> | undefined;
    try {
      await held.query('BEGIN');
      const pid = (
        await held.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      ).rows[0]!.pid;
      await held.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [
        f.contact.auth.userId,
      ]);
      result = store
        .publish(f.contact.auth, f.target, reservation, {
          filename: 'DEMO.pdf',
          mediaType: 'application/pdf',
          size: pdf.length,
        })
        .then(
          () => 'published',
          (error: unknown) => (error as { code: string }).code,
        );
      const deadline = Date.now() + 1800;
      let blocked = false;
      while (Date.now() < deadline) {
        const waiters = await pool.query<{ blocked: boolean }>(
          'SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked',
          [pid],
        );
        if (waiters.rows[0]!.blocked) {
          blocked = true;
          break;
        }
      }
      expect(blocked).toBe(true);
      if (change === 'cancel')
        await held.query(
          "UPDATE requests SET state='CANCELLED', cancelled_at=clock_timestamp(), cancellation_reason='Synthetic', revision=revision+1 WHERE id=$1",
          [f.req.id],
        );
      if (change === 'archive')
        await held.query(
          'UPDATE clients SET archived_at=clock_timestamp() WHERE id=$1',
          [f.client.id],
        );
      if (change === 'revoke')
        await held.query(
          "UPDATE memberships SET status='REVOKED' WHERE id=$1",
          [f.contact.member.id],
        );
      if (change === 'session')
        await held.query(
          'UPDATE sessions SET revoked_at=clock_timestamp() WHERE id=$1',
          [f.contact.auth.id],
        );
      await held.query('COMMIT');
      expect(await result).toBe(
        change === 'cancel'
          ? 'REQUEST_CONFLICT'
          : change === 'session'
            ? 'UNAUTHENTICATED'
            : 'NOT_FOUND',
      );
      expect(await f.db.submission.count()).toBe(0);
    } finally {
      await held.query('ROLLBACK');
      held.release();
      await result;
    }
  },
);
it('bounds process-wide uploads while storage is active and releases the slot', async () => {
  const f = await fixture({
    ...defaultUploadConfig,
    UPLOAD_PROCESS_CONCURRENCY: 1,
  });
  let enter: () => void = () => undefined;
  let release: () => void = () => undefined;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const original = f.storage.put;
  f.storage.put = async (...args) => {
    enter();
    await gate;
    await original(...args);
  };
  const post = await f.http();
  const first = post()
    .attach('file', pdf, 'DEMO.pdf')
    .then((r) => r);
  try {
    await entered;
    expect(
      (await (await f.http(f.second))().attach('file', pdf, 'DEMO.pdf')).status,
    ).toBe(429);
  } finally {
    release();
  }
  expect((await first).status).toBe(201);
  const otherPath = f.path.replace(f.target.itemId, f.req.items[1]!.id);
  expect(
    (await post(1, otherPath).attach('file', pdf, 'DEMO.pdf')).status,
  ).toBe(201);
});
it.each(['item', 'intent'] as const)(
  'denies a session that expires during a later %s lock wait',
  async (lock) => {
    const f = await fixture();
    const store = createUploadStore(f.db, defaultUploadConfig);
    const reservation = await store.reserve(f.contact.auth, f.target, 256);
    const held = await pool.connect();
    let result: Promise<string> | undefined;
    try {
      await held.query('BEGIN');
      const pid = (
        await held.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      ).rows[0]!.pid;
      await held.query(
        lock === 'item'
          ? 'SELECT id FROM request_items WHERE id=$1 FOR UPDATE'
          : 'SELECT id FROM upload_intents WHERE id=$1 FOR UPDATE',
        [lock === 'item' ? f.target.itemId : reservation.intent.id],
      );
      result = store
        .publish(f.contact.auth, f.target, reservation, {
          filename: 'DEMO.pdf',
          mediaType: 'application/pdf',
          size: pdf.length,
        })
        .then(
          () => 'published',
          (error: unknown) => (error as { code: string }).code,
        );
      let blocked = false;
      const deadline = Date.now() + 1800;
      while (Date.now() < deadline) {
        if (
          (
            await pool.query<{ blocked: boolean }>(
              'SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked',
              [pid],
            )
          ).rows[0]!.blocked
        ) {
          blocked = true;
          break;
        }
      }
      expect(blocked).toBe(true);
      // Synthetic clock-expiry update; no User lock, reproducing time passing while blocked.
      await held.query(
        "UPDATE sessions SET expires_at=clock_timestamp()-interval '1 millisecond' WHERE id=$1",
        [f.contact.auth.id],
      );
      await held.query('COMMIT');
      expect(await result).toBe('UNAUTHENTICATED');
      expect(await f.db.submission.count()).toBe(0);
    } finally {
      await held.query('ROLLBACK');
      held.release();
      await result;
    }
  },
);
it('stops cleanup admission and drains only the claimed retirement on shutdown', async () => {
  const f = await fixture();
  const store = createUploadStore(f.db, defaultUploadConfig);
  for (const who of [f.contact, f.second])
    await store.abandon(await store.reserve(who.auth, f.target, 256));
  let enter: () => void = () => undefined;
  let release: () => void = () => undefined;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const retire = f.storage.retire;
  f.storage.retire = vi.fn(async (key: string) => {
    enter();
    await gate;
    await retire(key);
  });
  const runner = createUploadCleanup(f.db, f.storage, () => {});
  runner.start();
  let stopped: Promise<void> | undefined;
  try {
    await entered;
    stopped = runner.stop();
  } finally {
    release();
    await stopped;
  }
  expect(f.storage.retire).toHaveBeenCalledTimes(1);
  expect(await f.db.uploadIntent.count({ where: { state: 'DELETED' } })).toBe(
    1,
  );
  expect(
    await f.db.uploadIntent.count({ where: { state: 'CLEANUP_PENDING' } }),
  ).toBe(1);
});
it('logs a safe retirement retry event without exposing object references', async () => {
  const f = await fixture();
  const store = createUploadStore(f.db, defaultUploadConfig);
  await store.abandon(await store.reserve(f.contact.auth, f.target, 256));
  f.storage.retire = () =>
    Promise.reject(new Error('PRIVATE_STORAGE_REFERENCE'));
  const logger = vi.fn();
  await cleanupUploads(f.db, f.storage, 1, () => false, logger);
  expect(logger.mock.calls).toEqual([['error', 'upload.cleanup_failed']]);
  expect(await f.db.uploadIntent.findFirst()).toMatchObject({
    state: 'CLEANUP_PENDING',
  });
});
it.each([
  ['UPLOAD_USER_CONCURRENCY', 'same'],
  ['UPLOAD_TENANT_CONCURRENCY', 'other'],
  ['UPLOAD_TENANT_ATTEMPTS_PER_HOUR', 'other'],
] as const)(
  'atomically enforces %s across independent service instances',
  async (setting, actor) => {
    const f = await fixture();
    const config = { ...defaultUploadConfig, [setting]: 1 };
    const one = createUploadStore(f.db, config);
    const two = createUploadStore(f.db, config);
    const attempts = await Promise.allSettled([
      one.reserve(f.contact.auth, f.target, 256),
      two.reserve(
        actor === 'same' ? f.contact.auth : f.second.auth,
        f.target,
        256,
      ),
    ]);
    expect(attempts.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((r) => r.status === 'rejected')).toHaveLength(1);
  },
);
it.each([
  'UPLOAD_USER_BYTES_PER_HOUR',
  'UPLOAD_USER_CONCURRENCY',
  'UPLOAD_USER_ATTEMPTS_PER_HOUR',
] as const)(
  'enforces account-wide %s across organizations',
  async (setting) => {
    const a = await fixture();
    const b = await fixture();
    await a.db.membership.create({
      data: {
        userId: a.contact.auth.userId,
        organizationId: b.org.id,
        role: 'CLIENT',
        clientId: b.client.id,
      },
    });
    const config = {
      ...defaultUploadConfig,
      [setting]: setting === 'UPLOAD_USER_BYTES_PER_HOUR' ? 256 : 1,
    };
    const attempts = await Promise.allSettled([
      createUploadStore(a.db, config).reserve(a.contact.auth, a.target, 256),
      createUploadStore(a.db, config).reserve(a.contact.auth, b.target, 256),
    ]);
    expect(attempts.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((r) => r.status === 'rejected')).toHaveLength(1);
  },
);
it('expires rolling-hour attempts and committed bytes but retains older unresolved bytes', async () => {
  const f = await fixture();
  const now = Date.now();
  const base = {
    organizationId: f.org.id,
    clientId: f.client.id,
    requestId: f.req.id,
    itemId: f.target.itemId,
    uploaderId: f.contact.auth.userId,
    createdAt: new Date(now - 7200000),
    expiresAt: new Date(now - 3600000),
    reservedBytes: 256,
  };
  const old = await f.db.uploadIntent.create({
    data: {
      ...base,
      storageKey: `objects/${randomUUID()}`,
      claimToken: randomUUID(),
      leaseExpiresAt: new Date(now + 60000),
    },
  });
  await f.db.submission.create({
    data: {
      organizationId: f.org.id,
      requestId: f.req.id,
      itemId: f.target.itemId,
      uploaderId: f.contact.auth.userId,
      uploadIntentId: old.id,
      originalFilename: 'DEMO.pdf',
      mediaType: 'application/pdf',
      sizeBytes: 256,
      version: 1,
    },
  });
  await f.db.uploadIntent.update({
    where: { id: old.id },
    data: { state: 'COMMITTED', claimToken: null, leaseExpiresAt: null },
  });
  const unresolved = await f.db.uploadIntent.create({
    data: {
      ...base,
      storageKey: `objects/${randomUUID()}`,
      state: 'CLEANUP_PENDING',
    },
  });
  const limited = createUploadStore(f.db, {
    ...defaultUploadConfig,
    UPLOAD_USER_BYTES_PER_HOUR: 256,
    UPLOAD_TENANT_BYTES_PER_HOUR: 256,
    UPLOAD_USER_ATTEMPTS_PER_HOUR: 1,
    UPLOAD_TENANT_ATTEMPTS_PER_HOUR: 1,
  });
  await expect(
    limited.reserve(f.contact.auth, f.target, 256),
  ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  await cleanupUploads(f.db, f.storage);
  expect(
    await f.db.uploadIntent.findUnique({ where: { id: unresolved.id } }),
  ).toMatchObject({ state: 'DELETED' });
  expect(
    (await limited.reserve(f.contact.auth, f.target, 256)).intent.reservedBytes,
  ).toBe(256);
});
it('abandons promptly when the request aborts while admission waits on a lock', async () => {
  const { PassThrough } = await import('node:stream');
  const f = await fixture({
    ...defaultUploadConfig,
    UPLOAD_PROCESS_CONCURRENCY: 1,
  });
  const req = new PassThrough();
  Object.assign(req, {
    headers: { 'content-type': 'multipart/form-data; boundary=x' },
    aborted: false,
  });
  const held = await pool.connect();
  let result: Promise<string> | undefined;
  try {
    await held.query('BEGIN');
    const pid = (
      await held.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
    ).rows[0]!.pid;
    await held.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [
      f.contact.auth.userId,
    ]);
    result = f.uploads
      .upload(
        f.contact.auth,
        f.target,
        req as unknown as import('express').Request,
      )
      .then(
        () => 'uploaded',
        (error: unknown) => (error as { code: string }).code,
      );
    let blocked = false;
    const deadline = Date.now() + 1800;
    while (Date.now() < deadline) {
      if (
        (
          await pool.query<{ blocked: boolean }>(
            'SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked',
            [pid],
          )
        ).rows[0]!.blocked
      ) {
        blocked = true;
        break;
      }
    }
    expect(blocked).toBe(true);
    Object.assign(req, { aborted: true });
    req.emit('aborted');
    await held.query('COMMIT');
    expect(await result).toBe('UPLOAD_INVALID');
    expect(await f.db.uploadIntent.findFirst()).toMatchObject({
      state: 'CLEANUP_PENDING',
    });
    expect(f.storage.put).not.toHaveBeenCalled();
    expect((await send(f)).status).toBe(201);
  } finally {
    await held.query('ROLLBACK');
    held.release();
    req.destroy();
    await result;
  }
});

it('bounds competing cleanup workers and preserves committed files', async () => {
  const f = await fixture();
  expect((await send(f)).status).toBe(201);
  const store = createUploadStore(f.db, defaultUploadConfig);
  const target = { ...f.target, itemId: f.req.items[1]!.id };
  for (const who of [f.contact, f.second]) {
    const reservation = await store.reserve(who.auth, target, 256);
    f.objects.set(reservation.intent.storageKey, pdf);
    await store.abandon(reservation);
  }
  expect(
    await Promise.all([
      cleanupUploads(f.db, f.storage, 1),
      cleanupUploads(f.db, f.storage, 1),
    ]),
  ).toEqual([1, 1]);
  expect(f.storage.retire).toHaveBeenCalledTimes(2);
  expect(
    new Set(vi.mocked(f.storage.retire).mock.calls.map(([key]) => key)).size,
  ).toBe(2);
  expect(f.objects.size).toBe(1);
  expect(await f.db.uploadIntent.count({ where: { state: 'COMMITTED' } })).toBe(
    1,
  );
  expect(await cleanupUploads(f.db, f.storage)).toBe(0);
});

it('reclaims an expired cleanup lease while ignoring the stale worker acknowledgement', async () => {
  const f = await fixture();
  const store = createUploadStore(f.db, defaultUploadConfig);
  const reservation = await store.reserve(f.contact.auth, f.target, 256);
  await store.abandon(reservation);
  let enter: () => void = () => undefined;
  let release: () => void = () => undefined;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const retire = f.storage.retire;
  const stale = cleanupUploads(
    f.db,
    {
      retire: async (key) => {
        enter();
        await gate;
        await retire(key);
      },
    },
    1,
  );
  try {
    await entered;
    const first = await f.db.uploadIntent.findUniqueOrThrow({
      where: { id: reservation.intent.id },
    });
    await f.db
      .$executeRaw`UPDATE upload_intents SET lease_expires_at=clock_timestamp()-interval '1 millisecond' WHERE id=${first.id}::uuid`;
    expect(await cleanupUploads(f.db, f.storage, 1)).toBe(1);
    const recovered = await f.db.uploadIntent.findUniqueOrThrow({
      where: { id: first.id },
    });
    expect(recovered).toMatchObject({
      state: 'DELETED',
      attempts: 2,
      claimToken: null,
    });
    release();
    await stale;
    expect(
      await f.db.uploadIntent.findUnique({ where: { id: first.id } }),
    ).toEqual(recovered);
  } finally {
    release();
    await stale;
  }
});

it('recovers retirement after database acknowledgement outage without releasing reserved bytes early', async () => {
  const f = await fixture();
  const store = createUploadStore(f.db, defaultUploadConfig);
  const reservation = await store.reserve(f.contact.auth, f.target, 256);
  f.objects.set(reservation.intent.storageKey, pdf);
  await store.abandon(reservation);
  const retire = f.storage.retire;
  let outage: { mockRestore(): void } | undefined;
  try {
    await expect(
      cleanupUploads(
        f.db,
        {
          retire: async (key) => {
            await retire(key);
            outage = vi
              .spyOn(f.db, '$transaction')
              .mockRejectedValueOnce(new Error('Synthetic database outage'));
          },
        },
        1,
      ),
    ).rejects.toThrow('Synthetic database outage');
  } finally {
    outage?.mockRestore();
  }
  expect(f.objects.size).toBe(0);
  expect(
    await f.db.uploadIntent.findUnique({
      where: { id: reservation.intent.id },
    }),
  ).toMatchObject({ state: 'CLEANING', reservedBytes: 256, attempts: 1 });
  await f.db
    .$executeRaw`UPDATE upload_intents SET lease_expires_at=clock_timestamp()-interval '1 millisecond' WHERE id=${reservation.intent.id}::uuid`;
  expect(await cleanupUploads(f.db, f.storage, 1)).toBe(1);
  expect(
    await f.db.uploadIntent.findUnique({
      where: { id: reservation.intent.id },
    }),
  ).toMatchObject({ state: 'DELETED', attempts: 2 });
});

it('backs off repeated retirement failures and reports only safe operational counts', async () => {
  const f = await fixture();
  const store = createUploadStore(f.db, defaultUploadConfig);
  await store.abandon(await store.reserve(f.contact.auth, f.target, 256));
  const unavailable = {
    retire: () => Promise.reject(new Error('Synthetic storage outage')),
  };
  for (const attempt of [1, 2, 3]) {
    const before = Date.now();
    await cleanupUploads(f.db, unavailable, 1);
    const intent = await f.db.uploadIntent.findFirstOrThrow();
    expect(intent.attempts).toBe(attempt);
    expect(intent.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(
      before + 60000 * 2 ** (attempt - 1),
    );
    expect(await cleanupUploads(f.db, unavailable, 1)).toBe(0);
    expect(await uploadCleanupSummary(f.db)).toEqual([
      {
        state: 'CLEANUP_PENDING',
        count: '1',
        reservedBytes: '256',
        due: '0',
        retried: '1',
      },
    ]);
    await f.db.uploadIntent.updateMany({
      data: { nextAttemptAt: new Date(0) },
    });
  }
  await cleanupUploads(f.db, f.storage);
  expect(await uploadCleanupSummary(f.db)).toEqual([]);
});

it('refuses retirement outside the application key namespace', async () => {
  const f = await fixture();
  const intent = await f.db.uploadIntent.create({
    data: {
      organizationId: f.org.id,
      clientId: f.client.id,
      requestId: f.req.id,
      itemId: f.target.itemId,
      uploaderId: f.contact.auth.userId,
      storageKey: 'foreign/owned-elsewhere',
      state: 'CLEANUP_PENDING',
      expiresAt: new Date(Date.now() + 600000),
      reservedBytes: 256,
    },
  });
  await cleanupUploads(f.db, f.storage, 1);
  expect(f.storage.retire).not.toHaveBeenCalled();
  expect(
    await f.db.uploadIntent.findUnique({ where: { id: intent.id } }),
  ).toMatchObject({
    state: 'CLEANUP_PENDING',
    attempts: 1,
    reservedBytes: 256,
  });
});

it.each([false, true])(
  'recovers a crashed upload in the real worker with SMTP disabled (compiled=%s)',
  async (compiled) => {
    const f = await fixture();
    const intent = await f.db.uploadIntent.create({
      data: {
        organizationId: f.org.id,
        clientId: f.client.id,
        requestId: f.req.id,
        itemId: f.target.itemId,
        uploaderId: f.contact.auth.userId,
        storageKey: `objects/${randomUUID()}`,
        claimToken: randomUUID(),
        createdAt: new Date(Date.now() - 1200000),
        expiresAt: new Date(Date.now() - 1000),
        leaseExpiresAt: new Date(Date.now() - 1000),
        reservedBytes: 256,
      },
    });
    const writes: { path: string; bytes: number }[] = [];
    const server = createServer((req, res) => {
      void (async () => {
        let bytes = 0;
        for await (const chunk of req) bytes += (chunk as Buffer).length;
        writes.push({ path: req.url!, bytes });
        res.end();
      })().catch(() => res.destroy());
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Missing synthetic listener');
    try {
      const output = await workerProcess(
        compiled,
        {
          NODE_ENV: 'test',
          DATABASE_URL: opened.config.databaseUrl,
          CSRF_SECRET: 'a'.repeat(64),
          EMAIL_ENABLED: 'false',
          STORAGE_ENABLED: 'true',
          STORAGE_ENDPOINT: `http://127.0.0.1:${address.port}`,
          STORAGE_BUCKET: storageConfig.bucket,
          STORAGE_REGION: storageConfig.region,
          STORAGE_ACCESS_KEY: storageConfig.accessKey,
          STORAGE_SECRET_KEY: storageConfig.secretKey,
          STORAGE_TIMEOUT_MS: '1000',
          STORAGE_MAX_FILE_BYTES: '256',
        },
        async () =>
          (
            await f.db.uploadIntent.findUniqueOrThrow({
              where: { id: intent.id },
            })
          ).state === 'DELETED',
        'delivery.disabled',
      );
      expect(writes).toEqual([
        {
          path: `/${storageConfig.bucket}/${intent.storageKey}?x-id=PutObject`,
          bytes: 0,
        },
      ]);
      expect(output).not.toContain(intent.storageKey);
      expect(output).toContain('shutdown.completed');
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  },
);

it('performs no storage effect when durable reservation fails', async () => {
  const f = await fixture();
  const post = await f.http();
  const outage = vi
    .spyOn(f.db, '$transaction')
    .mockRejectedValueOnce(new Error('Synthetic database outage'));
  try {
    expect(
      (
        await post().attach('file', pdf, {
          filename: 'DEMO.pdf',
          contentType: 'application/pdf',
        })
      ).status,
    ).toBe(503);
  } finally {
    outage.mockRestore();
  }
  expect(f.storage.put).not.toHaveBeenCalled();
  expect(f.storage.retire).not.toHaveBeenCalled();
  expect(await f.db.uploadIntent.count()).toBe(0);
});
