import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import pg from 'pg';
import type { RuntimeConfig } from '../../config/environment.js';
import type { Logger } from '../../runtime/logger.js';

export interface Database {
  check(this: void): Promise<void>;
  close(this: void): Promise<void>;
}

export interface Persistence extends Database {
  readonly client: PrismaClient;
}

export function createDatabase(
  config: RuntimeConfig,
  logger: Logger,
): Persistence {
  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: 2,
    connectionTimeoutMillis: config.dbConnectTimeoutMs,
    query_timeout: config.dbQueryTimeoutMs,
    statement_timeout: config.dbQueryTimeoutMs,
    idleTimeoutMillis: 10000,
    application_name: 'document_collection_foundation',
    // The pinned Prisma pg adapter serializes datetimes without an offset.
    // UTC makes parameter binding and timestamptz decoding independent of server timezone.
    options: '-c timezone=UTC',
  });
  pool.on('error', () => logger('error', 'database.pool_error'));
  const client = new PrismaClient({
    adapter: new PrismaPg(pool, {
      disposeExternalPool: false,
      onConnectionError: () => logger('error', 'database.pool_error'),
    }),
    errorFormat: 'minimal',
    log: [],
  });
  let closing = false;
  let pending: Promise<void> | undefined;
  let ended: Promise<void> | undefined;
  return {
    client,
    check() {
      if (closing) return Promise.reject(new Error('Database is closing.'));
      // Collapse concurrent readiness calls into one bounded pool query.
      pending ??= pool
        .query('SELECT 1')
        .then(() => undefined)
        .finally(() => {
          pending = undefined;
        });
      return pending;
    },
    close() {
      closing = true;
      ended ??= (async () => {
        try {
          await client.$disconnect();
        } finally {
          await pool.end();
        }
      })();
      return ended;
    },
  };
}
