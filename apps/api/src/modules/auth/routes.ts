import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { HttpError } from '../../middleware/errors.js';
import { registrationSchema } from './registration-schema.js';
import type { RegisterOwner } from './registration-service.js';

export function authRoutes(registerOwner: RegisterOwner) {
  const router = Router();
  router.post(
    '/register',
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 10,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      // Forwarded headers are deliberately ignored while trust proxy is false.
      validate: { xForwardedForHeader: false },
      handler(_request, response, next) {
        response.setHeader('Retry-After', '900');
        next(new HttpError('RATE_LIMITED'));
      },
    }),
    async (request, response) => {
      const parsed = registrationSchema.safeParse(request.body);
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
      const result = await registerOwner(parsed.data);
      response.setHeader('Cache-Control', 'no-store');
      response.status(201).json(result);
    },
  );
  return router;
}
