import { Router, type Request } from 'express';
import type { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import type { createAuthSecurity } from '../auth/security.js';
import { uuidSchema } from '../orgs/org-schema.js';
import {
  createClientSchema,
  editClientSchema,
  clientsQuerySchema,
  contactsQuerySchema,
  emptyBodySchema,
} from './client-schema.js';
import type { ClientService } from './client-service.js';

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HttpError('VALIDATION_ERROR');
  return parsed.data;
}
export function clientRoutes(
  service: ClientService,
  security: ReturnType<typeof createAuthSecurity>,
) {
  const router = Router();
  function auth(req: Request) {
    const current = security.context(req).auth;
    if (!current) throw new HttpError('UNAUTHENTICATED');
    return current;
  }
  const base = '/:orgId/clients';
  const target = `${base}/:clientId`;
  // Only matched routes perform authentication; preserve unknown-route behavior.
  const authenticated = [
    security.prepare,
    (req: Request, _res: unknown, next: () => void) => {
      auth(req);
      next();
    },
  ];
  function org(req: Request) {
    return parse(uuidSchema, req.params.orgId);
  }
  function id(req: Request) {
    return parse(uuidSchema, req.params.clientId);
  }
  function json(req: Request) {
    if (!req.is('application/json'))
      throw new HttpError('UNSUPPORTED_MEDIA_TYPE');
  }
  router.get(base, ...authenticated, async (req, res) => {
    res.json(
      await service.list(
        auth(req),
        org(req),
        parse(clientsQuerySchema, req.query),
      ),
    );
  });
  router.post(base, ...authenticated, security.protect, async (req, res) => {
    json(req);
    res
      .status(201)
      .json(
        await service.create(
          auth(req),
          org(req),
          parse(createClientSchema, req.body),
        ),
      );
  });
  router.get(target, ...authenticated, async (req, res) => {
    res.json(await service.details(auth(req), org(req), id(req)));
  });
  router.get(`${target}/contacts`, ...authenticated, async (req, res) => {
    res.json(
      await service.contacts(
        auth(req),
        org(req),
        id(req),
        parse(contactsQuerySchema, req.query),
      ),
    );
  });
  router.patch(target, ...authenticated, security.protect, async (req, res) => {
    json(req);
    res.json(
      await service.edit(
        auth(req),
        org(req),
        id(req),
        parse(editClientSchema, req.body),
      ),
    );
  });
  for (const action of ['archive', 'reactivate'] as const)
    router.post(
      `${target}/${action}`,
      ...authenticated,
      security.protect,
      async (req, res) => {
        if (
          req.body !== undefined ||
          req.headers['transfer-encoding'] !== undefined ||
          Number(req.headers['content-length'] ?? 0) > 0
        )
          json(req);
        parse(emptyBodySchema, req.body);
        res.json(
          await service.setArchived(
            auth(req),
            org(req),
            id(req),
            action === 'archive',
          ),
        );
      },
    );
  return router;
}
