import { z } from 'zod';
const count = z.number().int().nonnegative();
export const dashboardKey = (root: string) => ['dashboard', root] as const;
export const dashboardSchema = z.object({
  asOf: z.iso.datetime(),
  counts: z.object({
    open: count,
    overdue: count,
    completed: count,
    pendingReview: count,
  }),
  upcoming: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      dueAt: z.iso.datetime(),
      client: z.object({ id: z.uuid(), businessName: z.string() }),
    }),
  ),
  clients: z.object({
    items: z.array(
      z.object({
        id: z.uuid(),
        businessName: z.string(),
        archivedAt: z.iso.datetime().nullable(),
        overdue: count,
        progress: z.object({ approved: count, total: count }),
      }),
    ),
    total: count,
    limit: z.number().int().positive(),
    offset: count,
  }),
  recentActivity: z.array(
    z.object({
      id: z.uuid(),
      entityId: z.uuid(),
      requestTitle: z.string(),
      occurredAt: z.iso.datetime(),
      action: z.enum([
        'request.created',
        'request.updated',
        'request.cancelled',
      ]),
    }),
  ),
});
