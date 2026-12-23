import pg from 'pg';
import type { RuntimeConfig } from '../../config/environment.js';
import type { Logger } from '../../runtime/logger.js';

export interface Database {
  check(this: void): Promise<void>;
  close(this: void): Promise<void>;
}

export function createDatabase(
  config: RuntimeConfig,
  logger: Logger,
): Database {
  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: 2,
    connectionTimeoutMillis: config.dbConnectTimeoutMs,
    query_timeout: config.dbQueryTimeoutMs,
    statement_timeout: config.dbQueryTimeoutMs,
    idleTimeoutMillis: 10000,
    application_name: 'document_collection_foundation',
    options: '',
  });
  pool.on('error', () => logger('error', 'database.pool_error'));
  let closing = false;
  let pending: Promise<void> | undefined;
  let ended: Promise<void> | undefined;
  return {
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
      ended ??= pool.end();
      return ended;
    },
  };
}
