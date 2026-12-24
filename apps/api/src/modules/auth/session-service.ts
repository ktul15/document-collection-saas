import argon2 from 'argon2';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../middleware/errors.js';
import type { LoginInput } from './login-schema.js';
import { createPasswordWork, type PasswordWork } from './password-work.js';
import { createSessionGrant, hashSessionToken } from './session-token.js';
import {
  lockUser,
  revokePresented,
  type PresentedSession,
} from './session-store.js';
import { dummyPasswordHash } from './password.js';

export function createSessionService(
  client: PrismaClient,
  ttlSeconds = 604800,
  work: PasswordWork = createPasswordWork(),
  verify: (hash: string, password: string) => Promise<boolean> = argon2.verify,
) {
  return {
    async findSession(token: string) {
      const session = await client.session.findFirst({
        where: {
          tokenHash: hashSessionToken(token),
          revokedAt: null,
          expiresAt: { gt: new Date() },
          user: { status: 'ACTIVE' },
        },
        select: {
          id: true,
          userId: true,
          tokenHash: true,
          expiresAt: true,
          user: {
            select: {
              id: true,
              email: true,
              displayName: true,
              memberships: {
                where: { status: 'ACTIVE' },
                orderBy: { organizationId: 'asc' },
                select: {
                  id: true,
                  role: true,
                  organization: {
                    select: { id: true, name: true, timezone: true },
                  },
                },
              },
            },
          },
        },
      });
      if (!session) return null;
      const { memberships, ...user } = session.user;
      return {
        id: session.id,
        userId: session.userId,
        tokenHash: session.tokenHash,
        expiresAt: session.expiresAt,
        identity: {
          user,
          session: { expiresAt: session.expiresAt.toISOString() },
          workspaces: memberships.map(({ organization, ...membership }) => ({
            organization,
            membership,
          })),
        },
      };
    },
    login(input: LoginInput, previous?: PresentedSession) {
      return work(async () => {
        const candidate = await client.user.findUnique({
          where: { email: input.email },
        });
        const eligible = candidate?.status === 'ACTIVE';
        const verified = await verify(
          eligible ? candidate.passwordHash : dummyPasswordHash,
          input.password,
        );
        if (!candidate || !eligible || !verified)
          throw new HttpError('INVALID_CREDENTIALS');
        const grant = createSessionGrant(ttlSeconds);
        await client.$transaction(async (tx) => {
          await lockUser(tx, candidate.id);
          const current = await tx.user.findUnique({
            where: { id: candidate.id },
          });
          if (
            current?.status !== 'ACTIVE' ||
            current.passwordHash !== candidate.passwordHash
          )
            throw new HttpError('INVALID_CREDENTIALS');
          await revokePresented(tx, previous, new Date());
          await tx.session.create({
            data: {
              userId: candidate.id,
              tokenHash: grant.tokenHash,
              expiresAt: grant.expiresAt,
            },
          });
        });
        return grant;
      });
    },
    async logout(previous?: PresentedSession) {
      if (previous)
        await client.session.updateMany({
          where: { id: previous.id, userId: previous.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
    },
  };
}
export type SessionService = ReturnType<typeof createSessionService>;
export type AuthenticatedSession = NonNullable<
  Awaited<ReturnType<SessionService['findSession']>>
>;
