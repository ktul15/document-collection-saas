import type {
  Prisma,
  SubmissionStatus,
} from '../../generated/prisma/client.js';

/** Internal persistence contract, never an authorization boundary or public DTO.
 * Caller holds fresh User → Organization → Request → Item locks (ADR 0008).
 * Publish/review, revisions, derived completion and audit share that transaction.
 * External object writes/deletes must stay outside retryable transactions.
 */
export interface SubmissionCas {
  organizationId: string;
  clientId: string;
  requestId: string;
  itemId: string;
  expectedRequestRevision: number;
  expectedItemRevision: number;
  expectedCurrentSubmissionId: string | null;
}

export function currentItemPredicate(
  cas: SubmissionCas,
): Prisma.RequestItemWhereInput {
  return {
    id: cas.itemId,
    organizationId: cas.organizationId,
    requestId: cas.requestId,
    revision: cas.expectedItemRevision,
    currentSubmissionId: cas.expectedCurrentSubmissionId,
    request: {
      clientId: cas.clientId,
      state: 'OPEN',
      revision: cas.expectedRequestRevision,
    },
  };
}

export interface CleanupFence {
  id: string;
  organizationId: string;
  claimToken: string;
}

/** Bounded ordered candidates only; claim conditionally under row lock before IO.
 * Expired UPLOADING must first become CLEANUP_PENDING under that same lock;
 * never delete a key that a publisher can still reference.
 */
export function cleanupCandidates(now: Date, limit: number) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new RangeError('Cleanup batch must be between 1 and 100.');
  return {
    where: {
      state: 'CLEANUP_PENDING',
      nextAttemptAt: { lte: now },
      submission: null,
    },
    orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }],
    take: limit,
  } satisfies Prisma.UploadIntentFindManyArgs;
}

export type ReviewDecision =
  | { status: Extract<SubmissionStatus, 'APPROVED'> }
  | { status: Extract<SubmissionStatus, 'REJECTED'>; reason: string };

export function pendingReviewPredicate(
  cas: SubmissionCas & { expectedCurrentSubmissionId: string },
): Prisma.SubmissionWhereInput {
  return {
    id: cas.expectedCurrentSubmissionId,
    organizationId: cas.organizationId,
    requestId: cas.requestId,
    itemId: cas.itemId,
    status: 'PENDING_REVIEW',
    item: { ...currentItemPredicate(cas), status: 'PENDING_REVIEW' },
  };
}
