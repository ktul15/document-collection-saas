import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ConfigurationError } from '../../config/environment.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { EmailConfig, EnabledEmail } from '../../config/email.js';
import {
  DeliveryError,
  encryptPayload,
  payloadSchema,
  requestPayloadSchema,
  type MailPayload,
} from './payload.js';

export type Lane = 'tenant' | 'account';
export type Job = {
  id: string;
  lane: Lane;
  eventType: string;
  logicalEventKey: string;
  scopeId: string;
  sourceId: string;
  state: string;
  attempts: number;
  maxAttempts: number;
  expiresAt: Date;
  claimToken: string | null;
  leaseExpiresAt: Date | null;
  payload: string | null;
  contentHash: string;
  recipientMembershipId?: string | null;
};
// Identifiers come exclusively from this closed server-side lane mapping.
const table = (lane: Lane) =>
  Prisma.raw(
    lane === 'tenant' ? 'notification_jobs' : 'account_notification_jobs',
  );
const scopeColumn = (lane: Lane) =>
  Prisma.raw(lane === 'tenant' ? 'organization_id' : 'user_id');
const sourceColumn = (lane: Lane) =>
  Prisma.raw(lane === 'tenant' ? 'source_id' : 'reset_token_id');
const projection = (lane: Lane) =>
  Prisma.sql`id, event_type AS "eventType", logical_event_key AS "logicalEventKey", ${scopeColumn(lane)} AS "scopeId", ${sourceColumn(lane)} AS "sourceId", state, attempts, max_attempts AS "maxAttempts", expires_at AS "expiresAt", claim_token AS "claimToken", lease_expires_at AS "leaseExpiresAt", payload, content_hash AS "contentHash"${lane === 'tenant' ? Prisma.sql`, recipient_membership_id AS "recipientMembershipId"` : Prisma.empty}`;
export const jobContext = (
  job: Pick<
    Job,
    | 'lane'
    | 'id'
    | 'eventType'
    | 'scopeId'
    | 'sourceId'
    | 'recipientMembershipId'
  >,
) =>
  JSON.stringify([
    job.lane,
    job.id,
    job.eventType,
    job.scopeId,
    job.sourceId,
    ...(job.eventType === 'NEW_REQUEST' ? [job.recipientMembershipId] : []),
  ]);
const enqueueSchema = z
  .object({
    scopeId: z.uuid(),
    sourceId: z.uuid(),
    eventType: z.enum(['INVITATION', 'PASSWORD_RESET', 'SYNTHETIC']),
    logicalEventKey: z.string().trim().min(1).max(160),
    expiresAt: z.date(),
    payload: payloadSchema,
    recipientMembershipId: z.null().optional(),
  })
  .strict();
