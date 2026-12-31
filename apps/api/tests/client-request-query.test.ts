import { expect, it } from 'vitest';
import { clientRequestsQuerySchema } from '../src/modules/requests/client-request-query.js';

it('defaults and normalizes bounded client filters without accepting ownership inputs', () => {
  expect(clientRequestsQuerySchema.parse({})).toEqual({
    search: '',
    status: 'all',
    limit: 20,
    offset: 0,
  });
  expect(
    clientRequestsQuerySchema.parse({
      search: '  Synthetic  ',
      status: 'COMPLETED',
      limit: '100',
      offset: '1000000',
    }),
  ).toEqual({
    search: 'Synthetic',
    status: 'COMPLETED',
    limit: 100,
    offset: 1000000,
  });
  for (const input of [
    { clientId: 'other' },
    { organizationId: 'other' },
    { role: 'OWNER' },
    { dueFrom: '2026-01-01' },
    { sort: 'title' },
    { status: 'bad' },
    { status: ['OPEN', 'CANCELLED'] },
    { limit: '0' },
    { limit: '101' },
    { limit: ['1', '2'] },
    { offset: '-1' },
    { offset: '1000001' },
    { search: ['a', 'b'] },
    { search: 'x'.repeat(161) },
    { search: '\0' },
  ])
    expect(clientRequestsQuerySchema.safeParse(input).success).toBe(false);
});
