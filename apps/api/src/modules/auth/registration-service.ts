import { hashPassword } from './password.js';
import type { RegistrationInput } from './registration-schema.js';
import { createSessionGrant } from './session-token.js';
import { createPasswordWork } from './password-work.js';
import type { PresentedSession } from './session-store.js';
import type { RegistrationStore } from './registration-store.js';

export function createRegistrationService(
  store: RegistrationStore,
  hash: (password: string) => Promise<string> = hashPassword,
  work = createPasswordWork(),
  ttlSeconds = 604800,
) {
  return async (input: RegistrationInput, previous?: PresentedSession) =>
    work(async () => {
      const passwordHash = await hash(input.password);
      const grant = createSessionGrant(ttlSeconds);
      const result = await store(input, passwordHash, grant, previous);
      return { ...result, grant };
    });
}
export type RegisterOwner = ReturnType<typeof createRegistrationService>;
