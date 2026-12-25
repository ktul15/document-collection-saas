import { expect, it } from 'vitest';
import {
  resetRequestSchema,
  resetConfirmSchema,
} from '../src/modules/auth/password-reset-schema.js';
import { createSessionGrant } from '../src/modules/auth/session-token.js';

it('normalizes only email, validates canonical tokens and preserves exact password policy', () => {
  expect(resetRequestSchema.parse({ email: '  RESET@EXAMPLE.TEST ' })).toEqual({
    email: 'reset@example.test',
  });
  expect(
    resetRequestSchema.safeParse({
      email: 'reset@example.test',
      userId: 'untrusted',
    }).success,
  ).toBe(false);
  const input = {
    token: createSessionGrant(600).token,
    password: '  Synthetic passphrase  ',
  };
  expect(resetConfirmSchema.parse(input)).toEqual(input);
  for (const data of [
    { ...input, token: 'invalid' },
    { ...input, password: 'short' },
    { ...input, password: 'x'.repeat(129) },
    { ...input, email: 'other@example.test' },
  ])
    expect(resetConfirmSchema.safeParse(data).success).toBe(false);
});
