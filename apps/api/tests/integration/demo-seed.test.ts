import argon2 from 'argon2';
import { readDashboard } from '../../src/modules/requests/dashboard-query.js';
import {
  requestSummaries,
  requestsQuerySchema,
} from '../../src/modules/requests/request-query.js';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import {
  demoAccounts,
  demoId,
  seedDemoData,
  resetDemoData,
  lockDemoData,
} from '../../prisma/demo-fixture.js';
import { clearTestData, openTestPersistence } from '../support/postgres.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import { createSessionService } from '../../src/modules/auth/session-service.js';
import { resolveWorkspace } from '../../src/middleware/workspace-authorization.js';
import { createRequestService } from '../../src/modules/requests/request-service.js';
import { createClientService } from '../../src/modules/clients/client-service.js';

let opened: Awaited<ReturnType<typeof openTestPersistence>>;
let passwordHash: string;
const password = 'Synthetic test-only demo password!';
beforeAll(async () => {
  opened = await openTestPersistence();
  passwordHash = await hashPassword(password);
});
afterEach(async () => {
  await clearTestData(opened.persistence);
});
afterAll(async () => {
  await opened?.persistence.close();
});
const db = () => opened.persistence.client;
async function snapshot() {
  return {
    users: await db().user.findMany({ orderBy: { id: 'asc' } }),
    organizations: await db().organization.findMany({ orderBy: { id: 'asc' } }),
    clients: await db().client.findMany({ orderBy: { id: 'asc' } }),
    memberships: await db().membership.findMany({ orderBy: { id: 'asc' } }),
    audits: await db().auditEvent.findMany({ orderBy: { id: 'asc' } }),
    templates: await db().template.findMany({ orderBy: { id: 'asc' } }),
    templateItems: await db().templateItem.findMany({ orderBy: { id: 'asc' } }),
    requests: await db().request.findMany({ orderBy: { id: 'asc' } }),
    requestItems: await db().requestItem.findMany({ orderBy: { id: 'asc' } }),
  };
}

it('persists stable synthetic data and a second run preserves all rows including edits', async () => {
  expect(await seedDemoData(db(), passwordHash)).toBe(true);
  const first = await snapshot();
  expect(first.users).toHaveLength(10);
  expect(first.organizations).toHaveLength(2);
  expect(first.clients).toHaveLength(4);
  expect(first.memberships).toHaveLength(11);
  expect(first.audits).toHaveLength(25);
  expect(first.templates).toHaveLength(4);
  expect(first.templateItems).toHaveLength(6);
  expect(first.requests).toHaveLength(6);
  expect(first.requestItems).toHaveLength(12);
  expect(first.users.every((u) => u.email.endsWith('@example.test'))).toBe(
    true,
  );
  expect(await argon2.verify(first.users[0]!.passwordHash, password)).toBe(
    true,
  );
  expect(await seedDemoData(db(), 'unused')).toBe(false);
  expect(await snapshot()).toEqual(first);
  await db().client.update({
    where: { id: demoId(201) },
    data: { businessName: 'DEMO edited business' },
  });
  await db().template.update({
    where: { id: demoId(510) },
    data: { name: 'DEMO edited template' },
  });
  await db().request.update({
    where: { id: demoId(710) },
    data: { instructions: 'DEMO edited request', revision: { increment: 1 } },
  });
  await db().user.update({
    where: { id: demoId(100) },
    data: { passwordHash: await hashPassword('DEMO changed password!') },
  });
  const edited = await snapshot();
  expect(await seedDemoData(db(), 'unused')).toBe(false);
  expect(await snapshot()).toEqual(edited);
  expect(await db().session.count()).toBe(0);
  expect(await db().invitation.count()).toBe(0);
  expect(await db().passwordResetToken.count()).toBe(0);
  expect(await db().notificationJob.count()).toBe(0);
  expect(await db().accountNotificationJob.count()).toBe(0);
  expect(JSON.stringify(first.audits)).not.toContain(password);
  expect(
    first.audits.every((a) =>
      Object.keys(a.metadata as object).every((k) => k === 'role'),
    ),
  ).toBe(true);
});

