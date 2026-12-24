import type { Prisma } from '../../generated/prisma/client.js';
import { HttpError } from '../../middleware/errors.js';

export interface PresentedSession {
  id: string;
  userId: string;
}
export async function lockUser(tx: Prisma.TransactionClient, userId: string) {
  // Reset must take this same lock before replacing credentials/revoking sessions.
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
}
// Cross-account operations must acquire every involved user in this order.
export async function lockUsers(
  tx: Prisma.TransactionClient,
  userIds: readonly string[],
) {
  for (const id of [...new Set(userIds)].sort()) await lockUser(tx, id);
}
export async function revokePresented(
  tx: Prisma.TransactionClient,
  previous: PresentedSession | undefined,
  now: Date,
) {
  if (!previous) return;
  const result = await tx.session.updateMany({
    where: {
      id: previous.id,
      userId: previous.userId,
      revokedAt: null,
      expiresAt: { gt: now },
      user: { status: 'ACTIVE' },
    },
    data: { revokedAt: now },
  });
  if (result.count !== 1) throw new HttpError('UNAUTHENTICATED');
}
