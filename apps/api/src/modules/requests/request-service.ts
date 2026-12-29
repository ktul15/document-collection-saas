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
  idempotencyKeySchema,
  requestFingerprint,
  type CreateRequestInput,
} from './request-schema.js';
import {
  creationReceipt,
  idempotencyResult,
  idempotencyWindowMs,
  insertRequest,
  manualRequestOperation,
} from './request-store.js';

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
  return {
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