it('reset/reseed restores the same fixture and retains migration history', async () => {
  const migrations = await db()
    .$queryRaw`SELECT migration_name,checksum FROM _prisma_migrations ORDER BY migration_name`;
  await seedDemoData(db(), passwordHash);
  const first = await snapshot();
  await resetDemoData(db());
  expect(await db().user.count()).toBe(0);
  expect(await db().organization.count()).toBe(0);
  expect(await db().request.count()).toBe(0);
  expect(await db().template.count()).toBe(0);
  await seedDemoData(db(), passwordHash);
  expect(await snapshot()).toEqual(first);
  expect(
    await db()
      .$queryRaw`SELECT migration_name,checksum FROM _prisma_migrations ORDER BY migration_name`,
  ).toEqual(migrations);
});

it('rejects unknown data, rolls back failed seeds and refuses overlapping seed/reset', async () => {
  await db().organization.create({
    data: { name: 'Synthetic pre-existing record' },
  });
  await expect(seedDemoData(db(), passwordHash)).rejects.toThrow('not empty');
  expect(await db().user.count()).toBe(0);
  await resetDemoData(db());
  // A constraint failure after org creation must roll the entire seed back.
  await expect(seedDemoData(db(), '')).rejects.toThrow();
  expect(await db().organization.count()).toBe(0);
  await db().$transaction(async (tx) => {
    await lockDemoData(tx);
    await expect(seedDemoData(db(), passwordHash)).rejects.toThrow(
      'Another demo operation',
    );
    await expect(resetDemoData(db())).rejects.toThrow('Another demo operation');
  });
  expect(await db().user.count()).toBe(0);
});

it('demo accounts use real login and enforce multi-workspace, revoked and archived access', async () => {
  await seedDemoData(db(), passwordHash);
  const sessions = createSessionService(db());
  for (const account of demoAccounts) {
    const login = await sessions.login({
      email: `${account}@example.test`,
      password,
    });
    const session = await sessions.findSession(login.token);
    expect(session).not.toBeNull();
    const workspaces = session!.identity.workspaces;
    expect(workspaces).toHaveLength(
      account === 'contact.shared'
        ? 2
        : /revoked|archived/.test(account)
          ? 0
          : 1,
    );
    if (account === 'staff.north' || account === 'contact.second') {
      const auth = { id: session!.id, userId: session!.userId };
      await resolveWorkspace(db(), auth.userId, demoId(1));
      await expect(
        resolveWorkspace(db(), auth.userId, demoId(2)),
      ).rejects.toThrow();
      const requests = createRequestService(db());
      await expect(
        requests.details(auth, demoId(1), demoId(720)),
      ).rejects.toThrow();
      if (account === 'staff.north') {
        const detail = await requests.details(auth, demoId(1), demoId(710));
        expect(detail.request.progress).toEqual({ approved: 0, total: 2 });
      } else {
        await expect(
          requests.details(auth, demoId(1), demoId(710)),
        ).rejects.toThrow();
      }
      const clients = createClientService(db());
      await expect(
        clients.details(auth, demoId(1), demoId(204)),
      ).rejects.toThrow();
      if (account === 'contact.second')
        await expect(
          clients.details(auth, demoId(1), demoId(202)),
        ).rejects.toThrow();
    }
  }
});

