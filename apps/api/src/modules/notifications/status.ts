import { loadConfiguration } from '../../config/environment.js';
import { createDatabase } from '../../infrastructure/database/connection.js';
import { createLogger } from '../../runtime/logger.js';
import { isMain, startupFailure } from '../../runtime/main.js';
import { queueSummary } from './store.js';
export async function reportQueue() {
  const logger = createLogger('worker');
  let database: ReturnType<typeof createDatabase> | undefined;
  try {
    const config = loadConfiguration();
    database = createDatabase(config, logger);
    await database.check();
    for (const lane of ['tenant', 'account'] as const) {
      const states = await database.client.$transaction((tx) =>
        queueSummary(tx, lane),
      );
      console.info(JSON.stringify({ lane, states }));
    }
  } catch (error) {
    startupFailure(error, logger);
  } finally {
    await database?.close();
  }
}
if (isMain(import.meta.url)) void reportQueue();
