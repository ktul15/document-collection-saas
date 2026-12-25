import { Router, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import type { createAuthSecurity } from '../auth/security.js';
import { uuidSchema } from '../orgs/org-schema.js';
import { emptyBodySchema } from '../clients/client-schema.js';
import {
  acceptInvitationSchema,
  createInvitationSchema,
  invitationsQuerySchema,
} from './invitation-schema.js';
import type { InvitationService } from './invitation-service.js';

export function invitationRoutes(
  service: InvitationService,
  security: ReturnType<typeof createAuthSecurity>,
) {
  const router = Router();
  const limit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    handler(_req, res, next) {
      res.setHeader('Retry-After', '900');
      next(new HttpError('RATE_LIMITED'));
    },
  });
  function parse<T>(schema: z.ZodType<T>, value: unknown) {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new HttpError('VALIDATION_ERROR');
    return parsed.data;
  }
  function auth(req: Request) {
    const current = security.context(req).auth;
    if (!current) throw new HttpError('UNAUTHENTICATED');
    return current;
  }
  function json(req: Request) {
    if (!req.is('application/json'))
      throw new HttpError('UNSUPPORTED_MEDIA_TYPE');
  }
  const base = '/organizations/:orgId/invitations';
  router.get(base, security.prepare, async (req, res) => {
    res.json(
      await service.list(
        auth(req),
        parse(uuidSchema, req.params.orgId),
        parse(invitationsQuerySchema, req.query),
      ),
    );
  });
  router.post(
    base,
    limit,
    security.prepare,
    security.protect,
    async (req, res) => {
      const current = auth(req);
      json(req);
      res
        .status(201)
        .json(
          await service.create(
            current,
            parse(uuidSchema, req.params.orgId),
            parse(createInvitationSchema, req.body),
          ),
        );
    },
  );
  router.post(
    `${base}/:invitationId/reissue`,
    limit,
    security.prepare,
    security.protect,
    async (req, res) => {
      const current = auth(req);
      json(req);
      parse(emptyBodySchema, req.body);
      res
        .status(201)
        .json(
          await service.reissue(
            current,
            parse(uuidSchema, req.params.orgId),
            parse(uuidSchema, req.params.invitationId),
          ),
        );
    },
  );
  router.delete(
    `${base}/:invitationId`,
    limit,
    security.prepare,
    security.protect,
    async (req, res) => {
      const current = auth(req);
      if (
        req.body !== undefined ||
        req.headers['transfer-encoding'] !== undefined ||
        Number(req.headers['content-length'] ?? 0) > 0
      )
        json(req);
      parse(emptyBodySchema, req.body);
      await service.revoke(
        current,
        parse(uuidSchema, req.params.orgId),
        parse(uuidSchema, req.params.invitationId),
      );
      res.sendStatus(204);
    },
  );
  router.post(
    '/invitations/accept',
    limit,
    security.prepare,
    security.protect,
    async (req, res) => {
      json(req);
      const parsed = acceptInvitationSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpError('INVITATION_INVALID');
      const { grant, ...result } = await service.accept(
        parsed.data,
        security.context(req).auth ?? undefined,
      );
      security.setSession(res, grant.token, grant.expiresAt);
      res.json(result);
    },
  );
  return router;
}
