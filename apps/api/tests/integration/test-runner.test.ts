import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { openTestPersistence } from '../support/postgres.js';
import type { createDatabase } from '../../src/infrastructure/database/connection.js';
let database: ReturnType<typeof createDatabase>;
const cli = fileURLToPath(
  new URL('../../../../infra/postgres/prisma.js', import.meta.url),
);
beforeAll(async () => {
  database = (await openTestPersistence()).persistence;
});
afterAll(async () => {
  await database?.close();
});
function attempt(environment: Record<string, string | undefined> = {}) {
  const result = spawnSync(process.execPath, [cli, 'integration'], {
    env: { ...process.env, ...environment },
    encoding: 'utf8',
    timeout: 10000,
    maxBuffer: 512 * 1024,
  });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(1);
  return result.stdout + result.stderr;
}
it('refuses a competing integration run without replacing migration history', async () => {
  const before = await database.client
    .$queryRaw`SELECT migration_name,checksum,finished_at FROM _prisma_migrations ORDER BY migration_name`;
  expect(attempt()).toContain('Another integration run owns the test database');
  const after = await database.client
    .$queryRaw`SELECT migration_name,checksum,finished_at FROM _prisma_migrations ORDER BY migration_name`;
  expect(after).toEqual(before);
});
it('rejects production mode and a development target before destructive setup', async () => {
  expect(attempt({ NODE_ENV: 'production' })).toContain(
    'forbidden in production',
  );
  const foreign = new URL(process.env.TEST_DATABASE_URL ?? '');
  foreign.pathname = '/document_collection_dev';
  expect(attempt({ TEST_DATABASE_URL: foreign.toString() })).toContain(
    'Refusing non-project',
  );
  expect(await database.client.user.count()).toBe(0);
});
