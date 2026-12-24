import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { parseAuditEvent } from '../src/modules/audit/audit-events.js';
import { createLogger } from '../src/runtime/logger.js';

function event() {
  return {
    organizationId: randomUUID(),
    actorType: 'USER',
    actorId: randomUUID(),
    action: 'auth.login_succeeded',
    entityType: 'USER',
    entityId: randomUUID(),
    metadata: {},
  };
}
it('constructs exact validated action/entity/actor metadata shapes', () => {
  const input = event();
  const parsed = parseAuditEvent(input);
  expect(parsed).toEqual(input);
  expect(parsed).not.toBe(input);
  expect(parsed.metadata).not.toBe(input.metadata);
  expect(
    parseAuditEvent({ ...input, actorType: 'SYSTEM', actorId: null }),
  ).toMatchObject({ actorType: 'SYSTEM', actorId: null });
  expect(
    parseAuditEvent({
      ...input,
      action: 'auth.session_replaced',
      metadata: { reason: 'LOGIN' },
    }).metadata,
  ).toEqual({ reason: 'LOGIN' });
});
it.each([
  { actorType: 'SYSTEM' },
  { actorId: null },
  { organizationId: 'not-a-uuid' },
  { action: 'arbitrary.action' },
  { entityType: 'SESSION' },
  { entityId: null },
  { metadata: [] },
  { metadata: { nested: { reason: 'LOGIN' } } },
  { metadata: { reason: 'SECRET' } },
  { action: 'auth.session_replaced' },
  { metadata: { text: '界'.repeat(2048) } },
  { metadata: { text: 'a'.repeat(8000) } },
])('rejects invalid data with a fixed safe error (%#)', (changes) => {
  expect(() => parseAuditEvent({ ...event(), ...changes })).toThrow(
    'Invalid audit event.',
  );
});
it.each([
  'password',
  'passwordHash',
  'sessionId',
  'token',
  'tokenHash',
  'cookie',
  'csrfToken',
  'email',
  'contactPhone',
  'internalNotes',
  'url',
  'mailBody',
])('rejects %s instead of persisting or echoing secrets', (key) => {
  for (const input of [
    { ...event(), [key]: 'SYNTHETIC_PRIVATE' },
    { ...event(), metadata: { [key]: 'SYNTHETIC_PRIVATE' } },
  ]) {
    try {
      parseAuditEvent(input);
      throw new Error('Expected rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe('Invalid audit event.');
    }
  }
});
it('keeps operational security events inside the logger field allowlist', () => {
  const lines: string[] = [];
  const logger = createLogger('api', (line) => lines.push(line));
  const fields = {
    requestId: randomUUID(),
    code: 'INVALID_CREDENTIALS',
    status: 401,
    password: 'SYNTHETIC_PRIVATE',
    email: 'private@example.test',
    actorId: randomUUID(),
  };
  logger('info', 'security.login_failed', fields);
  expect(Object.keys(JSON.parse(lines[0]!) as object).sort()).toEqual([
    'code',
    'component',
    'event',
    'level',
    'requestId',
    'status',
    'timestamp',
  ]);
  expect(lines[0]).not.toMatch(
    /SYNTHETIC_PRIVATE|private@example.test|actorId/,
  );
});
