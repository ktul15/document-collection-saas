import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { Logger } from '../runtime/logger.js';

export function requestContext(logger: Logger): RequestHandler {
  return (_request, response, next) => {
    const requestId = randomUUID();
    const started = performance.now();
    response.setHeader('X-Request-Id', requestId);
    response.once('finish', () =>
      logger('info', 'http.completed', {
        requestId,
        status: response.statusCode,
        durationMs: Math.round(performance.now() - started),
      }),
    );
    response.once('close', () => {
      if (!response.writableFinished)
        logger('info', 'http.aborted', { requestId });
    });
    next();
  };
}
