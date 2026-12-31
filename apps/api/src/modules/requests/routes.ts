import { requestPageSchema, requestsQuerySchema } from './request-query.js';
import { clientRequestsQuerySchema } from './client-request-query.js';
import {
  Router,
  type Request,
  type Response,
  type NextFunction,
} from 'express';
import { z } from 'zod';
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
  function parse<T>(schema: z.ZodType<T>, input: unknown): T {
    const result = schema.safeParse(input);
    if (!result.success) throw new HttpError('VALIDATION_ERROR');
    return result.data;
  }
  function auth(req: Request) {
    const current = security.context(req).auth;
    if (!current) throw new HttpError('UNAUTHENTICATED');
    return current;
  }
  const authenticated = [
    security.prepare,
    (req: Request, res: Response, next: NextFunction) => {
      auth(req);
      res.setHeader('Cache-Control', 'no-store');
      next();
    },
  ];
  const base = '/:orgId/requests';
  const target = `${base}/:requestId`;
  const noQuery = z.object({}).strict();
  router.get('/:orgId/portal/requests', ...authenticated, async (req, res) => {
    res.json(
      await service.clientList(
        auth(req),
        parse(uuidSchema, req.params.orgId),
        parse(clientRequestsQuerySchema, req.query),
      ),
    );
  });
  router.get(
    '/:orgId/portal/requests/:requestId',
    ...authenticated,
    async (req, res) => {
      parse(noQuery, req.query);
      res.json(
        await service.clientDetails(
          auth(req),
          parse(uuidSchema, req.params.orgId),
          parse(uuidSchema, req.params.requestId),
        ),
      );
    },
  );
  router.get('/:orgId/portal/home', ...authenticated, async (req, res) => {
    parse(noQuery, req.query);
    res.json(
      await service.clientHome(auth(req), parse(uuidSchema, req.params.orgId)),
    );
  });
  router.get('/:orgId/dashboard', ...authenticated, async (req, res) => {
    res.json(
      await service.dashboard(
        auth(req),
        parse(uuidSchema, req.params.orgId),
        parse(requestPageSchema, req.query),
      ),
    );
  });
  router.get(base, ...authenticated, async (req, res) => {
    res.json(
      await service.list(
        auth(req),
        parse(uuidSchema, req.params.orgId),
        parse(requestsQuerySchema, req.query),
      ),
    );
  });
  router.get(target, ...authenticated, async (req, res) => {
    parse(noQuery, req.query);
    res.json(
      await service.details(
        auth(req),
        parse(uuidSchema, req.params.orgId),
        parse(uuidSchema, req.params.requestId),
      ),
    );
  });
  router.get(`${target}/activity`, ...authenticated, async (req, res) => {
    res.json(
      await service.activity(
        auth(req),
        parse(uuidSchema, req.params.orgId),
        parse(uuidSchema, req.params.requestId),
        parse(requestPageSchema, req.query),
      ),
    );
  });
  router.get(
    '/:orgId/clients/:clientId/request-summary',
    ...authenticated,
    async (req, res) => {
      parse(noQuery, req.query);
      res.json(
        await service.clientOverview(
          auth(req),
          parse(uuidSchema, req.params.orgId),
          parse(uuidSchema, req.params.clientId),
        ),
      );
    },
  );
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
