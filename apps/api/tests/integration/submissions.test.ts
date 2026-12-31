import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { createDatabase } from '../../src/infrastructure/database/connection.js';
import { clearTestData, openTestPersistence } from '../support/postgres.js';
import {
  cleanupCandidates,
  currentItemPredicate,
} from '../../src/modules/submissions/submission-contract.js';

import { finishCleanup } from '../../src/modules/submissions/submission-store.js';

let db: ReturnType<typeof createDatabase>;
beforeAll(async () => {
  db = (await openTestPersistence()).persistence;
});
afterEach(async () => clearTestData(db));
afterAll(async () => db?.close());

async function fixture(organizationId?: string) {
  const user = await db.client.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      displayName: 'Synthetic',
      passwordHash: 'SYNTHETIC',
    },
  });
  const org = organizationId
    ? { id: organizationId }
    : await db.client.organization.create({ data: { name: 'Synthetic Firm' } });
  const client = await db.client.client.create({
    data: { organizationId: org.id, businessName: 'Synthetic Client' },
  });
  const request = await db.client.request.create({
    data: {
      organizationId: org.id,
      clientId: client.id,
      title: 'Synthetic',
      periodLabel: '2026-12',
      dueAt: new Date(),
      dueDateTimezone: 'UTC',
      items: {
        create: [
          { label: 'Synthetic', order: 0 },
          { label: 'Synthetic second', order: 1 },
        ],
      },
    },
    include: { items: true },
  });
  const scope = {
    organizationId: org.id,
    clientId: client.id,
    requestId: request.id,
    itemId: request.items[0]!.id,
    uploaderId: user.id,
  };
  const intent = await db.client.uploadIntent.create({
    data: {
      ...scope,
      createdAt: new Date(Date.now() - 60000),
      storageKey: `synthetic/${randomUUID()}`,
      claimToken: randomUUID(),
      leaseExpiresAt: new Date(Date.now() + 60000),
      expiresAt: new Date(Date.now() + 120000),
    },
  });
  const data = {
    organizationId: org.id,
    requestId: request.id,
    itemId: scope.itemId,
    uploaderId: user.id,
    uploadIntentId: intent.id,
    originalFilename: 'DEMO.pdf',
    mediaType: 'application/pdf',
    sizeBytes: 25n,
    version: 1,
  };
  return { user, org, client, request, scope, intent, data };
}

it('enforces tenant/client/request/item references and unique private keys', async () => {
  const a = await fixture();
  const b = await fixture();
  const base = {
    ...a.intent,
    id: randomUUID(),
    storageKey: `synthetic/${randomUUID()}`,
  };
  for (const override of [
    { organizationId: b.org.id },
    { clientId: b.client.id },
    { requestId: b.request.id },
    { itemId: b.scope.itemId },
    { itemId: a.request.items[1]!.id, requestId: b.request.id },
  ]) {
    await expect(
      db.client.uploadIntent.create({ data: { ...base, ...override } }),
    ).rejects.toMatchObject({ code: 'P2003' });
  }
  await expect(
    db.client.uploadIntent.create({
      data: { ...base, storageKey: a.intent.storageKey },
    }),
  ).rejects.toMatchObject({ code: 'P2002' });
  await expect(
    db.client.submission.create({
      data: { ...a.data, itemId: b.scope.itemId },
    }),
  ).rejects.toMatchObject({ code: 'P2003' });
  const submission = await db.client.submission.create({ data: a.data });
  await expect(
    db.client.requestItem.update({
      where: { id: a.request.items[1]!.id },
      data: { currentSubmissionId: submission.id },
    }),
  ).rejects.toMatchObject({ code: 'P2003' });
  await expect(
    db.client.submission.create({ data: a.data }),
  ).rejects.toMatchObject({ code: 'P2002' });
});

