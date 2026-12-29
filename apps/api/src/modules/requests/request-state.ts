import type {
  RequestState,
  RequestItemStatus,
} from '../../generated/prisma/client.js';

export function canTransitionItem(
  requestState: RequestState,
  from: RequestItemStatus,
  to: RequestItemStatus,
) {
  if (requestState !== 'OPEN') return false;
  return (
    ((from === 'MISSING' || from === 'REJECTED') && to === 'PENDING_REVIEW') ||
    (from === 'PENDING_REVIEW' && (to === 'APPROVED' || to === 'REJECTED'))
  );
}
// Evaluate after the approval write under the shared request lock in M4.
export function canCompleteRequest(
  state: RequestState,
  items: readonly RequestItemStatus[],
) {
  return (
    state === 'OPEN' &&
    items.length > 0 &&
    items.every((item) => item === 'APPROVED')
  );
}
