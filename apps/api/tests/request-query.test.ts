import { expect, it } from 'vitest';
import {
  isOverdue,
  requestsQuerySchema,
  requestPageSchema,
  requestsWhere,
} from '../src/modules/requests/request-query.js';
it('validates bounded strict query parameters and inclusive timestamp ranges', () => {
  expect(requestPageSchema.parse({})).toEqual({ limit: 20, offset: 0 });
  expect(
    requestsQuerySchema.parse({ limit: '100', offset: '1000000' }),
  ).toMatchObject({ limit: 100, offset: 1000000 });
  for (const query of [
    { limit: '101' },
    { limit: '0' },
    { offset: '-1' },
    { offset: '1000001' },
    { search: ['a', 'b'] },
    { search: '\0' },
    { status: 'bad' },
    { clientId: 'bad' },
    { dueFrom: '2026-12-29' },
    { dueFrom: '2027-01-01T00:00:00Z', dueTo: '2026-01-01T00:00:00Z' },
    { role: 'OWNER' },
  ])
    expect(requestsQuerySchema.safeParse(query).success).toBe(false);
  expect(
    requestsWhere('org', requestsQuerySchema.parse({ search: '%_\\' })),
  ).toMatchObject({
    organizationId: 'org',
    OR: [{ title: { contains: '\\%\\_\\\\' } }, {}, {}],
  });
});
it('requires timestamp years 1–9999 before and after UTC conversion', () => {
  for (const field of ['dueFrom', 'dueTo']) {
    for (const value of [
      '0000-01-01T00:00:00Z',
      '0000-12-31T23:00:00-02:00',
      '0001-01-01T00:00:00+01:00',
      '9999-12-31T23:59:59-01:00',
    ])
      expect(requestsQuerySchema.safeParse({ [field]: value }).success).toBe(
        false,
      );
    for (const value of [
      '0001-01-01T00:00:00Z',
      '9999-12-31T23:59:59Z',
      '0001-01-01T01:00:00+01:00',
    ])
      expect(requestsQuerySchema.safeParse({ [field]: value }).success).toBe(
        true,
      );
  }
});
it('derives overdue strictly after the deadline for OPEN requests only', () => {
  const dueAt = new Date('2026-12-29T00:00:00Z');
  expect(isOverdue({ state: 'OPEN', dueAt }, dueAt)).toBe(false);
  expect(isOverdue({ state: 'OPEN', dueAt }, new Date(+dueAt + 1))).toBe(true);
  for (const state of ['CANCELLED', 'COMPLETED'])
    expect(isOverdue({ state, dueAt }, new Date(+dueAt + 1))).toBe(false);
});
