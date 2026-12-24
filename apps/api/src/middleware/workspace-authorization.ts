import type { Prisma, MembershipRole } from '../generated/prisma/client.js';
import { HttpError } from './errors.js';

// Shared by workspace discovery and scoped authorization. Identity is never a grant.
export const usableMembership = {
  status: 'ACTIVE',
  user: { status: 'ACTIVE' },
  OR: [
    { role: { in: ['OWNER', 'STAFF'] } },
    { role: 'CLIENT', client: { archivedAt: null } },
  ],
} satisfies Prisma.MembershipWhereInput;

export async function resolveWorkspace(
  tx: Prisma.TransactionClient,
  userId: string,
  organizationId: string,
) {
  const membership = await tx.membership.findFirst({
    where: { ...usableMembership, userId, organizationId },
    select: {
      id: true,
      organizationId: true,
      role: true,
      clientId: true,
    },
  });
  if (!membership) throw new HttpError('NOT_FOUND');
  // SQL constraints require clientId exactly when role is CLIENT.
  if (membership.role === 'CLIENT') {
    if (!membership.clientId) throw new HttpError('NOT_FOUND');
    return {
      ...membership,
      role: membership.role,
      clientId: membership.clientId,
    };
  }
  return { ...membership, role: membership.role, clientId: null };
}
export function requireOwner(role: MembershipRole) {
  if (role !== 'OWNER') throw new HttpError('FORBIDDEN');
}
export function requireRevocation(
  role: MembershipRole,
  target: MembershipRole,
) {
  if (role === 'CLIENT' || (role === 'STAFF' && target !== 'CLIENT'))
    throw new HttpError('FORBIDDEN');
}
