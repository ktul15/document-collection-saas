import type { PasswordResetService } from './password-reset-service.js';
import {
  resetRequestSchema,
  resetConfirmSchema,
} from './password-reset-schema.js';
import type { Logger } from '../../runtime/logger.js';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { RuntimeConfig } from '../../config/environment.js';
import { HttpError } from '../../middleware/errors.js';
import { registrationSchema } from './registration-schema.js';
import { loginSchema } from './login-schema.js';
import type { RegisterOwner } from './registration-service.js';
import type { SessionService } from './session-service.js';
import { createAuthSecurity } from './security.js';

function limiter(limit: number) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    handler(_req, res, next) {
      res.setHeader('Retry-After', '900');
      next(new HttpError('RATE_LIMITED'));
    },
  });
}
export function authRoutes(
  registerOwner: RegisterOwner,
  sessions: SessionService,
  config: RuntimeConfig,
  logger: Logger,
  security = createAuthSecurity(config, sessions),
  resets?: PasswordResetService,
) {
  const router = Router();
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  // Limits apply before cookie lookup/database and password work.
  router.get('/csrf', limiter(120), security.prepare, security.bootstrap);
  router.get('/me', security.prepare, (req, res) => {
    const auth = security.context(req).auth;
    if (!auth) throw new HttpError('UNAUTHENTICATED');
    res.json(auth.identity);
  });
  router.post(
    '/register',
    limiter(10),
    security.prepare,
    security.protect,
    async (req, res) => {
      if (!req.is('application/json'))
        throw new HttpError('UNSUPPORTED_MEDIA_TYPE');
      const parsed = registrationSchema.safeParse(req.body);
      if (!parsed.success) {
        const allowed = new Set([
          'name',
          'email',
          'password',
          'organizationName',
        ]);
        const fields = [
          ...new Set(
            parsed.error.issues
              .map((issue) => String(issue.path[0]))
              .filter((field) => allowed.has(field)),
          ),
        ];
        throw new HttpError('VALIDATION_ERROR', fields);
      }
      const { grant, ...result } = await registerOwner(
        parsed.data,
        security.context(req).auth ?? undefined,
      );
      security.setSession(res, grant.token, grant.expiresAt);
      res.status(201).json(result);
    },
  );
  router.post(
    '/login',
    limiter(20),
    security.prepare,
    security.protect,
    async (req, res) => {
      if (!req.is('application/json'))
        throw new HttpError('UNSUPPORTED_MEDIA_TYPE');
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpError('VALIDATION_ERROR');
      const grant = await sessions
        .login(parsed.data, security.context(req).auth ?? undefined)
        .catch((error: unknown) => {
          if (
            error instanceof HttpError &&
            error.code === 'INVALID_CREDENTIALS'
          ) {
            const requestId = res.getHeader('X-Request-Id');
            logger('info', 'security.login_failed', {
              code: 'INVALID_CREDENTIALS',
              status: 401,
              ...(typeof requestId === 'string' ? { requestId } : {}),
            });
          }
          throw error;
        });
      // Resolve current safe identity before sending the new cookie.
      const auth = await sessions.findSession(grant.token);
      if (!auth) throw new HttpError('UNAUTHENTICATED');
      security.setSession(res, grant.token, grant.expiresAt);
      res.json(auth.identity);
    },
  );
  router.post(
    '/logout',
    limiter(60),
    security.prepare,
    security.protect,
    async (req, res) => {
      await sessions.logout(security.context(req).auth ?? undefined);
      security.clear(res);
      res.sendStatus(204);
    },
  );
  const resetLimit = limiter(10);
  for (const action of ['request', 'confirm'] as const) {
    router.post(
      `/password-reset/${action}`,
      resetLimit,
      security.prepare,
      security.protect,
      async (req, res) => {
        if (!resets) throw new HttpError('SERVICE_UNAVAILABLE');
        if (!req.is('application/json'))
          throw new HttpError('UNSUPPORTED_MEDIA_TYPE');
        if (action === 'request') {
          const parsed = resetRequestSchema.safeParse(req.body);
          if (!parsed.success) throw new HttpError('VALIDATION_ERROR');
          await resets.request(parsed.data.email);
          res.status(202).json({
            message:
              'If the account is eligible, a password reset email will be sent.',
          });
        } else {
          const parsed = resetConfirmSchema.safeParse(req.body);
          if (!parsed.success) throw new HttpError('PASSWORD_RESET_INVALID');
          await resets.confirm(parsed.data);
          security.clear(res);
          res.sendStatus(204);
        }
      },
    );
  }
  return router;
}
