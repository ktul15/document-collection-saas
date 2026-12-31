import { z } from 'zod';
import type { Prisma, RequestState } from '../../generated/prisma/client.js';
import { HttpError } from '../../middleware/errors.js';
import {
  isOverdue,
  requestPageSchema,
  requestsQuerySchema,
} from './request-query.js';

export const clientRequestsQuerySchema = requestPageSchema.extend({
  search: requestsQuerySchema.shape.search,
  status: requestsQuerySchema.shape.status,
});
export type ClientRequestsQuery = z.infer<typeof clientRequestsQuerySchema>;
export type ClientRequestScope = { organizationId: string; clientId: string };
export type ClientProgress = {
  total: number;
  approved: number;
  outstanding: number;
  pendingReview: number;
  correctionNeeded: number;
};
export type ClientRequestSummary = {
  id: string;
  title: string;
  periodLabel: string;
  state: RequestState;
  dueAt: Date;
  dueDateTimezone: string;
  overdue: boolean;
  progress: ClientProgress;
};
export type ClientRequestDetail = ClientRequestSummary & {
  instructions: string | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  items: {
    id: string;
    label: string;
    instructions: string | null;
    order: number;
    status: 'MISSING' | 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
    feedback: string | null;
  }[];
};
export type ClientHomeSummary = {
  asOf: Date;
  counts: {
    open: number;
    completed: number;
    cancelled: number;
    overdue: number;
    outstanding: number;
    pendingReview: number;
    correctionNeeded: number;
  };
  earliestDueAt: Date | null;
  latestDueAt: Date | null;
};

const summarySelect = {
  id: true,
  title: true,
  periodLabel: true,
  state: true,
  dueAt: true,
  dueDateTimezone: true,
} satisfies Prisma.RequestSelect;

function progress(
  rows: { status: string; _count: { _all: number } }[],
): ClientProgress {
  const count = (status: string) =>
    rows.reduce((sum, r) => sum + (r.status === status ? r._count._all : 0), 0);
  return {
    total: rows.reduce((sum, r) => sum + r._count._all, 0),
    approved: count('APPROVED'),
    outstanding: count('MISSING') + count('REJECTED'),
    pendingReview: count('PENDING_REVIEW'),
    correctionNeeded: count('REJECTED'),
  };
}

export async function readClientRequests(
  tx: Prisma.TransactionClient,
  scope: ClientRequestScope,
  query: ClientRequestsQuery,
  now: Date,
): Promise<{
  items: ClientRequestSummary[];
  total: number;
  limit: number;
  offset: number;
}> {
  const search = query.search.replace(/[\\%_]/g, '\\$&');
  const where: Prisma.RequestWhereInput = {
    ...scope,
    ...(query.status === 'all' ? {} : { state: query.status }),
    ...(search
      ? {
          OR: [
            { title: { contains: search, mode: 'insensitive' } },
            { periodLabel: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const total = await tx.request.count({ where });
  const rows = await tx.request.findMany({
    where,
    select: summarySelect,
    orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
    take: query.limit,
    skip: query.offset,
  });
  const groups = await tx.requestItem.groupBy({
    by: ['requestId', 'status'],
    where: {
      organizationId: scope.organizationId,
      request: scope,
      requestId: { in: rows.map((r) => r.id) },
    },
    _count: { _all: true },
  });
  return {
    items: rows.map((row) => ({
      ...row,
      overdue: isOverdue(row, now),
      progress: progress(groups.filter((g) => g.requestId === row.id)),
    })),
    total,
    limit: query.limit,
    offset: query.offset,
  };
}

export async function readClientRequest(
  tx: Prisma.TransactionClient,
  scope: ClientRequestScope,
  id: string,
  now: Date,
): Promise<{ request: ClientRequestDetail }> {
  const row = await tx.request.findFirst({
    where: { ...scope, id },
    select: {
      ...summarySelect,
      instructions: true,
      completedAt: true,
      cancelledAt: true,
      items: {
        where: { organizationId: scope.organizationId, request: scope },
        select: {
          id: true,
          label: true,
          instructions: true,
          order: true,
          status: true,
          currentSubmission: {
            select: { status: true, rejectionReason: true },
          },
        },
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
      },
    },
  });
  if (!row) throw new HttpError('NOT_FOUND');
  return {
    request: {
      ...row,
      overdue: isOverdue(row, now),
      progress: progress(
        row.items.map((i) => ({ status: i.status, _count: { _all: 1 } })),
      ),
      items: row.items.map(({ currentSubmission, ...item }) => ({
        ...item,
        feedback:
          item.status === 'REJECTED' && currentSubmission?.status === 'REJECTED'
            ? currentSubmission.rejectionReason
            : null,
      })),
    },
  };
}

export async function readClientHome(
  tx: Prisma.TransactionClient,
  scope: ClientRequestScope,
  now: Date,
): Promise<ClientHomeSummary> {
  const open = { ...scope, state: 'OPEN' as const };
  const states = await tx.request.groupBy({
    by: ['state'],
    where: scope,
    _count: { _all: true },
  });
  const groups = await tx.requestItem.groupBy({
    by: ['status'],
    where: { organizationId: scope.organizationId, request: open },
    _count: { _all: true },
  });
  const dates = await tx.request.aggregate({
    where: open,
    _min: { dueAt: true },
    _max: { dueAt: true },
  });
  const overdue = await tx.request.count({
    where: { ...open, dueAt: { lt: now } },
  });
  const count = (state: string) =>
    states.find((s) => s.state === state)?._count._all ?? 0;
  const items = progress(groups);
  return {
    asOf: now,
    counts: {
      open: count('OPEN'),
      completed: count('COMPLETED'),
      cancelled: count('CANCELLED'),
      overdue,
      outstanding: items.outstanding,
      pendingReview: items.pendingReview,
      correctionNeeded: items.correctionNeeded,
    },
    earliestDueAt: dates._min.dueAt,
    latestDueAt: dates._max.dueAt,
  };
}
