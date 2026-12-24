import type { Prisma } from '../../generated/prisma/client.js';
import { HttpError } from '../../middleware/errors.js';
import type { PresentedSession } from '../auth/session-store.js';

export async function lockOrganization(
  tx: Prisma.TransactionClient,
  organizationId: string,
) {
  await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId}::uuid FOR UPDATE`;
}
export async function assertSession(
  tx: Prisma.TransactionClient,
  auth: PresentedSession,
) {
  const valid = await tx.session.findFirst({
    where: {
      id: auth.id,
      userId: auth.userId,
      revokedAt: null,
      expiresAt: { gt: new Date() },
      user: { status: 'ACTIVE' },
    },
    select: { id: true },
  });
  if (!valid) throw new HttpError('UNAUTHENTICATED');
}
export const organizationSelect = {
  id: true,
  name: true,
  timezone: true,
  remindersEnabled: true,
} satisfies Prisma.OrganizationSelect;
export const memberSelect = {
  id: true,
  role: true,
  status: true,
  clientId: true,
  createdAt: true,
  user: { select: { id: true, displayName: true, email: true } },
} satisfies Prisma.MembershipSelect;
