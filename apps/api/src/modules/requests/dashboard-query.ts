import { Prisma } from '../../generated/prisma/client.js';
import type { RequestPage } from './request-query.js';

// Called inside the request service's authorized RepeatableRead transaction.
export async function readDashboard(
  tx: Prisma.TransactionClient,
  organizationId: string,
  page: RequestPage,
  now: Date,
) {
  const openWhere = { organizationId, state: 'OPEN' as const };
  const open = await tx.request.count({ where: openWhere });
  const overdue = await tx.request.count({
    where: { ...openWhere, dueAt: { lt: now } },
  });
  const completed = await tx.request.count({
    where: { organizationId, state: 'COMPLETED' },
  });
  const pendingReview = await tx.requestItem.count({
    where: {
      organizationId,
      status: 'PENDING_REVIEW',
      request: openWhere,
    },
  });
  const upcoming = await tx.request.findMany({
    where: { ...openWhere, dueAt: { gte: now } },
    select: {
      id: true,
      title: true,
      dueAt: true,
      client: { select: { id: true, businessName: true } },
    },
    orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
    take: 10,
  });
  const total = await tx.client.count({ where: { organizationId } });
  const clients = await tx.client.findMany({
    where: { organizationId },
    select: { id: true, businessName: true, archivedAt: true },
    orderBy: [{ businessName: 'asc' }, { id: 'asc' }],
    take: page.limit,
    skip: page.offset,
  });
  // Aggregate only the bounded client page; never load every request/item.
  const progress = clients.length
    ? await tx.$queryRaw<
        { clientId: string; approved: bigint; total: bigint; overdue: bigint }[]
      >(Prisma.sql`
        SELECT r.client_id AS "clientId", count(*) AS total,
          count(*) FILTER (WHERE i.status = 'APPROVED') AS approved,
          count(DISTINCT r.id) FILTER (WHERE r.state = 'OPEN' AND r.due_at < ${now}) AS overdue
        FROM requests r
        JOIN request_items i ON i.organization_id = r.organization_id
          AND i.request_id = r.id
        WHERE r.organization_id = ${organizationId}::uuid
          AND i.organization_id = ${organizationId}::uuid
          AND r.state <> 'CANCELLED'
          AND r.client_id IN (${Prisma.join(clients.map((c) => Prisma.sql`${c.id}::uuid`))})
        GROUP BY r.client_id
      `)
    : [];
  const counts = new Map(progress.map((r) => [r.clientId, r]));
  // Request activity only: never expose the owner-only audit feed or metadata.
  const recentActivity = await tx.$queryRaw<
    {
      id: string;
      entityId: string;
      requestTitle: string;
      action: string;
      occurredAt: Date;
    }[]
  >(Prisma.sql`
    SELECT a.id, a.entity_id AS "entityId", r.title AS "requestTitle",
      a.action, a.occurred_at AS "occurredAt"
    FROM audit_events a
    JOIN requests r ON r.id = a.entity_id
      AND r.organization_id = a.organization_id
    WHERE a.organization_id = ${organizationId}::uuid
      AND r.organization_id = ${organizationId}::uuid
      AND a.entity_type = 'REQUEST'
      AND a.action IN ('request.created', 'request.updated', 'request.cancelled')
    ORDER BY a.occurred_at DESC, a.id DESC
    LIMIT 10
  `);
  return {
    asOf: now,
    counts: { open, overdue, completed, pendingReview },
    upcoming,
    clients: {
      items: clients.map((client) => ({
        ...client,
        overdue: Number(counts.get(client.id)?.overdue ?? 0),
        progress: {
          approved: Number(counts.get(client.id)?.approved ?? 0),
          total: Number(counts.get(client.id)?.total ?? 0),
        },
      })),
      total,
      ...page,
    },
    recentActivity,
  };
}
