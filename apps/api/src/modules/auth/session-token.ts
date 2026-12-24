import { createHash, randomBytes } from 'node:crypto';

export function hashSessionToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}
export function validSessionToken(token: unknown): token is string {
  return (
    typeof token === 'string' &&
    /^[A-Za-z0-9_-]{43}$/.test(token) &&
    Buffer.from(token, 'base64url').toString('base64url') === token
  );
}
export function createSessionGrant(ttlSeconds: number) {
  const token = randomBytes(32).toString('base64url');
  return {
    token,
    tokenHash: hashSessionToken(token),
    expiresAt: new Date(Date.now() + ttlSeconds * 1000),
  };
}
export type SessionGrant = ReturnType<typeof createSessionGrant>;
