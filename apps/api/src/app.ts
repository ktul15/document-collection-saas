import { submissionRoutes } from './modules/submissions/routes.js';
import type { UploadService } from './modules/submissions/upload-service.js';
import { requestRoutes } from './modules/requests/routes.js';
import type { RequestService } from './modules/requests/request-service.js';
import { templateRoutes } from './modules/templates/routes.js';
import type { TemplateService } from './modules/templates/template-service.js';
import type { PasswordResetService } from './modules/auth/password-reset-service.js';
import { invitationRoutes } from './modules/invitations/routes.js';
import type { InvitationService } from './modules/invitations/invitation-service.js';
import { clientRoutes } from './modules/clients/routes.js';
import type { ClientService } from './modules/clients/client-service.js';
import { createAuthSecurity } from './modules/auth/security.js';
import { organizationRoutes } from './modules/orgs/routes.js';
import type { OrganizationService } from './modules/orgs/org-service.js';
import express, { Router } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import type { RuntimeConfig } from './config/environment.js';
import type { Database } from './infrastructure/database/connection.js';
import { errorHandler, HttpError } from './middleware/errors.js';
import { requestContext } from './middleware/request-context.js';
import { healthRoutes } from './routes/health.js';
import type { Logger } from './runtime/logger.js';

import { authRoutes } from './modules/auth/routes.js';
import type { SessionService } from './modules/auth/session-service.js';
import type { RegisterOwner } from './modules/auth/registration-service.js';

interface AppDependencies {
  config: RuntimeConfig;
  registerOwner: RegisterOwner;
  sessions: SessionService;
  organizations: OrganizationService;
  clients: ClientService;
  uploads?: UploadService;
  templates?: TemplateService;
  requests?: RequestService;
  invitations?: InvitationService;
  resets?: PasswordResetService;
  database: Database;
  logger: Logger;
  isShuttingDown?: () => boolean;
}

export function createApp({
  config,
  registerOwner,
  sessions,
  organizations,
  clients,
  templates,
  uploads,
  requests,
  invitations,
  resets,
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
      allowedHeaders: [
        'Content-Type',
        'X-CSRF-Token',
        'Idempotency-Key',
        'If-Match',
      ],
      exposedHeaders: ['X-Request-Id'],
      methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );
  // A full 100-item template with bounded Unicode instructions can exceed 16 KiB.
  app.use(
    '/api/v1/organizations/:orgId/templates',
    express.json({ limit: '2mb', strict: true, inflate: false }),
  );
  app.use(express.json({ limit: '16kb', strict: true, inflate: false }));
  const api = Router();
  const security = createAuthSecurity(config, sessions);
  api.use(
    '/auth',
    authRoutes(registerOwner, sessions, config, logger, security, resets),
  );
  if (invitations) api.use(invitationRoutes(invitations, security));
  if (uploads) api.use('/organizations', submissionRoutes(uploads, security));
  if (requests) api.use('/organizations', requestRoutes(requests, security));
  if (templates) api.use('/organizations', templateRoutes(templates, security));
  api.use('/organizations', clientRoutes(clients, security));
  api.use('/organizations', organizationRoutes(organizations, security));
  api.use('/health', healthRoutes(database, isShuttingDown));
  app.use('/api/v1', api);
  app.use((_request, _response, next) => next(new HttpError('NOT_FOUND')));
  app.use(errorHandler(logger));
  return app;
}
