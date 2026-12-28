import { pathToFileURL } from 'node:url';
import {
  demoSettings,
  assertDemoRequest,
  demoDatabase,
  demoRole,
  demoMarker,
} from '../../../infra/postgres/demo.js';
import { parseConfiguration } from '../src/config/environment.js';
import { createDatabase } from '../src/infrastructure/database/connection.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { resetDemoData, seedDemoData } from './demo-fixture.js';

async function main() {
  const args = process.argv.slice(2);
  assertDemoRequest(args, process.env);
  if (process.env.DCS_DEMO_RUNNER !== '1')
    throw new Error('Use guarded demo commands.');
  const settings = demoSettings();
  if (process.env.DEMO_DATABASE_URL !== settings.url)
    throw new Error('Demo target mismatch.');
  const config = parseConfiguration({
    NODE_ENV: 'development',
    DATABASE_URL: settings.url,
    CSRF_SECRET: '0'.repeat(64),
  });
  const db = createDatabase(config, () => {});
  try {
    const identity = await db.client.$queryRaw<
      { database: string; role: string; marker: string }[]
    >`
      SELECT current_database() AS database, current_user AS role,
        shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()`;
    if (
      identity[0]?.database !== demoDatabase ||
      identity[0].role !== demoRole ||
      identity[0].marker !== demoMarker
    )
      throw new Error('Demo database identity mismatch.');
    if (args[0] === 'reset') await resetDemoData(db.client);
    else
      await seedDemoData(db.client, await hashPassword(settings.loginPassword));
  } finally {
    await db.close();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  main().catch(() => {
    console.error(
      'Demo data operation failed; verify guarded setup and schema.',
    );
    process.exitCode = 1;
  });
