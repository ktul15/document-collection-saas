import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../middleware/errors.js';
import { resolveWorkspace } from '../../middleware/workspace-authorization.js';
import { writeAuditEvents } from '../audit/audit-writer.js';
import { lockUsers, type PresentedSession } from '../auth/session-store.js';
import { requireActiveClient } from '../clients/client-store.js';
import { assertSession, lockOrganization } from '../orgs/org-store.js';
import { requireActiveTemplate } from '../templates/template-store.js';
import {
  createRequestSchema,
  editRequestSchema,
  cancelRequestSchema,
  type EditRequestInput,
  type CancelRequestInput,
  idempotencyKeySchema,
  requestFingerprint,
  type CreateRequestInput,
} from './request-schema.js';
import {
  creationReceipt,
  lockRequest,
  requestDeadline,
  requestMutationSelect,
  idempotencyResult,
  idempotencyWindowMs,
  insertRequest,
  manualRequestOperation,
} from './request-store.js';

import { withRequestRetry } from './request-transaction.js';

export function createRequestService(db: PrismaClient) {
  async function authorize(
    tx: Prisma.TransactionClient,
    auth: PresentedSession,
    organizationId: string,
  ) {
    await assertSession(tx, auth);
    const scope = await resolveWorkspace(tx, auth.userId, organizationId);
    if (scope.role !== 'OWNER' && scope.role !== 'STAFF')
      throw new HttpError('FORBIDDEN');
  }
  async function mutate(
    auth: PresentedSession,
    organizationId: string,
    id: string,
    input: EditRequestInput | CancelRequestInput,
    cancel: boolean,
  ) {
    return withRequestRetry(() =>
      db.$transaction(async (tx) => {
        await authorize(tx, auth, organizationId);
        await lockUsers(tx, [auth.userId]);
        await lockOrganization(tx, organizationId);
        await authorize(tx, auth, organizationId);
        const before = await lockRequest(tx, organizationId, id);
        // Session expiry can occur while waiting on the resource lock.
        await authorize(tx, auth, organizationId);
        const limit = cancel ? 2147483647 : 2147483646;
        if (
          before.state !== 'OPEN' ||
          before.revision !== input.expectedRevision ||
          before.revision >= limit
        )
          throw new HttpError('REQUEST_CONFLICT');
        let data: Prisma.RequestUpdateInput;
        if ('reason' in input) {
          const [clock] = await tx.$queryRaw<
            { now: Date }[]
          >`SELECT clock_timestamp() AS now`;
          data = {
            state: 'CANCELLED',
            cancelledAt: clock!.now,
            cancellationReason: input.reason,
            revision: { increment: 1 },
          };
        } else {
          data = {
            ...(input.dueDate !== undefined
              ? {
                  dueAt: await requestDeadline(
                    tx,
                    input.dueDate,
                    before.dueDateTimezone,
                  ),
                }
              : {}),
            ...(input.instructions !== undefined
              ? { instructions: input.instructions }
              : {}),
            revision: { increment: 1 },
          };
        }
        const request = await tx.request.update({
          where: { organizationId_id: { organizationId, id } },
          data,
          select: requestMutationSelect,
        });
        await writeAuditEvents(tx, [
          {
            organizationId,
            actorType: 'USER',
            actorId: auth.userId,
            action: cancel ? 'request.cancelled' : 'request.updated',
            entityType: 'REQUEST',
            entityId: id,
            metadata: {},
          },
        ]);
        return { request };
      }),
    );
  }
  return {
    edit(
      auth: PresentedSession,
      organizationId: string,
      id: string,
      raw: EditRequestInput,
    ) {
      const input = editRequestSchema.safeParse(raw);
      if (!input.success) throw new HttpError('VALIDATION_ERROR');
      return mutate(auth, organizationId, id, input.data, false);
    },
    cancel(
      auth: PresentedSession,
      organizationId: string,
      id: string,
      raw: CancelRequestInput,
    ) {
      const input = cancelRequestSchema.safeParse(raw);
      if (!input.success) throw new HttpError('VALIDATION_ERROR');
      return mutate(auth, organizationId, id, input.data, true);
    },
    async create(
      auth: PresentedSession,
      organizationId: string,
      key: string,
      raw: CreateRequestInput,
    ) {
      const parsed = createRequestSchema.safeParse(raw);
      if (!parsed.success || !idempotencyKeySchema.safeParse(key).success)
        throw new HttpError('VALIDATION_ERROR');
      const input = parsed.data;
      const fingerprint = requestFingerprint(input);
      return db.$transaction(async (tx) => {
        await authorize(tx, auth, organizationId);
        await lockUsers(tx, [auth.userId]);
        await lockOrganization(tx, organizationId);
        await authorize(tx, auth, organizationId);
        // Read wall time after lock waits, not PostgreSQL's transaction-start now().
        const [clock] = await tx.$queryRaw<
          { now: Date }[]
        >`SELECT clock_timestamp() AS now`;
        const now = clock!.now;
        const replay = await idempotencyResult(
          tx,
          organizationId,
          key,
          fingerprint,
          now,
        );
        if (replay) return replay;
        const template = await requireActiveTemplate(
          tx,
          organizationId,
          input.templateId,
        );
        if (template.revision !== input.expectedTemplateRevision)
          throw new HttpError('TEMPLATE_CONFLICT');
        await authorize(tx, auth, organizationId);
        await requireActiveClient(tx, { organizationId }, input.clientId);
        const organization = await tx.organization.findUniqueOrThrow({
          where: { id: organizationId },
          select: { timezone: true },
        });
        const created = await insertRequest(
          tx,
          organizationId,
          input,
          organization.timezone,
          template.items,
        );
        await writeAuditEvents(tx, [
          {
            organizationId,
            actorType: 'USER',
            actorId: auth.userId,
            action: 'request.created',
            entityType: 'REQUEST',
            entityId: created.id,
            metadata: {},
          },
        ]);
        await tx.idempotencyRecord.create({
          data: {
            organizationId,
            operation: manualRequestOperation,
            key,
            fingerprint,
            resultRequestId: created.id,
            expiresAt: new Date(now.getTime() + idempotencyWindowMs),
          },
        });
        return creationReceipt(created.id);
      });
    },
  };
}
export type RequestService = ReturnType<typeof createRequestService>;
