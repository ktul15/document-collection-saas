import { Server } from 'node:http';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('API scaffold', () => {
  it('does not open a listener when the app module is imported or constructed', async () => {
    vi.resetModules();
    const listen = vi.spyOn(Server.prototype, 'listen');
    const { createApp } = await import('../src/app.js');
    createApp();
    expect(listen).not.toHaveBeenCalled();
  });

  it('does not expose unimplemented business routes', async () => {
    const { createApp } = await import('../src/app.js');
    const response = await request(createApp())
      .post('/api/v1/auth/register')
      .send({});
    expect(response.status).toBe(404);
    expect(response.headers).not.toHaveProperty('x-powered-by');
  });
});
