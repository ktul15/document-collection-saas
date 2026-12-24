import type { Prisma } from '../../generated/prisma/client.js';
import { HttpError } from '../../middleware/errors.js';
import type { ClientsQuery } from './client-schema.js';

export const clientSelect = {
  id: true,
  businessName: true,
  referenceCode: true,
  contactName: true,
  contactEmail: true,
  contactPhone: true,
  internalNotes: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ClientSelect;
export const safeClientSelect = {
  id: true,
  businessName: true,
} satisfies Prisma.ClientSelect;
export const contactSelect = {
  id: true,
  status: true,
  createdAt: true,
  user: { select: { id: true, displayName: true, email: true } },
} satisfies Prisma.MembershipSelect;
export async function findClient(
  tx: Prisma.TransactionClient,
  organizationId: string,
  id: string,
) {
  const client = await tx.client.findFirst({
    where: { organizationId, id },
    select: clientSelect,
  });
  if (!client) throw new HttpError('NOT_FOUND');
  return client;
}
// Call within the producer's transaction after ordered User -> Organization locks.
// This predicate alone cannot serialize a future invitation/upload writer with archive.
export async function requireActiveClient(
  tx: Prisma.TransactionClient,
  scope: { organizationId: string },
  id: string,
) {
  const client = await tx.client.findFirst({
    where: { organizationId: scope.organizationId, id, archivedAt: null },
    select: { id: true },
  });
  if (!client) throw new HttpError('NOT_FOUND');
  return client;
}
export function clientsWhere(
  organizationId: string,
  query: ClientsQuery,
): Prisma.ClientWhereInput {
  // PostgreSQL LIKE metacharacters must remain literal search characters.
  const search = query.search.replace(/[\\%_]/g, '\\$&');
  return {
    organizationId,
    ...(query.status === 'active'
      ? { archivedAt: null }
      : query.status === 'archived'
        ? { archivedAt: { not: null } }
        : {}),
    ...(search
      ? {
          OR: [
            { businessName: { contains: search, mode: 'insensitive' } },
            { referenceCode: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
}
