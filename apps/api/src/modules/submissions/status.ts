import { loadConfiguration } from '../../config/environment.js';
import { createDatabase } from '../../infrastructure/database/connection.js';
import { createLogger } from '../../runtime/logger.js';
import { isMain, startupFailure } from '../../runtime/main.js';
import { uploadCleanupSummary } from './upload-cleanup.js';

export async function reportUploadCleanup() {
  const logger = createLogger('worker');
  let database: ReturnType<typeof createDatabase> | undefined;
  try {
    const config = loadConfiguration();
    database = createDatabase(config, logger);
    await database.check();
    console.info(
      JSON.stringify({
        storageEnabled: config.storage.enabled,
        states: await uploadCleanupSummary(database.client),
      }),
    );
  } catch (error) {
    startupFailure(error, logger);
  } finally {
    await database?.close();
  }
}
if (isMain(import.meta.url)) void reportUploadCleanup();
