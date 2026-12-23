import argon2 from 'argon2';

// OWASP minimum Argon2id profile; encoded hashes carry salt and parameters.
export const passwordOptions: argon2.HashOptions = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};
export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, passwordOptions);
}
