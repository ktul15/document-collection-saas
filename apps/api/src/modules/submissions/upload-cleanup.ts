import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { Logger } from '../../runtime/logger.js';
import type { UploadStorage } from './upload-service.js';
import { finishCleanup } from './submission-store.js';
import { validateStorageKey } from '../../infrastructure/storage/object-storage.js';

/** Retry forever, retaining reserved bytes; cap delay at one hour. */
export function cleanupRetryDelay(attempt: number) {
  return Math.min(3600000, 60000 * 2 ** Math.min(6, Math.max(0, attempt - 1)));
}

/** Operator-only aggregate; never project object keys or client metadata. */
export async function uploadCleanupSummary(db: PrismaClient) {
  const rows = await db.$queryRaw<
    {
      state: string;
      count: bigint;
      reserved_bytes: bigint;
      due: bigint;
      retried: bigint;
    }[]
  >`SELECT state::text, count(*) AS count,
      COALESCE(sum(reserved_bytes), 0)::bigint AS reserved_bytes,
      count(*) FILTER (WHERE
        (state='CLEANUP_PENDING' AND next_attempt_at<=clock_timestamp()) OR
        (state='UPLOADING' AND expires_at<=clock_timestamp()) OR
        (state='CLEANING' AND lease_expires_at<=clock_timestamp())) AS due,
      count(*) FILTER (WHERE attempts>0) AS retried
    FROM upload_intents WHERE state IN ('UPLOADING','CLEANUP_PENDING','CLEANING','FAILED')
    GROUP BY state ORDER BY state`;
  return rows.map((row) => ({
    state: row.state,
    count: row.count.toString(),
    reservedBytes: row.reserved_bytes.toString(),
    due: row.due.toString(),
    retried: row.retried.toString(),
  }));
}

/** One bounded claim per transaction; storage IO runs after commit. Expired upload
 * leases are ten minutes, longer than receive + storage deadlines combined.
 */
export async function cleanupUploads(
  db: PrismaClient,
  storage: Pick<UploadStorage, 'retire'>,
  limit = 20,
  stopping: () => boolean = () => false,
  logger?: Logger,
) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new RangeError('Invalid cleanup batch.');
  let processed = 0;
  for (; processed < limit && !stopping(); processed++) {
    const claimed = await db.$transaction(async (tx) => {
      if (stopping()) return;
      const rows = await tx.$queryRaw<
        {
          id: string;
          organization_id: string;
          storage_key: string;
          state: string;
          attempts: number;
        }[]
      >`
        SELECT id, organization_id, storage_key, state, attempts FROM upload_intents AS intent
        WHERE NOT EXISTS (SELECT 1 FROM submissions WHERE upload_intent_id=intent.id) AND ((state='CLEANUP_PENDING' AND next_attempt_at<=clock_timestamp()) OR
          (state='UPLOADING' AND expires_at<=clock_timestamp()) OR
          (state='CLEANING' AND lease_expires_at<=clock_timestamp()))
        ORDER BY next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`;
      const row = rows[0];
      if (!row || stopping()) return;
      // The trigger independently forbids cleanup of any referenced intent.
      if (
        await tx.submission.findFirst({
          where: {
            organizationId: row.organization_id,
            uploadIntentId: row.id,
          },
          select: { id: true },
        })
      )
        return;
      if (row.state === 'UPLOADING')
        await tx.uploadIntent.update({
          where: { id: row.id, organizationId: row.organization_id },
          data: {
            state: 'CLEANUP_PENDING',
            claimToken: null,
            leaseExpiresAt: null,
          },
        });
      const [clock] = await tx.$queryRaw<
        { now: Date }[]
      >`SELECT clock_timestamp() AS now`;
      const claimToken = randomUUID();
      await tx.uploadIntent.update({
        where: { id: row.id, organizationId: row.organization_id },
        data: {
          state: 'CLEANING',
          claimToken,
          leaseExpiresAt: new Date(clock!.now.getTime() + 180000),
          attempts: { increment: 1 },
        },
      });
      return {
        id: row.id,
        organizationId: row.organization_id,
        claimToken,
        key: row.storage_key,
        retryDelayMs: cleanupRetryDelay(row.attempts + 1),
      };
    });
    if (!claimed) break;
    let deleted = false;
    try {
      validateStorageKey(claimed.key);
      await storage.retire(claimed.key);
      deleted = true;
    } catch {
      logger?.('error', 'upload.cleanup_failed');
      // Retry durably, never discard the key or release its reserved bytes.
    }
    await db.$transaction(async (tx) => {
      const [clock] = await tx.$queryRaw<
        { now: Date }[]
      >`SELECT clock_timestamp() AS now`;
      return finishCleanup(
        tx,
        claimed,
        deleted
          ? { state: 'DELETED' }
          : {
              state: 'CLEANUP_PENDING',
              nextAttemptAt: new Date(
                clock!.now.getTime() + claimed.retryDelayMs,
              ),
            },
      );
    });
  }
  return processed;
}
export function createUploadCleanup(
  db: PrismaClient,
  storage: Pick<UploadStorage, 'retire'>,
  logger: Logger,
) {
  let stopping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: Promise<void> | undefined;
  function tick() {
    if (stopping) return;
    active = cleanupUploads(db, storage, 20, () => stopping, logger)
      .then(() => undefined)
      .catch(() => {
        logger('error', 'upload.cleanup_failed');
      })
      .finally(() => {
        active = undefined;
        if (!stopping) timer = setTimeout(tick, 60000);
      });
  }
  return {
    start() {
      if (!stopping && !active && !timer) tick();
    },
    async stop() {
      stopping = true;
      clearTimeout(timer);
      await active;
    },
    forceClose() {
      stopping = true;
      clearTimeout(timer);
    },
  };
}
