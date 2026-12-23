import express, { Router } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import type { RuntimeConfig } from './config/environment.js';
import type { Database } from './infrastructure/database/connection.js';
import { errorHandler, HttpError } from './middleware/errors.js';
import { requestContext } from './middleware/request-context.js';
import { healthRoutes } from './routes/health.js';
import type { Logger } from './runtime/logger.js';

interface AppDependencies {
  config: RuntimeConfig;
  database: Database;
  logger: Logger;
  isShuttingDown?: () => boolean;
}

export function createApp({
  config,
  database,
  logger,
  isShuttingDown = () => false,
}: AppDependencies) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  app.set('env', config.environment);
  app.use(requestContext(logger));
  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        callback(null, !origin || origin === config.appOrigin);
      },
      credentials: true,
      allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
      exposedHeaders: ['X-Request-Id'],
      methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );
  app.use(express.json({ limit: '16kb', strict: true, inflate: false }));
  const api = Router();
  api.use('/health', healthRoutes(database, isShuttingDown));
  app.use('/api/v1', api);
  app.use((_request, _response, next) => next(new HttpError('NOT_FOUND')));
  app.use(errorHandler(logger));
  return app;
}