it('keeps tenant-scoped snapshots after template edits/archive and reports stored progress', async () => {
  await seedDemoData(db(), passwordHash);
  const now = new Date('2026-12-31T12:00:00Z');
  for (const tenant of [1, 2]) {
    const organizationId = demoId(tenant);
    const requests = await db().request.findMany({
      where: { organizationId },
      include: {
        client: true,
        template: true,
        items: { orderBy: { order: 'asc' } },
      },
    });
    expect(requests).toHaveLength(3);
    for (const request of requests) {
      expect(request.client.organizationId).toBe(organizationId);
      expect(request.template!.organizationId).toBe(organizationId);
      expect(request.completedAt).toBeNull();
      expect(
        request.items.map((i) => [
          i.organizationId,
          i.order,
          i.status,
          i.label,
          i.instructions,
        ]),
      ).toEqual([
        [
          organizationId,
          0,
          'MISSING',
          'DEMO — Bank statement',
          'SYNTHETIC DEMO — January statement only.',
        ],
        [
          organizationId,
          1,
          'MISSING',
          'DEMO — Expense receipts',
          'SYNTHETIC DEMO — January receipts only.',
        ],
      ]);
      expect(request.template!.revision).toBe(2);
    }
    expect(requests.filter((r) => r.template!.archivedAt)).toHaveLength(1);
    const dashboard = await db().$transaction((tx) =>
      readDashboard(tx, organizationId, { limit: 20, offset: 0 }, now),
    );
    expect(dashboard.counts).toEqual({
      open: 2,
      overdue: 1,
      completed: 0,
      pendingReview: 0,
    });
    expect(dashboard.upcoming).toHaveLength(1);
    expect(
      dashboard.clients.items.reduce((n, c) => n + c.progress.total, 0),
    ).toBe(4);
    expect(
      dashboard.clients.items.every((c) => c.progress.approved === 0),
    ).toBe(true);
    const list = await db().$transaction((tx) =>
      requestSummaries(tx, organizationId, requestsQuerySchema.parse({}), now),
    );
    expect(list.total).toBe(3);
    expect(
      list.items.every(
        (r) => r.progress.total === 2 && r.progress.approved === 0,
      ),
    ).toBe(true);
  }
  const snapshots = await db().requestItem.findMany({ orderBy: { id: 'asc' } });
  await db().templateItem.update({
    where: { id: demoId(651) },
    data: { label: 'DEMO another edit' },
  });
  expect(await db().requestItem.findMany({ orderBy: { id: 'asc' } })).toEqual(
    snapshots,
  );
  expect(await db().notificationJob.count()).toBe(0);
  expect(await db().accountNotificationJob.count()).toBe(0);
  expect(await db().idempotencyRecord.count()).toBe(0);
});

it('preserves an existing M2 demo until an explicitly confirmed reset', async () => {
  await seedDemoData(db(), passwordHash);
  await db().requestItem.deleteMany();
  await db().request.deleteMany();
  await db().templateItem.deleteMany();
  await db().template.deleteMany();
  await db().auditEvent.deleteMany({
    where: { entityType: { in: ['REQUEST', 'TEMPLATE'] } },
  });
  const m2 = await snapshot();
  expect(await seedDemoData(db(), 'unused')).toBe(false);
  expect(await snapshot()).toEqual(m2);
  await resetDemoData(db());
  await seedDemoData(db(), passwordHash);
  expect(await db().request.count()).toBe(6);
});

it('rolls back identity and M3 rows when a request audit write fails late in the seed', async () => {
  await db().$executeRawUnsafe(
    `CREATE FUNCTION reject_demo_request_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action = 'request.created' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$`,
  );
  try {
    await db().$executeRawUnsafe(
      `CREATE TRIGGER reject_demo_request_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION reject_demo_request_audit()`,
    );
    await expect(seedDemoData(db(), passwordHash)).rejects.toThrow(
      'synthetic audit failure',
    );
    const rows = await snapshot();
    expect(Object.values(rows).every((values) => values.length === 0)).toBe(
      true,
    );
  } finally {
    await db().$executeRawUnsafe(
      'DROP TRIGGER IF EXISTS reject_demo_request_audit ON audit_events',
    );
    await db().$executeRawUnsafe('DROP FUNCTION reject_demo_request_audit()');
  }
});
