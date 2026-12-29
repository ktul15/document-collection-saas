import type { EmailConfig } from '../../config/email.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { lockUser } from '../auth/session-store.js';
import { lockOrganization } from '../orgs/org-store.js';
import {
  enqueueTenantNotification,
  type EligibilityHandler,
} from '../notifications/store.js';
import type { NotificationStatus } from './request-store.js';

// Initial notifications expire after seven days, independent of the request due date.
export const requestNotificationLifetimeMs = 7 * 24 * 60 * 60 * 1000;
export async function enqueueNewRequest(
  tx: Prisma.TransactionClient,
  email: EmailConfig,
  organizationId: string,
  requestId: string,
  clientId: string,
  now: Date,
): Promise<NotificationStatus> {
  if (!email.enabled) return 'EMAIL_UNAVAILABLE';
  const recipients = await tx.membership.findMany({
    where: {
      organizationId,
      clientId,
      role: 'CLIENT',
      status: 'ACTIVE',
      user: { status: 'ACTIVE' },
    },
    select: { id: true, user: { select: { email: true } } },
    orderBy: { id: 'asc' },
  });
  for (const recipient of recipients) {
    await enqueueTenantNotification(tx, email, {
      scopeId: organizationId,
      sourceId: requestId,
      eventType: 'NEW_REQUEST',
      recipientMembershipId: recipient.id,
      logicalEventKey: `new-request:${requestId}:${recipient.id}`,
      expiresAt: new Date(now.getTime() + requestNotificationLifetimeMs),
      payload: { recipient: recipient.user.email },
    });
  }
  return recipients.length ? 'QUEUED' : 'NO_RECIPIENT';
}

export const requestDeliveryEligible: EligibilityHandler = async (
  tx,
  job,
  payload,
) => {
  if (
    job.lane !== 'tenant' ||
    job.eventType !== 'NEW_REQUEST' ||
    !job.recipientMembershipId
  )
    return false;
  const recipient = await tx.membership.findFirst({
    where: { organizationId: job.scopeId, id: job.recipientMembershipId },
    select: { userId: true },
  });
  if (!recipient) return false;
  await lockUser(tx, recipient.userId);
  await lockOrganization(tx, job.scopeId);
  const request = await tx.request.findFirst({
    where: {
      organizationId: job.scopeId,
      id: job.sourceId,
      state: 'OPEN',
      client: { archivedAt: null },
    },
    select: { clientId: true },
  });
  if (!request) return false;
  return (
    (await tx.membership.count({
      where: {
        organizationId: job.scopeId,
        id: job.recipientMembershipId,
        userId: recipient.userId,
        clientId: request.clientId,
        role: 'CLIENT',
        status: 'ACTIVE',
        user: { status: 'ACTIVE', email: payload.recipient },
      },
    })) === 1
  );
};
