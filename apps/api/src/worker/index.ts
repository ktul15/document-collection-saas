import { createObjectStorage } from '../infrastructure/storage/object-storage.js';
import { createUploadCleanup } from '../modules/submissions/upload-cleanup.js';
import { requestDeliveryEligible } from '../modules/requests/request-notifications.js';
import { createIdempotencyCleanup } from '../modules/requests/idempotency-cleanup.js';
import { resetDeliveryEligible } from '../modules/auth/password-reset-store.js';
import { invitationDeliveryEligible } from '../modules/invitations/invitation-store.js';
import {
  createDeliveryRunner,
  type HandlerRegistry,
} from '../modules/notifications/runner.js';
import { assertPayloadKeys } from '../modules/notifications/store.js';
import { createSmtpTransport } from '../modules/notifications/smtp.js';
import { loadConfiguration } from '../config/environment.js';
import { createDatabase } from '../infrastructure/database/connection.js';
import { createLogger } from '../runtime/logger.js';
import { isMain, startupFailure } from '../runtime/main.js';
import { createShutdown } from '../runtime/shutdown.js';

export async function startWorker(
  handlers: HandlerRegistry = {
    'account:PASSWORD_RESET': resetDeliveryEligible,
    'tenant:INVITATION': invitationDeliveryEligible,
    'tenant:NEW_REQUEST': requestDeliveryEligible,
  },
) {
  const logger = createLogger('worker');
  let database: ReturnType<typeof createDatabase> | undefined;
  let storage: ReturnType<typeof createObjectStorage> | undefined;
  let shutdown: ReturnType<typeof createShutdown> | undefined;
  try {
    const config = loadConfiguration();
    database = createDatabase(config, logger);
    const connection = database;
    storage = createObjectStorage(config.storage);
    const objects = storage;
    const uploads = config.storage.enabled
      ? createUploadCleanup(connection.client, objects, logger)
      : undefined;
    const runner = config.email.enabled
      ? createDeliveryRunner(
          connection,
          config.email,
          createSmtpTransport(config.email, config.appOrigin),
          handlers,
          logger,
          undefined,
          () => {
            process.exitCode = 1;
            void shutdown?.stop();
          },
        )
      : undefined;
    const cleanup = createIdempotencyCleanup(connection.client, logger);
    // Disabled mode remains alive without claiming queued mail.
    const idle = setInterval(() => undefined, 60000);
    shutdown = createShutdown({
      logger,
      timeoutMs: config.shutdownTimeoutMs,
      async close() {
        clearInterval(idle);
        try {
          await Promise.all([runner?.stop(), cleanup.stop(), uploads?.stop()]);
        } finally {
          objects.close();
          await connection.close();
        }
      },
      forceClose: () => {
        clearInterval(idle);
        runner?.forceClose();
        cleanup.forceClose();
        uploads?.forceClose();
        objects.close();
      },
    });
    // Handle signals during the bounded startup probe as well as the idle state.
    shutdown.installSignalHandlers();
    await database.check();
    if (shutdown.isShuttingDown()) return;
    if (config.email.enabled) {
      const email = config.email;
      await connection.client.$transaction((tx) =>
        assertPayloadKeys(tx, email),
      );
    }
    if (shutdown.isShuttingDown()) return;
    cleanup.start();
    uploads?.start();
    if (runner) {
      runner.start();
      logger('info', 'delivery.started');
    } else logger('info', 'delivery.disabled');
  } catch (error) {
    if (!shutdown?.isShuttingDown()) startupFailure(error, logger);
    if (shutdown) await shutdown.stop();
    else {
      storage?.close();
      if (database) await database.close().catch(() => undefined);
    }
  }
}

if (isMain(import.meta.url)) void startWorker();
