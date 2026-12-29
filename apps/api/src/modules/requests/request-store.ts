import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { HttpError } from '../../middleware/errors.js';
import type { CreateRequestInput } from './request-schema.js';

export const manualRequestOperation = 'request.create';
export const idempotencyWindowMs = 24 * 60 * 60 * 1000;
const notificationStatusSchema = z.enum([
  'QUEUED',
  'NO_RECIPIENT',
  'EMAIL_UNAVAILABLE',
]);
export type NotificationStatus = z.infer<typeof notificationStatusSchema>;
export function creationReceipt(id: string, status: string) {
  return {
    request: { id },
    notification: { status: notificationStatusSchema.parse(status) },
  };
}
export async function idempotencyResult(
  tx: Prisma.TransactionClient,
  organizationId: string,
  key: string,
  fingerprint: string,
  now: Date,
) {
  // Organization lock serializes producers, including when the key has no row yet.
  // Cleanup only locks idempotency rows and never acquires organization locks.
  await tx.$queryRaw`SELECT id FROM idempotency_records
    WHERE organization_id = ${organizationId}::uuid AND operation = ${manualRequestOperation} AND key = ${key}
    FOR UPDATE`;
  const prior = await tx.idempotencyRecord.findUnique({
    where: {
      organizationId_operation_key: {
        organizationId,
        operation: manualRequestOperation,
        key,
      },
    },
  });
  if (!prior) return;
  if (prior.expiresAt <= now) {
    await tx.idempotencyRecord.delete({ where: { id: prior.id } });
    return;
  }
  if (prior.fingerprint !== fingerprint)
    throw new HttpError('IDEMPOTENCY_CONFLICT');
  return creationReceipt(prior.resultRequestId, prior.notificationStatus);
}
export async function requestDeadline(
  tx: Prisma.TransactionClient,
  date: string,
  timezone: string,
) {
  // Enumerate the offsets around the boundary rather than accepting PostgreSQL's
  // preferred occurrence of an ambiguous midnight. Validate each actual boundary,
  // including midnight gaps, and choose the final instant belonging to this date.
  const [result] = await tx.$queryRaw<{ dueAt: Date | null }[]>`
    WITH boundary AS (
      SELECT (${date}::date + 1)::timestamp AS local_midnight
    ), offsets AS (
      SELECT DISTINCT (probe AT TIME ZONE ${timezone}) - (probe AT TIME ZONE 'UTC') AS utc_offset
      FROM boundary, LATERAL generate_series(
        (local_midnight AT TIME ZONE 'UTC') - interval '48 hours',
        (local_midnight AT TIME ZONE 'UTC') + interval '48 hours',
        interval '1 hour'
      ) AS probe
    ), candidates AS (
      SELECT ((local_midnight - utc_offset) AT TIME ZONE 'UTC') - interval '1 millisecond' AS instant
      FROM boundary, offsets
    ) SELECT max(instant) AS "dueAt" FROM candidates
      WHERE (instant AT TIME ZONE ${timezone})::date = ${date}::date
        AND ((instant + interval '1 millisecond') AT TIME ZONE ${timezone})::date > ${date}::date`;
  // Some timezone history skips a whole calendar date; such dates have no end instant.
  if (!result?.dueAt) throw new HttpError('VALIDATION_ERROR');
  return result.dueAt;
}
export async function insertRequest(
  tx: Prisma.TransactionClient,
  organizationId: string,
  input: CreateRequestInput,
  timezone: string,
  items: readonly {
    label: string;
    instructions: string | null;
    order: number;
  }[],
) {
  const dueAt = await requestDeadline(tx, input.dueDate, timezone);
  const created = await tx.request.create({
    data: {
      organizationId,
      clientId: input.clientId,
      templateId: input.templateId,
      title: input.title,
      periodLabel: input.periodLabel,
      instructions: input.instructions,
      dueAt,
      dueDateTimezone: timezone,
    },
    select: { id: true },
  });
  await tx.requestItem.createMany({
    data: items.map((item) => ({
      organizationId,
      requestId: created.id,
      label: item.label,
      instructions: item.instructions,
      order: item.order,
    })),
  });
  return created;
}

// Future upload/review writers must use User -> Organization -> Request -> Item
// and read state/revisions only after acquiring the request lock.
export const requestMutationSelect = {
  id: true,
  state: true,
  revision: true,
  dueAt: true,
  dueDateTimezone: true,
  instructions: true,
  cancelledAt: true,
  cancellationReason: true,
  completedAt: true,
} satisfies Prisma.RequestSelect;
export async function lockRequest(
  tx: Prisma.TransactionClient,
  organizationId: string,
  id: string,
) {
  await tx.$queryRaw`SELECT id FROM requests WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid FOR UPDATE`;
  const request = await tx.request.findFirst({
    where: { organizationId, id },
    select: requestMutationSelect,
  });
  if (!request) throw new HttpError('NOT_FOUND');
  return request;
}
