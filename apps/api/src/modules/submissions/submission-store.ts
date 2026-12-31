import { Prisma } from '../../generated/prisma/client.js';
import type { CleanupFence } from './submission-contract.js';

type CleanupOutcome =
  | { state: 'DELETED' | 'FAILED' }
  | { state: 'CLEANUP_PENDING'; nextAttemptAt: Date };

/** Caller supplies its transaction; no external IO belongs inside it.
 * Lock before checking database wall time so a lock wait cannot preserve an
 * expired acknowledgement. Every acknowledgement/retry must use this fence.
 * A zero-row result means ownership was lost; do not change that job again.
 */
export async function finishCleanup(
  tx: Prisma.TransactionClient,
  fence: CleanupFence,
  outcome: CleanupOutcome,
): Promise<number> {
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM upload_intents
    WHERE id=${fence.id}::uuid AND organization_id=${fence.organizationId}::uuid
    FOR UPDATE
  `);
  const nextAttemptAt =
    outcome.state === 'CLEANUP_PENDING' ? outcome.nextAttemptAt : null;
  return tx.$executeRaw(Prisma.sql`
    UPDATE upload_intents AS intent SET
      state=${outcome.state}::upload_intent_state,
      claim_token=NULL, lease_expires_at=NULL,
      next_attempt_at=COALESCE(${nextAttemptAt}::timestamptz, next_attempt_at),
      updated_at=clock_timestamp()
    WHERE intent.id=${fence.id}::uuid
      AND intent.organization_id=${fence.organizationId}::uuid
      AND intent.state='CLEANING'
      AND intent.claim_token=${fence.claimToken}::uuid
      AND intent.lease_expires_at>clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM submissions WHERE upload_intent_id=intent.id)
  `);
}
