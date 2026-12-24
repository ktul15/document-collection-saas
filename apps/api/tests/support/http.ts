import request from 'supertest';
import type { createApp } from '../../src/app.js';

export async function csrfPost(
  app: ReturnType<typeof createApp>,
  path: string,
  body: object,
) {
  const agent = request.agent(app);
  const response = await agent.get('/api/v1/auth/csrf');
  const proof = response.body as { csrfToken: string };
  return agent
    .post(path)
    .set('Origin', 'http://127.0.0.1:5173')
    .set('X-CSRF-Token', proof.csrfToken)
    .send(body);
}
