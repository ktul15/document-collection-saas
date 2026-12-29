import { Router } from 'express';
import { HttpError } from '../../middleware/errors.js';
import type { createAuthSecurity } from '../auth/security.js';
import { uuidSchema } from '../orgs/org-schema.js';
import {
  createRequestSchema,
  idempotencyKeySchema,
  editRequestSchema,
  cancelRequestSchema,
} from './request-schema.js';
import type { RequestService } from './request-service.js';

export function requestRoutes(
  service: RequestService,
  security: ReturnType<typeof createAuthSecurity>,
) {
  const router = Router();
  router.post(
    '/:orgId/requests',
    security.prepare,
    (req, _res, next) => {
      if (!security.context(req).auth) throw new HttpError('UNAUTHENTICATED');
      next();
    },
    security.protect,
    async (req, res) => {
      const auth = security.context(req).auth;
      if (!auth) throw new HttpError('UNAUTHENTICATED');
      if (!req.is('application/json'))
        throw new HttpError('UNSUPPORTED_MEDIA_TYPE');
      const organization = uuidSchema.safeParse(req.params.orgId);
      const key = idempotencyKeySchema.safeParse(
        req.headers['idempotency-key'],
      );
      const input = createRequestSchema.safeParse(req.body);
      if (!organization.success || !key.success || !input.success)
        throw new HttpError('VALIDATION_ERROR');
      res.setHeader('Cache-Control', 'no-store');
      res
        .status(201)
        .json(
          await service.create(auth, organization.data, key.data, input.data),
        );
    },
  );
  for (const cancel of [false, true]) {
    const target = `/:orgId/requests/:requestId${cancel ? '/cancel' : ''}`;
    router[cancel ? 'post' : 'patch'](
      target,
      security.prepare,
      (req, _res, next) => {
        if (!security.context(req).auth) throw new HttpError('UNAUTHENTICATED');
        next();
      },
      security.protect,
      async (req, res) => {
        const auth = security.context(req).auth;
        if (!auth) throw new HttpError('UNAUTHENTICATED');
        if (!req.is('application/json'))
          throw new HttpError('UNSUPPORTED_MEDIA_TYPE');
        const organization = uuidSchema.safeParse(req.params.orgId);
        const id = uuidSchema.safeParse(req.params.requestId);
        if (!organization.success || !id.success)
          throw new HttpError('VALIDATION_ERROR');
        res.setHeader('Cache-Control', 'no-store');
        if (cancel) {
          const input = cancelRequestSchema.safeParse(req.body);
          if (!input.success) throw new HttpError('VALIDATION_ERROR');
          res.json(
            await service.cancel(auth, organization.data, id.data, input.data),
          );
        } else {
          const input = editRequestSchema.safeParse(req.body);
          if (!input.success) throw new HttpError('VALIDATION_ERROR');
          res.json(
            await service.edit(auth, organization.data, id.data, input.data),
          );
        }
      },
    );
  }
  return router;
}
