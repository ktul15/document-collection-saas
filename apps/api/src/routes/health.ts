import { Router } from 'express';
import type { Database } from '../infrastructure/database/connection.js';
import { HttpError } from '../middleware/errors.js';

export function healthRoutes(
  database: Database,
  isShuttingDown: () => boolean,
) {
  const router = Router();
  router.use((_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  router.get('/live', (_request, response) => {
    response.json({ status: 'alive' });
  });
  router.get('/ready', async (_request, response) => {
    if (isShuttingDown()) throw new HttpError('SERVICE_UNAVAILABLE');
    try {
      await database.check();
    } catch {
      throw new HttpError('SERVICE_UNAVAILABLE');
    }
    if (isShuttingDown()) throw new HttpError('SERVICE_UNAVAILABLE');
    response.json({ status: 'ready' });
  });
  return router;
}
