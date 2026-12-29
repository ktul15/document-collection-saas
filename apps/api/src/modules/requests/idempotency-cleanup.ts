import type { PrismaClient } from '../../generated/prisma/client.js';
import type { Logger } from '../../runtime/logger.js';

export async function cleanupIdempotency(db: PrismaClient, limit = 100) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
    throw new Error('Invalid cleanup limit.');
  // One indexed batch, safe across workers and transactional expired-key replacement.
  return db.$executeRaw`WITH expired AS (
    SELECT id FROM idempotency_records WHERE expires_at <= statement_timestamp()
    ORDER BY expires_at, id LIMIT ${limit} FOR UPDATE SKIP LOCKED
  ) DELETE FROM idempotency_records records USING expired WHERE records.id = expired.id`;
}
export function createIdempotencyCleanup(db: PrismaClient, logger: Logger) {
  let stopping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: Promise<void> | undefined;
  async function poll() {
    try {
      await cleanupIdempotency(db);
    } catch {
      logger('error', 'idempotency.cleanup_failed');
    }
  }
  function tick() {
    if (stopping) return;
    active = poll().finally(() => {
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
