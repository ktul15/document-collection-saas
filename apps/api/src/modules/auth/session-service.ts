import { usableMembership } from '../../middleware/workspace-authorization.js';
import argon2 from 'argon2';
import { recordAccountEvent } from '../audit/audit-writer.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../middleware/errors.js';
import type { LoginInput } from './login-schema.js';
import { createPasswordWork, type PasswordWork } from './password-work.js';
import { createSessionGrant, hashSessionToken } from './session-token.js';
import {
  lockUser,
  lockUsers,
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
                where: usableMembership,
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
          await lockUsers(
            tx,
            previous ? [candidate.id, previous.userId] : [candidate.id],
          );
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
          await recordAccountEvent(tx, candidate.id, {
            action: 'auth.login_succeeded',
            metadata: {},
          });
          if (previous)
            await recordAccountEvent(tx, previous.userId, {
              action: 'auth.session_replaced',
              metadata: { reason: 'LOGIN' },
            });
        });
        return grant;
      });
    },
    async logout(previous?: PresentedSession) {
      if (!previous) return;
      await client.$transaction(async (tx) => {
        await lockUser(tx, previous.userId);
        const changed = await tx.session.updateMany({
          where: {
            id: previous.id,
            userId: previous.userId,
            revokedAt: null,
            expiresAt: { gt: new Date() },
            user: { status: 'ACTIVE' },
          },
          data: { revokedAt: new Date() },
        });
        if (changed.count === 1)
          await recordAccountEvent(tx, previous.userId, {
            action: 'auth.logout_succeeded',
            metadata: {},
          });
      });
    },
  };
}
export type SessionService = ReturnType<typeof createSessionService>;
export type AuthenticatedSession = NonNullable<
  Awaited<ReturnType<SessionService['findSession']>>
>;
