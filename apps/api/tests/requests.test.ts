import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  createRequestSchema,
  idempotencyKeySchema,
  requestFingerprint,
} from '../src/modules/requests/request-schema.js';
import { parseAuditEvent } from '../src/modules/audit/audit-events.js';
const input = {
  clientId: randomUUID(),
  templateId: randomUUID(),
  expectedTemplateRevision: 1,
  title: ' Synthetic ',
  periodLabel: ' December 2026 ',
  dueDate: '2026-12-31',
};
it('normalizes input and fingerprints semantic content independently of field order', () => {
  const normalized = createRequestSchema.parse(input);
  expect(normalized).toMatchObject({
    title: 'Synthetic',
    periodLabel: 'December 2026',
    instructions: null,
  });
  for (const instructions of [undefined, null, '', '  ']) {
    const equivalent = createRequestSchema.parse({
      instructions,
      ...input,
      clientId: input.clientId.toUpperCase(),
    });
    expect(requestFingerprint(equivalent)).toBe(requestFingerprint(normalized));
  }
  for (const change of [
    { title: 'Other' },
    { expectedTemplateRevision: 2 },
    { dueDate: '2027-01-01' },
    { clientId: randomUUID() },
    { templateId: randomUUID() },
    { periodLabel: 'Other' },
    { instructions: 'Changed' },
  ])
    expect(
      requestFingerprint(createRequestSchema.parse({ ...input, ...change })),
    ).not.toBe(requestFingerprint(normalized));
});
it.each([
  { dueDate: '2026-02-29' },
  { dueDate: '2026-04-31' },
  { dueDate: '2026-12-31T23:59:59Z' },
  { dueDate: '0000-01-01' },
  { dueDate: '9999-12-31' },
  { clientId: 'bad' },
  { templateId: 'bad' },
  { expectedTemplateRevision: 0 },
  { expectedTemplateRevision: 1.2 },
  { expectedTemplateRevision: '1' },
  { title: ' ' },
  { title: 'x'.repeat(161) },
  { periodLabel: '' },
  { instructions: '\0' },
  { instructions: 'x'.repeat(4001) },
  { organizationId: randomUUID() },
  { role: 'OWNER' },
  { state: 'COMPLETED' },
  { dueDateTimezone: 'UTC' },
  { items: [] },
])('rejects invalid or privileged creation data %#', (change) => {
  expect(createRequestSchema.safeParse({ ...input, ...change }).success).toBe(
    false,
  );
});
it('requires a bounded, case-sensitive opaque key', () => {
  for (const key of [
    undefined,
    '',
    ' ',
    'x'.repeat(161),
    ['a', 'b'],
    'a,b',
    'a\0',
    'é',
  ])
    expect(idempotencyKeySchema.safeParse(key).success).toBe(false);
  expect(idempotencyKeySchema.parse('Synthetic:abc-123_4.5')).toBe(
    'Synthetic:abc-123_4.5',
  );
});
it('sanitizes the request creation audit', () => {
  const event = {
    organizationId: randomUUID(),
    actorType: 'USER',
    actorId: randomUUID(),
    entityType: 'REQUEST',
    entityId: randomUUID(),
    action: 'request.created',
    metadata: {},
  };
  expect(parseAuditEvent(event)).toEqual(event);
  expect(() =>
    parseAuditEvent({ ...event, metadata: { title: 'PRIVATE' } }),
  ).toThrow();
});
