import { usableMembership } from '../../middleware/workspace-authorization.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { parseAuditEvent, type AuditEventInput } from './audit-events.js';

export async function writeAuditEvents(
  tx: Prisma.TransactionClient,
  inputs: readonly AuditEventInput[],
) {
  // Trusted callers supply the active callback transaction; this writer never opens one.
  const events = inputs.map(parseAuditEvent);
  if (events.length) await tx.auditEvent.createMany({ data: events });
}

type AccountEvent =
  | {
      action:
        | 'auth.login_succeeded'
        | 'auth.logout_succeeded'
        | 'auth.password_reset';
      metadata: Record<string, never>;
    }
  | {
      action: 'auth.session_replaced';
      metadata: { reason: 'LOGIN' | 'REGISTRATION' };
    };

export async function recordAccountEvent(
  tx: Prisma.TransactionClient,
  userId: string,
  event: AccountEvent,
) {
  const memberships = await tx.membership.findMany({
    where: {
      ...usableMembership,
      userId,
    },
    select: { organizationId: true },
    orderBy: { organizationId: 'asc' },
  });
  const organizations = [...new Set(memberships.map((m) => m.organizationId))];
  await writeAuditEvents(
    tx,
    organizations.map((organizationId) => ({
      ...event,
      organizationId,
      actorType: 'USER',
      actorId: userId,
      entityType: 'USER',
      entityId: userId,
    })),
  );
}