const requestEnqueueSchema = enqueueSchema.extend({
  eventType: z.literal('NEW_REQUEST'),
  payload: requestPayloadSchema,
  recipientMembershipId: z.uuid(),
});
const eventEnqueueSchema = z.union([enqueueSchema, requestEnqueueSchema]);
export type TokenEnqueueInput = z.infer<typeof enqueueSchema>;
export type EnqueueInput = z.infer<typeof eventEnqueueSchema>;
async function enqueue(
  tx: Prisma.TransactionClient,
  config: EmailConfig,
  lane: Lane,
  input: EnqueueInput,
) {
  if (!config.enabled) throw new DeliveryError('EMAIL_UNAVAILABLE');
  const parsed = eventEnqueueSchema.safeParse(input);
  if (!parsed.success) throw new DeliveryError('PAYLOAD_INVALID');
  const v = parsed.data;
  if (
    (lane === 'account' && v.eventType !== 'PASSWORD_RESET') ||
    (lane === 'tenant' && v.eventType === 'PASSWORD_RESET')
  )
    throw new DeliveryError('UNSUPPORTED_EVENT');
  const id = randomUUID();
  const context = {
    lane,
    id,
    eventType: v.eventType,
    scopeId: v.scopeId,
    sourceId: v.sourceId,
    recipientMembershipId: v.recipientMembershipId ?? null,
  };
  const payload = encryptPayload(
    config,
    jobContext(context),
    v.payload,
    v.eventType,
  );
  const contentHash = createHash('sha256')
    .update(
      JSON.stringify([
        v.eventType,
        v.scopeId,
        v.sourceId,
        v.expiresAt.toISOString(),
        v.payload.recipient,
        'token' in v.payload ? v.payload.token : v.recipientMembershipId,
      ]),
    )
    .digest('hex');
  const rows = await tx.$queryRaw<
    Job[]
  >(Prisma.sql`INSERT INTO ${table(lane)} (id,${scopeColumn(lane)},${sourceColumn(lane)},${lane === 'tenant' ? Prisma.raw('invitation_id,request_id,recipient_membership_id,') : Prisma.empty}event_type,logical_event_key,expires_at,max_attempts,payload,content_hash)
    VALUES (${id}::uuid,${v.scopeId}::uuid,${v.sourceId}::uuid,${lane === 'tenant' ? Prisma.sql`${v.eventType === 'INVITATION' ? v.sourceId : null}::uuid,${v.eventType === 'NEW_REQUEST' ? v.sourceId : null}::uuid,${v.recipientMembershipId ?? null}::uuid,` : Prisma.empty}${v.eventType},${v.logicalEventKey},${v.expiresAt.toISOString()}::timestamptz,${config.maxAttempts},${payload},${contentHash})
    ON CONFLICT DO NOTHING RETURNING ${projection(lane)}`);
  if (rows[0]) return rows[0].id;
  const existing = await tx.$queryRaw<Job[]>(
    Prisma.sql`SELECT ${projection(lane)} FROM ${table(lane)} WHERE logical_event_key=${v.logicalEventKey} ${lane === 'tenant' ? Prisma.sql`AND organization_id=${v.scopeId}::uuid` : Prisma.empty}`,
  );
  if (!existing[0] || existing[0].contentHash !== contentHash)
    throw new DeliveryError('EVENT_CONFLICT');
  return existing[0].id;
}
export const enqueueTenantNotification = (
  tx: Prisma.TransactionClient,
  config: EmailConfig,
  input: EnqueueInput,
) => enqueue(tx, config, 'tenant', input);
export const enqueueAccountReset = (
  tx: Prisma.TransactionClient,
  config: EmailConfig,
  input: EnqueueInput,
) => enqueue(tx, config, 'account', input);