it('rejects same-organization cross-client request, item, intent and current identities', async () => {
  const a = await fixture();
  const b = await fixture(a.org.id);
  const base = {
    ...a.intent,
    id: randomUUID(),
    storageKey: `synthetic/${randomUUID()}`,
  };
  for (const override of [
    { clientId: b.client.id },
    { requestId: b.request.id },
    { itemId: b.scope.itemId },
    { clientId: b.client.id, requestId: b.request.id },
  ]) {
    await expect(
      db.client.uploadIntent.create({ data: { ...base, ...override } }),
    ).rejects.toMatchObject({ code: 'P2003' });
  }
  for (const override of [
    { requestId: b.request.id },
    { itemId: b.scope.itemId },
    { uploadIntentId: b.intent.id, uploaderId: b.user.id },
    { requestId: b.request.id, itemId: b.scope.itemId },
  ]) {
    await expect(
      db.client.submission.create({ data: { ...a.data, ...override } }),
    ).rejects.toMatchObject({ code: 'P2003' });
  }
  const submission = await db.client.submission.create({ data: b.data });
  await expect(
    db.client.requestItem.update({
      where: { id: a.scope.itemId },
      data: { currentSubmissionId: submission.id },
    }),
  ).rejects.toMatchObject({ code: 'P2003' });
});

it('retains immutable versions and permits one final review outcome', async () => {
  const f = await fixture();
  const first = await db.client.submission.create({ data: f.data });
  await db.client.requestItem.update({
    where: { id: f.scope.itemId },
    data: {
      currentSubmissionId: first.id,
      status: 'PENDING_REVIEW',
      revision: { increment: 1 },
    },
  });
  await db.client.uploadIntent.update({
    where: { id: f.intent.id },
    data: { state: 'COMMITTED', claimToken: null, leaseExpiresAt: null },
  });
  for (const data of [
    { originalFilename: 'changed.pdf' },
    { sizeBytes: 30n },
    { version: 2 },
    { uploaderId: randomUUID() },
    { submittedAt: new Date(0) },
  ]) {
    await expect(
      db.client.submission.update({ where: { id: first.id }, data }),
    ).rejects.toThrow();
  }
  await expect(
    db.client.submission.update({
      where: { id: first.id },
      data: {
        status: 'REJECTED',
        reviewerId: f.user.id,
        reviewedAt: new Date(),
        rejectionReason: ' ',
      },
    }),
  ).rejects.toThrow();
  const results = await Promise.allSettled(
    ['APPROVED', 'REJECTED'].map((status) =>
      db.client.submission.updateMany({
        where: { id: first.id, status: 'PENDING_REVIEW' },
        data: {
          status: status as 'APPROVED' | 'REJECTED',
          reviewerId: f.user.id,
          reviewedAt: new Date(),
          rejectionReason:
            status === 'REJECTED' ? 'Synthetic correction' : null,
        },
      }),
    ),
  );
  expect(
    results.filter((r) => r.status === 'fulfilled' && r.value.count === 1),
  ).toHaveLength(1);
  await expect(
    db.client.submission.update({
      where: { id: first.id },
      data: { rejectionReason: 'Overwrite' },
    }),
  ).rejects.toThrow();
  const nextIntent = await db.client.uploadIntent.create({
    data: {
      ...f.scope,
      storageKey: `synthetic/${randomUUID()}`,
      claimToken: randomUUID(),
      leaseExpiresAt: new Date(Date.now() + 60000),
      expiresAt: new Date(Date.now() + 120000),
    },
  });
  await expect(
    db.client.submission.create({
      data: { ...f.data, uploadIntentId: nextIntent.id },
    }),
  ).rejects.toMatchObject({ code: 'P2002' });
  const next = await db.client.submission.create({
    data: { ...f.data, uploadIntentId: nextIntent.id, version: 2 },
  });
  const cas = {
    ...f.scope,
    expectedRequestRevision: 1,
    expectedItemRevision: 2,
    expectedCurrentSubmissionId: first.id,
  };
  expect(
    (
      await db.client.requestItem.updateMany({
        where: currentItemPredicate(cas),
        data: { currentSubmissionId: next.id, revision: { increment: 1 } },
      })
    ).count,
  ).toBe(1);
  expect(
    (
      await db.client.requestItem.updateMany({
        where: currentItemPredicate(cas),
        data: { currentSubmissionId: first.id },
      })
    ).count,
  ).toBe(0);
  expect(
    await db.client.submission.count({ where: { itemId: f.scope.itemId } }),
  ).toBe(2);
});

