import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  createTemplateSchema,
  editTemplateSchema,
  templatesQuerySchema,
} from '../src/modules/templates/template-schema.js';
import { parseAuditEvent } from '../src/modules/audit/audit-events.js';

const input = {
  name: ' Synthetic ',
  items: [{ label: ' Bank ', instructions: ' ' }],
};
it('normalizes template definitions and nullable fields, preserving omitted PATCH values', () => {
  expect(createTemplateSchema.parse(input)).toEqual({
    name: 'Synthetic',
    items: [{ label: 'Bank', instructions: null }],
  });
  expect(
    editTemplateSchema.parse({ expectedRevision: 1, description: '' }),
  ).toEqual({ expectedRevision: 1, description: null });
  expect(
    createTemplateSchema.safeParse({
      name: 'x'.repeat(160),
      description: 'x'.repeat(4000),
      items: Array.from({ length: 100 }, (_, i) => ({
        label: `${i}${'x'.repeat(157)}`,
        instructions: 'x'.repeat(4000),
      })),
    }).success,
  ).toBe(true);
});
it.each([
  { name: '' },
  { name: 'x'.repeat(161) },
  { name: '\0' },
  { description: '\0' },
  { description: 'x'.repeat(4001) },
  { items: [] },
  { items: Array.from({ length: 101 }, (_, i) => ({ label: String(i) })) },
  { items: [{ label: 'Bank' }, { label: ' bank ' }] },
  { items: [{ label: ' ' }] },
  { items: [{ label: 'x'.repeat(161) }] },
  { items: [{ label: 'a\0' }] },
  { items: [{ label: 'a', instructions: '\0' }] },
  { items: [{ label: 'a', instructions: 'x'.repeat(4001) }] },
  { items: [{ label: 'a', order: 1 }] },
  { organizationId: randomUUID() },
  { revision: 2 },
  { archivedAt: null },
])('rejects invalid or privileged template input %#', (override) => {
  expect(
    createTemplateSchema.safeParse({ ...input, ...override }).success,
  ).toBe(false);
});
it.each([
  {},
  { expectedRevision: 1 },
  { expectedRevision: 0, name: 'a' },
  { expectedRevision: 1.5, name: 'a' },
  { expectedRevision: '1', name: 'a' },
  { expectedRevision: 2147483647, name: 'a' },
  { name: 'a' },
  { expectedRevision: 1, role: 'OWNER' },
])('requires a bounded revision and an editable field %#', (value) => {
  expect(editTemplateSchema.safeParse(value).success).toBe(false);
});
it('bounds and strictly validates template queries', () => {
  expect(templatesQuerySchema.parse({})).toEqual({
    search: '',
    status: 'active',
    limit: 20,
    offset: 0,
  });
  for (const value of [
    { search: ['a', 'b'] },
    { search: '\0' },
    { search: 'a'.repeat(161) },
    { limit: '101' },
    { limit: '0' },
    { limit: '1.5' },
    { offset: '-1' },
    { offset: '1000001' },
    { status: 'other' },
    { orderBy: 'id' },
  ])
    expect(templatesQuerySchema.safeParse(value).success).toBe(false);
});
it('allows template audit events without storing private content', () => {
  for (const action of [
    'template.created',
    'template.updated',
    'template.archived',
  ]) {
    const event = {
      organizationId: randomUUID(),
      actorType: 'USER',
      actorId: randomUUID(),
      entityType: 'TEMPLATE',
      entityId: randomUUID(),
      action,
      metadata: {},
    };
    expect(parseAuditEvent(event).action).toBe(action);
    expect(() =>
      parseAuditEvent({ ...event, metadata: { name: 'PRIVATE' } }),
    ).toThrow();
  }
});