export async function claimJob(
  tx: Prisma.TransactionClient,
  lane: Lane,
  config: EnabledEmail,
): Promise<Job | undefined> {
  const token = randomUUID();
  const rows = await tx.$queryRaw<Job[]>(Prisma.sql`WITH due AS (
    SELECT id FROM ${table(lane)} WHERE state='PENDING' AND scheduled_at<=clock_timestamp() AND expires_at>clock_timestamp() AND attempts<max_attempts
    ORDER BY scheduled_at,id FOR UPDATE SKIP LOCKED LIMIT 1)
    UPDATE ${table(lane)} j SET state='PROCESSING', attempts=j.attempts+1, claim_token=${token}::uuid,
    lease_expires_at=clock_timestamp()+${config.leaseMs}*interval '1 millisecond', updated_at=clock_timestamp()
    FROM due WHERE j.id=due.id RETURNING ${Prisma.raw('j.id')}, j.event_type AS "eventType",j.logical_event_key AS "logicalEventKey",j.${scopeColumn(lane)} AS "scopeId",j.${sourceColumn(lane)} AS "sourceId",j.state,j.attempts,j.max_attempts AS "maxAttempts",j.expires_at AS "expiresAt",j.claim_token AS "claimToken",j.lease_expires_at AS "leaseExpiresAt",j.payload,j.content_hash AS "contentHash"${lane === 'tenant' ? Prisma.sql`, j.recipient_membership_id AS "recipientMembershipId"` : Prisma.empty}`);
  return rows[0] ? { ...rows[0], lane } : undefined;
}
export async function ownsClaim(tx: Prisma.TransactionClient, job: Job) {
  const rows = await tx.$queryRaw<{ id: string }[]>(
    Prisma.sql`SELECT id FROM ${table(job.lane)} WHERE id=${job.id}::uuid AND state='PROCESSING' AND claim_token=${job.claimToken}::uuid AND lease_expires_at>clock_timestamp() AND expires_at>clock_timestamp()`,
  );
  return rows.length === 1;
}
export type Outcome = 'SENT' | 'SKIPPED' | 'FAILED' | 'EXPIRED' | 'PENDING';
export async function finishJob(
  tx: Prisma.TransactionClient,
  job: Job,
  outcome: Outcome,
  errorCode: string | null = null,
  delayMs = 0,
) {
  const rows = await tx.$queryRaw<
    { id: string }[]
  >(Prisma.sql`UPDATE ${table(job.lane)} SET
    state=CASE WHEN expires_at<=clock_timestamp() THEN 'EXPIRED' WHEN ${outcome}='PENDING' AND attempts>=max_attempts THEN 'FAILED' ELSE ${outcome} END,
    last_error_code=CASE WHEN ${outcome}='PENDING' AND attempts>=max_attempts THEN 'ATTEMPTS_EXHAUSTED' ELSE ${errorCode} END,
    scheduled_at=clock_timestamp()+${delayMs}*interval '1 millisecond',
    payload=CASE WHEN ${outcome}='PENDING' AND attempts<max_attempts AND expires_at>clock_timestamp() THEN payload ELSE NULL END,
    finished_at=CASE WHEN ${outcome}='PENDING' AND attempts<max_attempts AND expires_at>clock_timestamp() THEN NULL ELSE clock_timestamp() END,
    claim_token=NULL,lease_expires_at=NULL,updated_at=clock_timestamp()
    WHERE id=${job.id}::uuid AND state='PROCESSING' AND claim_token=${job.claimToken}::uuid AND lease_expires_at>clock_timestamp() RETURNING id`);
  return rows.length === 1;
}
export async function recoverJobs(tx: Prisma.TransactionClient, lane: Lane) {
  return tx.$executeRaw(Prisma.sql`WITH stale AS (
    SELECT id FROM ${table(lane)} WHERE (state='PENDING' AND expires_at<=clock_timestamp()) OR (state='PROCESSING' AND lease_expires_at<=clock_timestamp())
    ORDER BY expires_at,id FOR UPDATE SKIP LOCKED LIMIT 100)
    UPDATE ${table(lane)} j SET
    state=CASE WHEN j.expires_at<=clock_timestamp() THEN 'EXPIRED' WHEN j.attempts>=j.max_attempts THEN 'FAILED' ELSE 'PENDING' END,
    payload=CASE WHEN j.expires_at<=clock_timestamp() OR j.attempts>=j.max_attempts THEN NULL ELSE j.payload END,
    finished_at=CASE WHEN j.expires_at<=clock_timestamp() OR j.attempts>=j.max_attempts THEN clock_timestamp() ELSE NULL END,
    last_error_code=CASE WHEN j.attempts>=j.max_attempts THEN 'ATTEMPTS_EXHAUSTED' ELSE 'LEASE_EXPIRED' END,
    claim_token=NULL,lease_expires_at=NULL,scheduled_at=clock_timestamp()+interval '5 seconds',updated_at=clock_timestamp()
    FROM stale WHERE j.id=stale.id`);
}
// Internal operational projection only. Account rows never enter tenant query paths.
export async function queueSummary(tx: Prisma.TransactionClient, lane: Lane) {
  return tx.$queryRaw<
    { state: string; count: number; oldestDue: Date | null }[]
  >(
    Prisma.sql`SELECT state,count(*)::int AS count,min(scheduled_at) FILTER(WHERE state='PENDING') AS "oldestDue" FROM ${table(lane)} GROUP BY state`,
  );
}
export async function tenantJobStatus(
  tx: Prisma.TransactionClient,
  organizationId: string,
  id: string,
) {
  return tx.$queryRaw(
    Prisma.sql`SELECT id,event_type AS "eventType",state,attempts,scheduled_at AS "scheduledAt",finished_at AS "finishedAt",last_error_code AS "lastErrorCode" FROM notification_jobs WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid`,
  );
}
export type EligibilityHandler = (
  tx: Prisma.TransactionClient,
  job: Job,
  payload: MailPayload,
) => Promise<boolean>;

// Check retained decryption keys before the worker starts claiming live work.
export async function assertPayloadKeys(
  tx: Prisma.TransactionClient,
  config: EnabledEmail,
) {
  const keys = await tx.$queryRaw<{ keyId: string | null }[]>(Prisma.sql`
    SELECT DISTINCT payload::jsonb->>'keyId' AS "keyId" FROM notification_jobs
      WHERE state IN ('PENDING','PROCESSING') AND expires_at>clock_timestamp() AND payload IS JSON OBJECT
    UNION SELECT DISTINCT payload::jsonb->>'keyId' AS "keyId" FROM account_notification_jobs
      WHERE state IN ('PENDING','PROCESSING') AND expires_at>clock_timestamp() AND payload IS JSON OBJECT`);
  if (
    keys.some(
      ({ keyId }) => keyId !== null && !Object.hasOwn(config.keys, keyId),
    )
  )
    throw new ConfigurationError(['EMAIL_PAYLOAD_KEYS']);
}
