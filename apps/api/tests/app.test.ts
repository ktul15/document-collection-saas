import { Server } from 'node:http';
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { errorHandler } from '../src/middleware/errors.js';
import { requestContext } from '../src/middleware/request-context.js';
import { dependencies } from './helpers.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('API foundation', () => {
  it('imports app/API/worker modules without listening or installing signal handlers', async () => {
    vi.resetModules();
    const listen = vi.spyOn(Server.prototype, 'listen');
    const handlers = [
      process.listenerCount('SIGINT'),
      process.listenerCount('SIGTERM'),
    ];
    const { createApp: factory } = await import('../src/app.js');
    await import('../src/server.js');
    await import('../src/worker/index.js');
    factory(dependencies());
    expect(listen).not.toHaveBeenCalled();
    expect([
      process.listenerCount('SIGINT'),
      process.listenerCount('SIGTERM'),
    ]).toEqual(handlers);
  });

  it('keeps liveness independent of database health', async () => {
    const dep = dependencies();
    vi.mocked(dep.database.check).mockRejectedValue(
      new Error('database password SECRET'),
    );
    const app = createApp(dep);
    const live = await request(app).get('/api/v1/health/live');
    expect(live.status).toBe(200);
    expect(live.body).toEqual({ status: 'alive' });
    expect(dep.database.check).not.toHaveBeenCalled();
    const ready = await request(app)
      .get('/api/v1/health/ready?token=QUERY_SECRET')
      .set('Authorization', 'Bearer HEADER_SECRET')
      .set('X-Request-Id', 'INBOUND_SECRET');
    expect(ready.status).toBe(503);
    expect(ready.body).toMatchObject({
      error: {
        code: 'SERVICE_UNAVAILABLE',
        requestId: ready.headers['x-request-id'],
      },
    });
    expect(ready.headers['x-request-id']).not.toBe('INBOUND_SECRET');
    expect(ready.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(ready.body) + dep.lines.join('')).not.toMatch(
      /QUERY_SECRET|HEADER_SECRET|INBOUND_SECRET|database password SECRET/,
    );
  });

  it('reports authenticated readiness when the adapter succeeds', async () => {
    const dep = dependencies();
    const response = await request(createApp(dep)).get('/api/v1/health/ready');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ready' });
    expect(dep.database.check).toHaveBeenCalledOnce();
  });

  it('reports unready before and after a concurrent shutdown', async () => {
    const dep = dependencies();
    const response = await request(
      createApp({ ...dep, isShuttingDown: () => true }),
    ).get('/api/v1/health/ready');
    expect(response.status).toBe(503);
    expect(dep.database.check).not.toHaveBeenCalled();
    let stopping = false;
    vi.mocked(dep.database.check).mockImplementation(() => {
      stopping = true;
      return Promise.resolve();
    });
    const concurrent = await request(
      createApp({ ...dep, isShuttingDown: () => stopping }),
    ).get('/api/v1/health/ready');
    expect(concurrent.status).toBe(503);
  });

  it('returns safe correlated JSON for unimplemented routes', async () => {
    const response = await request(createApp(dependencies()))
      .post('/api/v1/auth/unimplemented')
      .send({ password: 'BODY_SECRET' });
    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({
      error: { code: 'NOT_FOUND', requestId: response.headers['x-request-id'] },
    });
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.headers).not.toHaveProperty('x-powered-by');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('maps malformed, oversized and compressed JSON to safe errors', async () => {
    const app = createApp(dependencies());
    const invalid = await request(app)
      .post('/api/v1/unknown')
      .set('Content-Type', 'application/json')
      .send('{"SECRET":');
    expect(invalid.status).toBe(400);
    expect(invalid.body).toMatchObject({ error: { code: 'BAD_JSON' } });
    const large = await request(app)
      .post('/api/v1/unknown')
      .send({ value: 'x'.repeat(17000) });
    expect(large.status).toBe(413);
    expect(large.body).toMatchObject({ error: { code: 'BODY_TOO_LARGE' } });
    const encoded = await request(app)
      .post('/api/v1/unknown')
      .set('Content-Type', 'application/json')
      .set('Content-Encoding', 'gzip')
      .send('{}');
    expect(encoded.status).toBe(415);
    expect(encoded.body).toMatchObject({
      error: { code: 'UNSUPPORTED_ENCODING' },
    });
  });

  it('allows only the configured browser origin and does not treat CORS as authorization', async () => {
    const app = createApp(dependencies());
    const allowed = await request(app)
      .get('/api/v1/health/live')
      .set('Origin', 'http://127.0.0.1:5173');
    expect(allowed.headers['access-control-allow-origin']).toBe(
      'http://127.0.0.1:5173',
    );
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');
    const denied = await request(app)
      .get('/api/v1/health/live')
      .set('Origin', 'https://unrelated.test');
    expect(denied.status).toBe(200);
    expect(denied.headers).not.toHaveProperty('access-control-allow-origin');
    const preflight = await request(app)
      .options('/api/v1/auth/register')
      .set('Origin', 'http://127.0.0.1:5173')
      .set('Access-Control-Request-Method', 'POST');
    expect(preflight.status).toBe(204);
    expect(app.get('trust proxy')).toBe(false);
  });

  it('sanitizes unexpected exceptions instead of returning or logging raw details', async () => {
    const dep = dependencies();
    const app = express();
    app.use(requestContext(dep.logger));
    app.get('/error', () => {
      throw new Error('PRIVATE_DATABASE_URL_AND_STACK');
    });
    app.use(errorHandler(dep.logger));
    const response = await request(app).get('/error');
    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ error: { code: 'INTERNAL_ERROR' } });
    expect(JSON.stringify(response.body) + dep.lines.join('')).not.toContain(
      'PRIVATE_DATABASE_URL_AND_STACK',
    );
  });
});

it('closes an already-started response without forwarding sensitive errors to Express defaults', async () => {
  const dep = dependencies();
  const app = express();
  app.use(requestContext(dep.logger));
  app.get('/stream', (_request, response, next) => {
    response.write('partial');
    next(new Error('PRIVATE_STREAM_SECRET'));
  });
  app.use(errorHandler(dep.logger));
  await expect(request(app).get('/stream')).rejects.toThrow();
  expect(dep.lines.join('')).not.toContain('PRIVATE_STREAM_SECRET');
  expect(dep.lines.join('')).toContain('http.error');
});
