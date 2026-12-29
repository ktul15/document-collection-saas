import type { Prisma } from '../../generated/prisma/client.js';
import { hashSessionToken } from '../auth/session-token.js';
import { lockUsers } from '../auth/session-store.js';
import { lockOrganization } from '../orgs/org-store.js';
import type { EligibilityHandler } from '../notifications/store.js';

export const invitationSelect = {
  id: true,
  email: true,
  role: true,
  clientId: true,
  expiresAt: true,
  consumedAt: true,
  revokedAt: true,
  createdAt: true,
} satisfies Prisma.InvitationSelect;
export function compatible(
  member: { role: string; clientId: string | null } | null,
  invitation: { role: string; clientId: string | null },
) {
  return (
    !member ||
    (member.role === invitation.role && member.clientId === invitation.clientId)
  );
}
export const invitationDeliveryEligible: EligibilityHandler = async (
  tx,
  job,
  payload,
) => {
  if (!payload.token) return false;
  const candidate = await tx.user.findUnique({
    where: { email: payload.recipient },
    select: { id: true },
  });
  await lockUsers(tx, candidate ? [candidate.id] : []);
  await lockOrganization(tx, job.scopeId);
  const invitation = await tx.invitation.findFirst({
    where: {
      id: job.sourceId,
      organizationId: job.scopeId,
      email: payload.recipient,
      tokenHash: hashSessionToken(payload.token),
      consumedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() },
      OR: [
        { role: 'STAFF', clientId: null },
        { role: 'CLIENT', client: { archivedAt: null } },
      ],
    },
  });
  if (!invitation) return false;
  const user = await tx.user.findUnique({
    where: { email: payload.recipient },
    include: {
      memberships: { where: { organizationId: job.scopeId } },
    },
  });
  return (
    !user ||
    (user.status === 'ACTIVE' &&
      compatible(user.memberships[0] ?? null, invitation))
  );
};
