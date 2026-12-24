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

// Precomputed synthetic hash gives unknown/disabled login the same bounded verify path.
export const dummyPasswordHash =
  '$argon2id$v=19$m=19456,t=2,p=1$aI7KnlFgSI345oqNSOSB1Q$a6+nvLXKS0GbzVwlfuZbMqnYqwEvU9a/UoIpunaYBG0';
