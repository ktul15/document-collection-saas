import { randomInt } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { RuntimeConfig } from '../../config/environment.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../middleware/errors.js';
import { recordAccountEvent } from '../audit/audit-writer.js';
import { enqueueAccountReset } from '../notifications/store.js';
import { hashPassword } from './password.js';
import { createPasswordWork, type PasswordWork } from './password-work.js';
import { lockUser } from './session-store.js';
import { createSessionGrant, hashSessionToken } from './session-token.js';

export function createPasswordResetService(
  client: PrismaClient,
  config: RuntimeConfig,
  work: PasswordWork = createPasswordWork(),
  hash = hashPassword,
) {
  function requireDelivery() {
    if (!config.email.enabled) throw new HttpError('SERVICE_UNAVAILABLE');
  }
  return {
    async request(email: string) {
      requireDelivery();
      // Same minimum response window for eligible, unknown, disabled and throttled accounts.
      const window = delay(250 + randomInt(51));
      try {
        const candidate = await client.user.findUnique({
          where: { email },
          select: { id: true },
        });
        if (!candidate) return;
        await client.$transaction(async (tx) => {
          await lockUser(tx, candidate.id);
          const user = await tx.user.findUnique({
            where: { id: candidate.id },
          });
          if (user?.status !== 'ACTIVE') return;
          const now = new Date();
          // Account cooldown supplements the route's IP limit without disclosing account existence.
          if (
            await tx.passwordResetToken.findFirst({
              where: {
                userId: user.id,
                createdAt: { gt: new Date(now.getTime() - 60000) },
              },
            })
          )
            return;
          await tx.passwordResetToken.updateMany({
            where: { userId: user.id, consumedAt: null, revokedAt: null },
            data: { revokedAt: now },
          });
          const grant = createSessionGrant(1800);
          const token = await tx.passwordResetToken.create({
            data: {
              userId: user.id,
              tokenHash: grant.tokenHash,
              expiresAt: grant.expiresAt,
            },
          });
          await enqueueAccountReset(tx, config.email, {
            scopeId: user.id,
            sourceId: token.id,
            eventType: 'PASSWORD_RESET',
            logicalEventKey: `password-reset:${token.id}`,
            expiresAt: grant.expiresAt,
            payload: { recipient: user.email, token: grant.token },
          });
        });
      } finally {
        await window;
      }
    },
    confirm(input: { token: string; password: string }) {
      requireDelivery();
      return work(async () => {
        const candidate = await client.passwordResetToken.findUnique({
          where: { tokenHash: hashSessionToken(input.token) },
        });
        if (
          !candidate ||
          candidate.consumedAt ||
          candidate.revokedAt ||
          candidate.expiresAt <= new Date()
        )
          throw new HttpError('PASSWORD_RESET_INVALID');
        const passwordHash = await hash(input.password);
        await client.$transaction(async (tx) => {
          await lockUser(tx, candidate.userId);
          const now = new Date();
          const consumed = await tx.passwordResetToken.updateMany({
            where: {
              id: candidate.id,
              consumedAt: null,
              revokedAt: null,
              expiresAt: { gt: now },
              user: { status: 'ACTIVE' },
            },
            data: { consumedAt: now },
          });
          if (consumed.count !== 1)
            throw new HttpError('PASSWORD_RESET_INVALID');
          await tx.user.update({
            where: { id: candidate.userId },
            data: { passwordHash },
          });
          await tx.session.updateMany({
            where: { userId: candidate.userId, revokedAt: null },
            data: { revokedAt: now },
          });
          await tx.passwordResetToken.updateMany({
            where: {
              userId: candidate.userId,
              id: { not: candidate.id },
              consumedAt: null,
              revokedAt: null,
            },
            data: { revokedAt: now },
          });
          await recordAccountEvent(tx, candidate.userId, {
            action: 'auth.password_reset',
            metadata: {},
          });
        });
      });
    },
  };
}
export type PasswordResetService = ReturnType<
  typeof createPasswordResetService
>;
