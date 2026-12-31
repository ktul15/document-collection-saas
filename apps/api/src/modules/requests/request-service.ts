import { readDashboard } from './dashboard-query.js';
import {
  readClientHome,
  readClientRequest,
  readClientRequests,
  type ClientRequestScope,
  type ClientRequestsQuery,
} from './client-request-query.js';
import type { EmailConfig } from '../../config/email.js';
import { enqueueNewRequest } from './request-notifications.js';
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

import { findClient } from '../clients/client-store.js';
import {
  requestSummaries,
  isOverdue,
  requestSummarySelect,
  type RequestsQuery,
  type RequestPage,
} from './request-query.js';

import { withRequestRetry } from './request-transaction.js';

export function createRequestService(
  db: PrismaClient,
  email: EmailConfig = { enabled: false },
) {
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
  async function read<T>(
    auth: PresentedSession,
    organizationId: string,
    work: (tx: Prisma.TransactionClient, now: Date) => Promise<T>,
  ) {
    return db.$transaction(
      async (tx) => {
        await authorize(tx, auth, organizationId);
        return work(tx, new Date());
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  async function find(
    tx: Prisma.TransactionClient,
    organizationId: string,
    id: string,
  ) {
    const request = await tx.request.findFirst({
      where: { organizationId, id },
      select: { id: true },
    });
    if (!request) throw new HttpError('NOT_FOUND');
  }
  async function clientRead<T>(
    auth: PresentedSession,
    organizationId: string,
    work: (
      tx: Prisma.TransactionClient,
      scope: ClientRequestScope,
      now: Date,
    ) => Promise<T>,
  ) {
    return db.$transaction(
      async (tx) => {
        await assertSession(tx, auth);
        const scope = await resolveWorkspace(tx, auth.userId, organizationId);
        if (scope.role !== 'CLIENT') throw new HttpError('FORBIDDEN');
        return work(
          tx,
          { organizationId, clientId: scope.clientId },
          new Date(),
        );
      },
      { isolationLevel: 'RepeatableRead' },
    );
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
    clientList(
      auth: PresentedSession,
      organizationId: string,
      query: ClientRequestsQuery,
    ) {
      return clientRead(auth, organizationId, (tx, scope, now) =>
        readClientRequests(tx, scope, query, now),
      );
    },
    clientDetails(auth: PresentedSession, organizationId: string, id: string) {
      return clientRead(auth, organizationId, (tx, scope, now) =>
        readClientRequest(tx, scope, id, now),
      );
    },
    clientHome(auth: PresentedSession, organizationId: string) {
      return clientRead(auth, organizationId, (tx, scope, now) =>
        readClientHome(tx, scope, now),
      );
    },
    dashboard(
      auth: PresentedSession,
      organizationId: string,
      page: RequestPage,
    ) {
      return read(auth, organizationId, (tx, now) =>
        readDashboard(tx, organizationId, page, now),
      );
    },
    list(auth: PresentedSession, organizationId: string, query: RequestsQuery) {
      return read(auth, organizationId, async (tx, now) => {
        if (query.clientId)
          await findClient(tx, organizationId, query.clientId);
        return requestSummaries(tx, organizationId, query, now);
      });
    },
    details(auth: PresentedSession, organizationId: string, id: string) {
      return read(auth, organizationId, async (tx, now) => {
        const row = await tx.request.findFirst({
          where: { organizationId, id },
          select: {
            ...requestSummarySelect,
            instructions: true,
            completedAt: true,
            cancelledAt: true,
            cancellationReason: true,
            items: {
              select: {
                id: true,
                label: true,
                instructions: true,
                order: true,
                status: true,
                revision: true,
              },
              orderBy: [{ order: 'asc' }, { id: 'asc' }],
            },
          },
        });
        if (!row) throw new HttpError('NOT_FOUND');
        const { _count, ...request } = row;
        return {
          request: {
            ...request,
            progress: {
              approved: row.items.filter((i) => i.status === 'APPROVED').length,
              total: _count.items,
            },
            overdue: isOverdue(row, now),
          },
        };
      });
    },
    activity(
      auth: PresentedSession,
      organizationId: string,
      id: string,
      page: RequestPage,
    ) {
      return read(auth, organizationId, async (tx) => {
        await find(tx, organizationId, id);
        const where = {
          organizationId,
          entityId: id,
          entityType: 'REQUEST',
          action: {
            in: ['request.created', 'request.updated', 'request.cancelled'],
          },
        };
        const total = await tx.auditEvent.count({ where });
        const items = await tx.auditEvent.findMany({
          where,
          select: { id: true, action: true, occurredAt: true },
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          take: page.limit,
          skip: page.offset,
        });
        return { items, total, ...page };
      });
    },
    clientOverview(
      auth: PresentedSession,
      organizationId: string,
      clientId: string,
    ) {
      return read(auth, organizationId, async (tx, now) => {
        await findClient(tx, organizationId, clientId);
        const where = { organizationId, clientId };
        const open = await tx.request.count({
          where: { ...where, state: 'OPEN' },
        });
        const completed = await tx.request.count({
          where: { ...where, state: 'COMPLETED' },
        });
        const outstandingItems = await tx.requestItem.count({
          where: {
            organizationId,
            status: { not: 'APPROVED' },
            request: { ...where, state: 'OPEN' },
          },
        });
        const dates = await tx.request.aggregate({
          where: { ...where, state: 'OPEN' },
          _min: { dueAt: true },
          _max: { dueAt: true },
        });
        const overdue = await tx.request.count({
          where: { ...where, state: 'OPEN', dueAt: { lt: now } },
        });
        return {
          open,
          completed,
          outstandingItems,
          overdue,
          earliestDueAt: dates._min.dueAt,
          latestDueAt: dates._max.dueAt,
          recurringRules: { available: false },
        };
      });
    },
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
        const notificationStatus = await enqueueNewRequest(
          tx,
          email,
          organizationId,
          created.id,
          input.clientId,
          now,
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
            notificationStatus,
            expiresAt: new Date(now.getTime() + idempotencyWindowMs),
          },
        });
        return creationReceipt(created.id, notificationStatus);
      });
    },
  };
}
export type RequestService = ReturnType<typeof createRequestService>;
