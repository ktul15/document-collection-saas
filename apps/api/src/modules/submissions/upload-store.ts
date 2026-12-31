import { randomUUID } from 'node:crypto';
import {
  Prisma,
  type PrismaClient,
  type UploadIntent,
} from '../../generated/prisma/client.js';
import type { UploadConfig } from '../../config/uploads.js';
import { HttpError } from '../../middleware/errors.js';
import { resolveWorkspace } from '../../middleware/workspace-authorization.js';
import { lockUsers, type PresentedSession } from '../auth/session-store.js';
import { assertSession, lockOrganization } from '../orgs/org-store.js';
import { lockRequest } from '../requests/request-store.js';
import { withRequestRetry } from '../requests/request-transaction.js';
import { newStorageKey } from '../../infrastructure/storage/object-storage.js';
import { writeAuditEvents } from '../audit/audit-writer.js';
import type { UploadMediaType } from './upload-body.js';

export interface UploadTarget {
  organizationId: string;
  requestId: string;
  itemId: string;
  expectedRevision: number;
}
async function authorize(
  tx: Prisma.TransactionClient,
  auth: PresentedSession,
  organizationId: string,
) {
  await assertSession(tx, auth);
  const scope = await resolveWorkspace(tx, auth.userId, organizationId);
  if (scope.role !== 'CLIENT') throw new HttpError('FORBIDDEN');
  return scope;
}
async function lockedTarget(
  tx: Prisma.TransactionClient,
  auth: PresentedSession,
  target: UploadTarget,
) {
  const { organizationId, requestId, itemId } = target;
  await authorize(tx, auth, organizationId);
  await lockUsers(tx, [auth.userId]);
  await lockOrganization(tx, organizationId);
  let scope = await authorize(tx, auth, organizationId);
  // Check own-client scope before even locking a resource supplied by the caller.
  if (
    !(await tx.request.findFirst({
      where: { id: requestId, organizationId, clientId: scope.clientId },
      select: { id: true },
    }))
  )
    throw new HttpError('NOT_FOUND');
  const request = await lockRequest(tx, organizationId, requestId);
  await authorize(tx, auth, organizationId);
  await tx.$queryRaw`SELECT id FROM request_items WHERE organization_id=${organizationId}::uuid AND request_id=${requestId}::uuid AND id=${itemId}::uuid FOR UPDATE`;
  scope = await authorize(tx, auth, organizationId);
  const item = await tx.requestItem.findFirst({
    where: {
      organizationId,
      requestId,
      id: itemId,
      request: { clientId: scope.clientId },
    },
    select: {
      id: true,
      status: true,
      revision: true,
      currentSubmissionId: true,
    },
  });
  if (!item) throw new HttpError('NOT_FOUND');
  if (
    request.state !== 'OPEN' ||
    request.revision >= 2147483646 ||
    item.revision >= 2147483647 ||
    item.revision !== target.expectedRevision ||
    !['MISSING', 'REJECTED'].includes(item.status)
  )
    throw new HttpError('REQUEST_CONFLICT');
  return { item, request, scope };
}
async function budgets(
  tx: Prisma.TransactionClient,
  auth: PresentedSession,
  organizationId: string,
  bytes: number,
  config: UploadConfig,
) {
  // User and organization locks serialize reservations across API processes.
  for (const tenant of [false, true]) {
    const scope = tenant
      ? Prisma.sql`organization_id=${organizationId}::uuid`
      : Prisma.sql`uploader_id=${auth.userId}::uuid`;
    const [usage] = await tx.$queryRaw<
      { attempts: bigint; active: bigint; bytes: bigint }[]
    >(Prisma.sql`
      SELECT count(*) FILTER (WHERE created_at > clock_timestamp() - interval '1 hour') AS attempts,
        count(*) FILTER (WHERE state='UPLOADING') AS active,
        COALESCE(sum(reserved_bytes) FILTER (WHERE state IN ('UPLOADING','CLEANUP_PENDING','CLEANING','FAILED') OR
          (state='COMMITTED' AND created_at > clock_timestamp() - interval '1 hour')),0)::bigint AS bytes
      FROM upload_intents WHERE ${scope} AND
        (created_at > clock_timestamp() - interval '1 hour' OR state IN ('UPLOADING','CLEANUP_PENDING','CLEANING','FAILED'))`);
    if (
      !usage ||
      usage.attempts >=
        BigInt(
          tenant
            ? config.UPLOAD_TENANT_ATTEMPTS_PER_HOUR
            : config.UPLOAD_USER_ATTEMPTS_PER_HOUR,
        ) ||
      usage.active >=
        BigInt(
          tenant
            ? config.UPLOAD_TENANT_CONCURRENCY
            : config.UPLOAD_USER_CONCURRENCY,
        ) ||
      usage.bytes + BigInt(bytes) >
        BigInt(
          tenant
            ? config.UPLOAD_TENANT_BYTES_PER_HOUR
            : config.UPLOAD_USER_BYTES_PER_HOUR,
        )
    )
      throw new HttpError('RATE_LIMITED');
  }
}
export function createUploadStore(db: PrismaClient, config: UploadConfig) {
  return {
    reserve(auth: PresentedSession, target: UploadTarget, maxBytes: number) {
      return withRequestRetry(() =>
        db.$transaction(async (tx) => {
          const { item, scope } = await lockedTarget(tx, auth, target);
          await budgets(tx, auth, target.organizationId, maxBytes, config);
          const [clock] = await tx.$queryRaw<
            { now: Date }[]
          >`SELECT clock_timestamp() AS now`;
          // Receive <=120s + storage <=120s. Ten minutes also fences crashed writers
          // before reconciliation, while no business transaction is held over IO.
          const expiresAt = new Date(clock!.now.getTime() + 600000);
          await authorize(tx, auth, target.organizationId);
          const intent = await tx.uploadIntent.create({
            data: {
              organizationId: target.organizationId,
              requestId: target.requestId,
              itemId: target.itemId,
              clientId: scope.clientId,
              uploaderId: auth.userId,
              storageKey: newStorageKey(),
              reservedBytes: maxBytes,
              claimToken: randomUUID(),
              leaseExpiresAt: expiresAt,
              expiresAt,
            },
          });
          return { intent, currentSubmissionId: item.currentSubmissionId };
        }),
      );
    },
    publish(
      auth: PresentedSession,
      target: UploadTarget,
      reservation: UploadReservation,
      file: { filename: string; mediaType: UploadMediaType; size: number },
    ) {
      return withRequestRetry(() =>
        db.$transaction(async (tx) => {
          const { item, scope } = await lockedTarget(tx, auth, target);
          const intentId = reservation.intent.id;
          await tx.$queryRaw`SELECT id FROM upload_intents WHERE id=${intentId}::uuid AND organization_id=${target.organizationId}::uuid FOR UPDATE`;
          const [clock] = await tx.$queryRaw<
            { now: Date }[]
          >`SELECT clock_timestamp() AS now`;
          const intent = await tx.uploadIntent.findFirst({
            where: {
              id: intentId,
              organizationId: target.organizationId,
              clientId: scope.clientId,
              uploaderId: auth.userId,
              requestId: target.requestId,
              itemId: target.itemId,
              state: 'UPLOADING',
              claimToken: reservation.intent.claimToken,
              leaseExpiresAt: { gt: clock!.now },
              expiresAt: { gt: clock!.now },
            },
          });
          if (
            !intent ||
            item.currentSubmissionId !== reservation.currentSubmissionId
          )
            throw new HttpError('REQUEST_CONFLICT');
          const previous = await tx.submission.aggregate({
            where: {
              organizationId: target.organizationId,
              requestId: target.requestId,
              itemId: target.itemId,
            },
            _max: { version: true },
          });
          const version = (previous._max.version ?? 0) + 1;
          if (version > 2147483647) throw new HttpError('REQUEST_CONFLICT');
          await authorize(tx, auth, target.organizationId);
          const submission = await tx.submission.create({
            data: {
              organizationId: target.organizationId,
              requestId: target.requestId,
              itemId: target.itemId,
              uploadIntentId: intentId,
              version,
              originalFilename: file.filename,
              mediaType: file.mediaType,
              sizeBytes: file.size,
              uploaderId: auth.userId,
            },
            select: {
              id: true,
              version: true,
              status: true,
              submittedAt: true,
            },
          });
          await tx.requestItem.update({
            where: {
              id: item.id,
              organizationId: target.organizationId,
              requestId: target.requestId,
            },
            data: {
              currentSubmissionId: submission.id,
              status: 'PENDING_REVIEW',
              revision: { increment: 1 },
            },
          });
          const request = await tx.request.update({
            where: {
              id: target.requestId,
              organizationId: target.organizationId,
              clientId: scope.clientId,
            },
            data: { revision: { increment: 1 } },
            select: { revision: true },
          });
          await tx.uploadIntent.update({
            where: { id: intent.id, organizationId: target.organizationId },
            data: {
              state: 'COMMITTED',
              claimToken: null,
              leaseExpiresAt: null,
              reservedBytes: file.size,
            },
          });
          await writeAuditEvents(tx, [
            {
              organizationId: target.organizationId,
              actorType: 'USER',
              actorId: auth.userId,
              action: 'submission.uploaded',
              entityType: 'SUBMISSION',
              entityId: submission.id,
              metadata: {},
            },
          ]);
          return {
            submission,
            itemRevision: item.revision + 1,
            requestRevision: request.revision,
          };
        }),
      );
    },
    async abandon(reservation: UploadReservation) {
      // Conditional update takes the same intent lock as publication. An uncertain
      // commit that actually succeeded can never become cleanup-eligible.
      await db.uploadIntent.updateMany({
        where: {
          id: reservation.intent.id,
          organizationId: reservation.intent.organizationId,
          state: 'UPLOADING',
          claimToken: reservation.intent.claimToken,
          submission: null,
        },
        data: {
          state: 'CLEANUP_PENDING',
          claimToken: null,
          leaseExpiresAt: null,
          nextAttemptAt: new Date(),
        },
      });
    },
  };
}
export interface UploadReservation {
  intent: UploadIntent;
  currentSubmissionId: string | null;
}
