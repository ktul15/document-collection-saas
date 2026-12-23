import { loadConfiguration } from '../config/environment.js';
import { createDatabase } from '../infrastructure/database/connection.js';
import { createLogger } from '../runtime/logger.js';
import { isMain, startupFailure } from '../runtime/main.js';
import { createShutdown } from '../runtime/shutdown.js';

export async function startWorker() {
  const logger = createLogger('worker');
  let database: ReturnType<typeof createDatabase> | undefined;
  let shutdown: ReturnType<typeof createShutdown> | undefined;
  try {
    const config = loadConfiguration();
    database = createDatabase(config, logger);
    const connection = database;
    // Retain the startup/idle process without performing scans or job work.
    const idle = setInterval(() => undefined, 60000);
    shutdown = createShutdown({
      logger,
      timeoutMs: config.shutdownTimeoutMs,
      async close() {
        clearInterval(idle);
        await connection.close();
      },
      forceClose: () => clearInterval(idle),
    });
    // Handle signals during the bounded startup probe as well as the idle state.
    shutdown.installSignalHandlers();
    await database.check();
    if (shutdown.isShuttingDown()) return;
    logger('info', 'worker.idle');
  } catch (error) {
    if (!shutdown?.isShuttingDown()) startupFailure(error, logger);
    if (shutdown) await shutdown.stop();
    else if (database) await database.close().catch(() => undefined);
  }
}

if (isMain(import.meta.url)) void startWorker();
