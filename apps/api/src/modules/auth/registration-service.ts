import { HttpError } from '../../middleware/errors.js';
import { hashPassword } from './password.js';
import type { RegistrationInput } from './registration-schema.js';
import type { RegistrationStore } from './registration-store.js';

export function createRegistrationService(
  store: RegistrationStore,
  hash: (password: string) => Promise<string> = hashPassword,
) {
  let active = 0;
  return async (input: RegistrationInput) => {
    // Bound native hashing work across distinct IPs; reject rather than queue secrets.
    if (active >= 2) throw new HttpError('SERVICE_UNAVAILABLE');
    active++;
    try {
      const passwordHash = await hash(input.password);
      return await store(input, passwordHash);
    } finally {
      active--;
    }
  };
}
export type RegisterOwner = ReturnType<typeof createRegistrationService>;
