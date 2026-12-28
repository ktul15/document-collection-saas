import type { Prisma } from '../../generated/prisma/client.js';
import { parseAuditEvent } from './audit-events.js';
import type { AuditQuery } from './audit-query.js';

export async function readAuditPage(
  tx: Prisma.TransactionClient,
  organizationId: string,
  query: AuditQuery,
) {
  const where = {
    organizationId,
    ...(query.action ? { action: query.action } : {}),
    ...(query.entityType ? { entityType: query.entityType } : {}),
    occurredAt: {
      ...(query.from ? { gte: new Date(query.from) } : {}),
      ...(query.to ? { lte: new Date(query.to) } : {}),
    },
  };
  const total = await tx.auditEvent.count({ where });
  const rows = await tx.auditEvent.findMany({
    where,
    select: {
      id: true,
      organizationId: true,
      occurredAt: true,
      actorType: true,
      actorId: true,
      action: true,
      entityType: true,
      entityId: true,
      metadata: true,
    },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    take: query.limit,
    skip: query.offset,
  });
  const items = rows.map((row) => {
    let metadata: Record<string, unknown> = {};
    try {
      metadata = parseAuditEvent({
        organizationId,
        actorType: row.actorType,
        actorId: row.actorId,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        metadata: row.metadata,
      }).metadata;
    } catch {
      // Historical/unrecognized metadata fails closed; never serialize raw JSON.
    }
    return {
      id: row.id,
      occurredAt: row.occurredAt,
      actorType: row.actorType,
      actorId: row.actorId,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      metadata,
    };
  });
  return { items, total, limit: query.limit, offset: query.offset };
}
