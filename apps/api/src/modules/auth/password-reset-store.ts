import type { EligibilityHandler } from '../notifications/store.js';
import { hashSessionToken } from './session-token.js';
import { lockUser } from './session-store.js';

export const resetDeliveryEligible: EligibilityHandler = async (
  tx,
  job,
  payload,
) => {
  if (!payload.token) return false;
  await lockUser(tx, job.scopeId);
  return (
    (await tx.passwordResetToken.count({
      where: {
        id: job.sourceId,
        userId: job.scopeId,
        tokenHash: hashSessionToken(payload.token),
        consumedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        user: { status: 'ACTIVE', email: payload.recipient },
      },
    })) === 1
  );
};
