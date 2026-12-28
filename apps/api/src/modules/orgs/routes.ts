import { auditQuerySchema } from '../audit/audit-query.js';
import { Router, type RequestHandler } from 'express';
import type { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import type { createAuthSecurity } from '../auth/security.js';
import {
  membersQuerySchema,
  settingsSchema,
  uuidSchema,
} from './org-schema.js';
import type { OrganizationService } from './org-service.js';

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError('VALIDATION_ERROR');
  return result.data;
}
export function organizationRoutes(
  service: OrganizationService,
  security: ReturnType<typeof createAuthSecurity>,
) {
  const router = Router();
  const requireAuthentication: RequestHandler = (req, _res, next) => {
    if (!security.context(req).auth) throw new HttpError('UNAUTHENTICATED');
    next();
  };
  const authenticated = [security.prepare, requireAuthentication];
  function auth(req: Parameters<typeof security.context>[0]) {
    const current = security.context(req).auth;
    if (!current) throw new HttpError('UNAUTHENTICATED');
    return current;
  }
  router.get('/:orgId/audit-events', ...authenticated, async (req, res) => {
    res.json(
      await service.auditEvents(
        auth(req),
        parse(uuidSchema, req.params.orgId),
        parse(auditQuerySchema, req.query),
      ),
    );
  });
  router.get('/:orgId', ...authenticated, async (req, res) => {
    res.json(
      await service.details(auth(req), parse(uuidSchema, req.params.orgId)),
    );
  });
  router.patch(
    '/:orgId',
    ...authenticated,
    security.protect,
    async (req, res) => {
      if (!req.is('application/json'))
        throw new HttpError('UNSUPPORTED_MEDIA_TYPE');
      res.json(
        await service.settings(
          auth(req),
          parse(uuidSchema, req.params.orgId),
          parse(settingsSchema, req.body),
        ),
      );
    },
  );
  router.get('/:orgId/members', ...authenticated, async (req, res) => {
    res.json(
      await service.members(
        auth(req),
        parse(uuidSchema, req.params.orgId),
        parse(membersQuerySchema, req.query),
      ),
    );
  });
  router.delete(
    '/:orgId/members/:id',
    ...authenticated,
    security.protect,
    async (req, res) => {
      // No writable fields: the only subject is the validated route membership UUID.
      if (
        req.body !== undefined &&
        (typeof req.body !== 'object' ||
          req.body === null ||
          Array.isArray(req.body) ||
          Object.keys(req.body as object).length)
      )
        throw new HttpError('VALIDATION_ERROR');
      await service.revoke(
        auth(req),
        parse(uuidSchema, req.params.orgId),
        parse(uuidSchema, req.params.id),
      );
      res.sendStatus(204);
    },
  );
  return router;
}
