import type { Prisma, PrismaClient } from '../src/generated/prisma/client.js';
import { parseAuditEvent } from '../src/modules/audit/audit-events.js';

// Stable IDs and times make fresh seeds comparable; salts remain random.
export const demoId = (n: number) =>
  `37000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const createdAt = new Date('2026-01-01T00:00:00.000Z');
const archivedAt = new Date('2026-01-02T00:00:00.000Z');
export const demoAccounts = [
  'owner.north',
  'owner.south',
  'staff.north',
  'staff.south',
  'contact.shared',
  'contact.second',
  'contact.other',
  'staff.revoked',
  'contact.revoked',
  'contact.archived',
] as const;

export async function lockDemoData(tx: Prisma.TransactionClient) {
  const rows = await tx.$queryRaw<
    { locked: boolean }[]
  >`SELECT pg_try_advisory_xact_lock(687450037) AS locked`;
  if (!rows[0]?.locked) throw new Error('Another demo operation is running.');
}

// Tooling fixture shared with guarded integration tests; no mail/auth service side effects.
export async function seedDemoData(client: PrismaClient, passwordHash: string) {
  return client.$transaction(
    async (tx) => {
      await lockDemoData(tx);
      const existing = await tx.user.count();
      if (existing) {
        // A repeat preserves edits and passwords. Partial/unknown data needs explicit reset.
        const known = await tx.user.count({
          where: { id: { in: demoAccounts.map((_, i) => demoId(100 + i)) } },
        });
        const organizations = await tx.organization.count({
          where: { id: { in: [demoId(1), demoId(2)] } },
        });
        const events = await tx.auditEvent.count({
          where: { id: { in: [demoId(401), demoId(402)] } },
        });
        if (
          known === demoAccounts.length &&
          organizations === 2 &&
          events === 2
        )
          return false;
        throw new Error(
          'Unknown or partial demo data; use the confirmed demo reset.',
        );
      }
      const occupied = await Promise.all([
        tx.organization.count(),
        tx.client.count(),
        tx.membership.count(),
        tx.auditEvent.count(),
        tx.session.count(),
        tx.invitation.count(),
        tx.passwordResetToken.count(),
        tx.notificationJob.count(),
        tx.accountNotificationJob.count(),
      ]);
      if (occupied.some(Boolean)) throw new Error('Demo target is not empty.');
      await tx.organization.createMany({
        data: [
          {
            id: demoId(1),
            name: 'DEMO — Northstar Books',
            timezone: 'Europe/London',
          },
          {
            id: demoId(2),
            name: 'DEMO — Southstar Books',
            timezone: 'America/New_York',
          },
        ].map((o) => ({
          ...o,
          remindersEnabled: false,
          createdAt,
          updatedAt: createdAt,
        })),
      });
      await tx.user.createMany({
        data: demoAccounts.map((name, i) => ({
          id: demoId(100 + i),
          email: `${name}@example.test`,
          displayName: `DEMO ${name}`,
          passwordHash,
          createdAt,
          updatedAt: createdAt,
        })),
      });
      await tx.client.createMany({
        data: [
          {
            id: demoId(201),
            organizationId: demoId(1),
            businessName: 'DEMO — Willow Bakery',
            referenceCode: 'NORTH-WILLOW',
          },
          {
            id: demoId(202),
            organizationId: demoId(1),
            businessName: 'DEMO — Willow Studio',
            referenceCode: 'NORTH-STUDIO',
          },
          {
            id: demoId(203),
            organizationId: demoId(1),
            businessName: 'DEMO — Archived Willow',
            referenceCode: 'NORTH-ARCHIVED',
            archivedAt,
          },
          {
            id: demoId(204),
            organizationId: demoId(2),
            businessName: 'DEMO — Willow Bakery',
            referenceCode: 'SOUTH-WILLOW',
          },
        ].map((c) => ({
          ...c,
          internalNotes: 'SYNTHETIC DEMO — NOT REAL FINANCIAL DATA',
          contactEmail: 'synthetic.business@example.test',
          createdAt,
          updatedAt: createdAt,
        })),
      });
      const memberships: Prisma.MembershipCreateManyInput[] = [
        { userId: demoId(100), organizationId: demoId(1), role: 'OWNER' },
        { userId: demoId(101), organizationId: demoId(2), role: 'OWNER' },
        { userId: demoId(102), organizationId: demoId(1), role: 'STAFF' },
        { userId: demoId(103), organizationId: demoId(2), role: 'STAFF' },
        {
          userId: demoId(104),
          organizationId: demoId(1),
          role: 'CLIENT',
          clientId: demoId(201),
        },
        {
          userId: demoId(104),
          organizationId: demoId(2),
          role: 'CLIENT',
          clientId: demoId(204),
        },
        {
          userId: demoId(105),
          organizationId: demoId(1),
          role: 'CLIENT',
          clientId: demoId(201),
        },
        {
          userId: demoId(106),
          organizationId: demoId(1),
          role: 'CLIENT',
          clientId: demoId(202),
        },
        {
          userId: demoId(107),
          organizationId: demoId(1),
          role: 'STAFF',
          status: 'REVOKED',
        },
        {
          userId: demoId(108),
          organizationId: demoId(1),
          role: 'CLIENT',
          clientId: demoId(201),
          status: 'REVOKED',
        },
        {
          userId: demoId(109),
          organizationId: demoId(1),
          role: 'CLIENT',
          clientId: demoId(203),
        },
      ];
      await tx.membership.createMany({
        data: memberships.map((m, i) => ({
          ...m,
          id: demoId(300 + i),
          createdAt,
          updatedAt: createdAt,
        })),
      });
      const events = [1, 2].map((n) => ({
        ...parseAuditEvent({
          organizationId: demoId(n),
          actorType: 'USER',
          actorId: demoId(99 + n),
          action: 'auth.owner_registered',
          entityType: 'ORGANIZATION',
          entityId: demoId(n),
          metadata: {},
        }),
        id: demoId(400 + n),
        occurredAt: createdAt,
      }));
      for (const [i, c] of [201, 202, 203, 204].entries())
        events.push({
          ...parseAuditEvent({
            organizationId: demoId(c === 204 ? 2 : 1),
            actorType: 'USER',
            actorId: demoId(c === 204 ? 101 : 100),
            action: 'client.created',
            entityType: 'CLIENT',
            entityId: demoId(c),
            metadata: {},
          }),
          id: demoId(410 + i),
          occurredAt: createdAt,
        });
      await tx.auditEvent.createMany({ data: events });
      await tx.auditEvent.createMany({
        data: [
          {
            ...parseAuditEvent({
              organizationId: demoId(1),
              actorType: 'USER',
              actorId: demoId(100),
              action: 'client.archived',
              entityType: 'CLIENT',
              entityId: demoId(203),
              metadata: {},
            }),
            id: demoId(420),
            occurredAt: archivedAt,
          },
          ...[8, 9].map((i) => ({
            ...parseAuditEvent({
              organizationId: demoId(1),
              actorType: 'USER',
              actorId: demoId(100),
              action: 'membership.revoked',
              entityType: 'MEMBERSHIP',
              entityId: demoId(300 + i),
              metadata: { role: i === 8 ? 'STAFF' : 'CLIENT' },
            }),
            id: demoId(421 + i),
            occurredAt: archivedAt,
          })),
        ],
      });
      return true;
    },
    { timeout: 10000 },
  );
}

export async function resetDemoData(client: PrismaClient) {
  await client.$transaction(
    async (tx) => {
      await lockDemoData(tx);
      // Explicit FK order; no schema drop, CASCADE or development/test reset.
      await tx.notificationJob.deleteMany();
      await tx.accountNotificationJob.deleteMany();
      await tx.passwordResetToken.deleteMany();
      await tx.invitation.deleteMany();
      await tx.auditEvent.deleteMany();
      await tx.session.deleteMany();
      await tx.membership.deleteMany();
      await tx.client.deleteMany();
      await tx.user.deleteMany();
      await tx.organization.deleteMany();
    },
    { timeout: 10000 },
  );
}
