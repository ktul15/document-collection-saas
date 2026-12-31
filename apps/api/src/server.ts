import { createObjectStorage } from './infrastructure/storage/object-storage.js';
import { createUploadService } from './modules/submissions/upload-service.js';
import { defaultUploadConfig } from './config/uploads.js';
import { createRequestService } from './modules/requests/request-service.js';
import { createTemplateService } from './modules/templates/template-service.js';
import { createPasswordResetService } from './modules/auth/password-reset-service.js';
import { createInvitationService } from './modules/invitations/invitation-service.js';
import { createClientService } from './modules/clients/client-service.js';
import { createOrganizationService } from './modules/orgs/org-service.js';
import { createServer } from 'node:http';
import { createApp } from './app.js';
import { loadConfiguration } from './config/environment.js';
import { createDatabase } from './infrastructure/database/connection.js';
import { createLogger } from './runtime/logger.js';
import { isMain, startupFailure } from './runtime/main.js';
import { createShutdown } from './runtime/shutdown.js';

import { createSessionService } from './modules/auth/session-service.js';
import { createPasswordWork } from './modules/auth/password-work.js';
import { createRegistrationService } from './modules/auth/registration-service.js';
import { createRegistrationStore } from './modules/auth/registration-store.js';

export async function startApi() {
  const logger = createLogger('api');
  let database: ReturnType<typeof createDatabase> | undefined;
  const server = createServer();
  let storage: ReturnType<typeof createObjectStorage> | undefined;
  try {
    const config = loadConfiguration();
    database = createDatabase(config, logger);
    const connection = database;
    storage = createObjectStorage(config.storage);
    const objects = storage;
    const passwordWork = createPasswordWork();
    const shutdown = createShutdown({
      logger,
      timeoutMs: config.shutdownTimeoutMs,
      async close() {
        if (server.listening) {
          await new Promise<void>((resolve, reject) => {
            server.close((error) => {
              if (error) reject(error);
              else resolve();
            });
            server.closeIdleConnections();
          });
        }
        objects.close();
        await connection.close();
      },
      forceClose: () => server.closeAllConnections(),
    });
    server.requestTimeout =
      (config.uploads ?? defaultUploadConfig).UPLOAD_TIMEOUT_MS + 5000;
    server.headersTimeout = 10000;
    server.keepAliveTimeout = 5000;
    server.on(
      'request',
      createApp({
        config,
        registerOwner: createRegistrationService(
          createRegistrationStore(database.client),
          undefined,
          passwordWork,
          config.sessionTtlSeconds,
        ),
        sessions: createSessionService(
          database.client,
          config.sessionTtlSeconds,
          passwordWork,
        ),
        resets: createPasswordResetService(
          database.client,
          config,
          passwordWork,
        ),
        organizations: createOrganizationService(database.client),
        clients: createClientService(database.client),
        templates: createTemplateService(database.client),
        requests: createRequestService(database.client, config.email),
        uploads: createUploadService(
          database.client,
          objects,
          config.storage,
          config.uploads ?? defaultUploadConfig,
        ),
        invitations: createInvitationService(
          database.client,
          config,
          passwordWork,
        ),
        database,
        logger,
        isShuttingDown: shutdown.isShuttingDown,
      }),
    );
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, () => {
        server.off('error', reject);
        resolve();
      });
    });
    shutdown.installSignalHandlers();
    server.on('error', () => {
      logger('error', 'api.server_error');
      process.exitCode = 1;
      void shutdown.stop();
    });
    logger('info', 'api.started');
  } catch (error) {
    server.closeAllConnections();
    if (server.listening) server.close();
    storage?.close();
    if (database) await database.close().catch(() => undefined);
    startupFailure(error, logger);
  }
}

if (isMain(import.meta.url)) void startApi();
