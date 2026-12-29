import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { uuidSchema } from '../orgs/org-schema.js';

const integer = (fallback: number, min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().min(min).max(max))
    .default(fallback);
export const requestPageSchema = z
  .object({
    limit: integer(20, 1, 100),
    offset: integer(0, 0, 1000000),
  })
  .strict();
const timestamp = z.iso.datetime({ offset: true }).refine((value) => {
  const year = new Date(value).getUTCFullYear();
  return Number(value.slice(0, 4)) >= 1 && year >= 1 && year <= 9999;
});
export const requestsQuerySchema = requestPageSchema
  .extend({
    search: z
      .string()
      .trim()
      .max(160)
      .refine((v) => !v.includes('\0'))
      .default(''),
    status: z.enum(['OPEN', 'COMPLETED', 'CANCELLED', 'all']).default('all'),
    clientId: uuidSchema.optional(),
    dueFrom: timestamp.optional(),
    dueTo: timestamp.optional(),
  })
  .refine(
    (v) => !v.dueFrom || !v.dueTo || new Date(v.dueFrom) <= new Date(v.dueTo),
  );
export type RequestsQuery = z.infer<typeof requestsQuerySchema>;
export type RequestPage = z.infer<typeof requestPageSchema>;
export function requestsWhere(
  organizationId: string,
  query: RequestsQuery,
): Prisma.RequestWhereInput {
  const search = query.search.replace(/[\\%_]/g, '\\$&');
  return {
    organizationId,
    ...(query.status === 'all' ? {} : { state: query.status }),
    ...(query.clientId ? { clientId: query.clientId } : {}),
    ...(query.dueFrom || query.dueTo
      ? {
          dueAt: {
            ...(query.dueFrom ? { gte: new Date(query.dueFrom) } : {}),
            ...(query.dueTo ? { lte: new Date(query.dueTo) } : {}),
          },
        }
      : {}),
    ...(search
      ? {
          OR: [
            { title: { contains: search, mode: 'insensitive' } },
            { periodLabel: { contains: search, mode: 'insensitive' } },
            {
              client: {
                businessName: { contains: search, mode: 'insensitive' },
              },
            },
          ],
        }
      : {}),
  };
}
export const requestSummarySelect = {
  id: true,
  clientId: true,
  title: true,
  periodLabel: true,
  state: true,
  revision: true,
  dueAt: true,
  dueDateTimezone: true,
  createdAt: true,
  client: { select: { id: true, businessName: true } },
  _count: { select: { items: true } },
} satisfies Prisma.RequestSelect;
export function isOverdue(request: { state: string; dueAt: Date }, now: Date) {
  return request.state === 'OPEN' && now > request.dueAt;
}
export async function requestSummaries(
  tx: Prisma.TransactionClient,
  organizationId: string,
  query: RequestsQuery,
  now: Date,
) {
  const where = requestsWhere(organizationId, query);
  const total = await tx.request.count({ where });
  const rows = await tx.request.findMany({
    where,
    select: requestSummarySelect,
    orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
    take: query.limit,
    skip: query.offset,
  });
  const approved = await tx.requestItem.groupBy({
    by: ['requestId'],
    where: {
      organizationId,
      requestId: { in: rows.map((r) => r.id) },
      status: 'APPROVED',
    },
    _count: { _all: true },
  });
  const counts = new Map(approved.map((r) => [r.requestId, r._count._all]));
  return {
    items: rows.map(({ _count, ...row }) => ({
      ...row,
      progress: { approved: counts.get(row.id) ?? 0, total: _count.items },
      overdue: isOverdue(row, now),
    })),
    total,
    limit: query.limit,
    offset: query.offset,
  };
}