it('fences cleanup, excludes referenced objects and blocks publication after cleanup claim', async () => {
  const f = await fixture();
  await db.client.uploadIntent.update({
    where: { id: f.intent.id },
    data: { state: 'CLEANUP_PENDING', claimToken: null, leaseExpiresAt: null },
  });
  expect(
    await db.client.uploadIntent.findMany(cleanupCandidates(new Date(), 1)),
  ).toHaveLength(1);
  const token = randomUUID();
  await db.client.uploadIntent.update({
    where: { id: f.intent.id },
    data: {
      state: 'CLEANING',
      claimToken: token,
      leaseExpiresAt: new Date(Date.now() + 60000),
      attempts: { increment: 1 },
    },
  });
  await expect(db.client.submission.create({ data: f.data })).rejects.toThrow();
  const fence = {
    id: f.intent.id,
    organizationId: f.org.id,
    claimToken: token,
  };
  const finish = (claimToken: string) =>
    db.client.$transaction((tx) =>
      finishCleanup(tx, { ...fence, claimToken }, { state: 'DELETED' }),
    );
  expect(await finish(randomUUID())).toBe(0);
  // Expire in PostgreSQL, not through a caller's pretend clock.
  await db.client
    .$executeRaw`UPDATE upload_intents SET lease_expires_at=clock_timestamp()-interval '1 millisecond' WHERE id=${f.intent.id}::uuid`;
  expect(await finish(token)).toBe(0);
  const newToken = randomUUID();
  // The future claim executor must rotate tokens with an expired-lease CAS.
  expect(
    await db.client
      .$executeRaw`UPDATE upload_intents SET claim_token=${newToken}::uuid, lease_expires_at=clock_timestamp()+interval '1 minute', attempts=attempts+1 WHERE id=${f.intent.id}::uuid AND state='CLEANING' AND claim_token=${token}::uuid AND lease_expires_at<=clock_timestamp()`,
  ).toBe(1);
  expect(await finish(token)).toBe(0);
  expect(
    await db.client.$transaction((tx) =>
      finishCleanup(tx, fence, {
        state: 'CLEANUP_PENDING',
        nextAttemptAt: new Date(),
      }),
    ),
  ).toBe(0);
  expect(await finish(newToken)).toBe(1);
  const referenced = await fixture();
  await db.client.submission.create({ data: referenced.data });
  await expect(
    db.client.uploadIntent.update({
      where: { id: referenced.intent.id },
      data: {
        state: 'CLEANUP_PENDING',
        claimToken: null,
        leaseExpiresAt: null,
      },
    }),
  ).rejects.toThrow();
  await expect(
    db.client.uploadIntent.update({
      where: { id: referenced.intent.id },
      data: { storageKey: 'synthetic/changed' },
    }),
  ).rejects.toThrow();
});

it('rolls back submission/current identity/revisions and audit together', async () => {
  const f = await fixture();
  await expect(
    db.client.$transaction(async (tx) => {
      const submission = await tx.submission.create({ data: f.data });
      await tx.requestItem.update({
        where: { id: f.scope.itemId },
        data: {
          currentSubmissionId: submission.id,
          status: 'PENDING_REVIEW',
          revision: { increment: 1 },
        },
      });
      await tx.request.update({
        where: { id: f.request.id },
        data: { revision: { increment: 1 } },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: f.org.id,
          actorType: 'USER',
          actorId: f.user.id,
          action: 'submission.uploaded',
          entityType: 'submission',
          entityId: submission.id,
        },
      });
      throw new Error('Synthetic audit/commit failure');
    }),
  ).rejects.toThrow('Synthetic');
  expect(await db.client.submission.count()).toBe(0);
  expect(await db.client.auditEvent.count()).toBe(0);
  expect(
    await db.client.requestItem.findUnique({ where: { id: f.scope.itemId } }),
  ).toMatchObject({
    currentSubmissionId: null,
    revision: 1,
    status: 'MISSING',
  });
  expect(
    await db.client.request.findUnique({ where: { id: f.request.id } }),
  ).toMatchObject({ revision: 1 });
});
