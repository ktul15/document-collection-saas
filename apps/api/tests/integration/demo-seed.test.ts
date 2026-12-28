import argon2 from 'argon2';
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
  };
}

it('persists stable synthetic data and a second run preserves all rows including edits', async () => {
  expect(await seedDemoData(db(), passwordHash)).toBe(true);
  const first = await snapshot();
  expect(first.users).toHaveLength(10);
  expect(first.organizations).toHaveLength(2);
  expect(first.clients).toHaveLength(4);
  expect(first.memberships).toHaveLength(11);
  expect(first.audits).toHaveLength(9);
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
