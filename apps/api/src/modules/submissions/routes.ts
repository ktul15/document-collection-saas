import { Router } from 'express';
import { HttpError } from '../../middleware/errors.js';
import { uuidSchema } from '../orgs/org-schema.js';
import type { createAuthSecurity } from '../auth/security.js';
import type { UploadService } from './upload-service.js';

export function submissionRoutes(
  service: UploadService,
  security: ReturnType<typeof createAuthSecurity>,
) {
  const router = Router();
  router.post(
    '/:orgId/requests/:requestId/items/:itemId/submissions',
    security.prepare,
    (req, _res, next) => {
      if (!security.context(req).auth) throw new HttpError('UNAUTHENTICATED');
      next();
    },
    security.protect,
    async (req, res) => {
      // Neither multipart parsing nor storage starts before verified Origin/CSRF.
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Connection', 'close');
      if (!req.is('multipart/form-data')) throw new HttpError('UPLOAD_TYPE');
      if (
        req.get('Content-Encoding') &&
        req.get('Content-Encoding') !== 'identity'
      )
        throw new HttpError('UNSUPPORTED_ENCODING');
      const organization = uuidSchema.safeParse(req.params.orgId);
      const request = uuidSchema.safeParse(req.params.requestId);
      const item = uuidSchema.safeParse(req.params.itemId);
      const revision = req.get('If-Match');
      if (
        !organization.success ||
        !request.success ||
        !item.success ||
        Object.keys(req.query).length ||
        !revision ||
        !/^"[1-9][0-9]{0,9}"$/.test(revision)
      )
        throw new HttpError('VALIDATION_ERROR');
      const expectedRevision = Number(revision.slice(1, -1));
      if (expectedRevision > 2147483647)
        throw new HttpError('VALIDATION_ERROR');
      res.status(201).json(
        await service.upload(
          security.context(req).auth!,
          {
            organizationId: organization.data,
            requestId: request.data,
            itemId: item.data,
            expectedRevision,
          },
          req,
        ),
      );
    },
  );
  return router;
}
