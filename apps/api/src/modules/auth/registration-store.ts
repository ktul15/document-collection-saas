import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../middleware/errors.js';
import { recordAccountEvent, writeAuditEvents } from '../audit/audit-writer.js';
import type { SessionGrant } from './session-token.js';
import {
  lockUser,
  revokePresented,
  type PresentedSession,
} from './session-store.js';
import type { RegistrationInput } from './registration-schema.js';

export function createRegistrationStore(client: PrismaClient) {
  return async (
    input: RegistrationInput,
    passwordHash: string,
    grant: SessionGrant,
    previous?: PresentedSession,
  ) => {
    try {
      return await client.$transaction(async (tx) => {
        if (previous) await lockUser(tx, previous.userId);
        await revokePresented(tx, previous, new Date());
        const user = await tx.user.create({
          data: { email: input.email, displayName: input.name, passwordHash },
          select: { id: true, email: true, displayName: true },
        });
        const organization = await tx.organization.create({
          data: { name: input.organizationName },
          select: {
            id: true,
            name: true,
            timezone: true,
            remindersEnabled: true,
          },
        });
        const membership = await tx.membership.create({
          data: {
            userId: user.id,
            organizationId: organization.id,
            role: 'OWNER',
          },
          select: { id: true, role: true, status: true },
        });
        await tx.session.create({
          data: {
            userId: user.id,
            tokenHash: grant.tokenHash,
            expiresAt: grant.expiresAt,
          },
        });
        await writeAuditEvents(tx, [
          {
            organizationId: organization.id,
            actorType: 'USER',
            actorId: user.id,
            action: 'auth.owner_registered',
            entityType: 'ORGANIZATION',
            entityId: organization.id,
            metadata: {},
          },
        ]);
        if (previous)
          await recordAccountEvent(tx, previous.userId, {
            action: 'auth.session_replaced',
            metadata: { reason: 'REGISTRATION' },
          });
        return { user, organization, membership };
      });
    } catch (error) {
      // Sessions also have a unique key: only translate the known email target.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const target = error.meta?.target;
        const driver = error.meta?.driverAdapterError as
          { cause?: { constraint?: { index?: string } } } | undefined;
        if (
          target === 'users_normalized_email_key' ||
          (Array.isArray(target) &&
            target.length === 1 &&
            target[0] === 'normalized_email') ||
          driver?.cause?.constraint?.index === 'users_normalized_email_key'
        ) {
          throw new HttpError('EMAIL_ALREADY_REGISTERED');
        }
      }
      throw error;
    }
  };
}
export type RegistrationStore = ReturnType<typeof createRegistrationStore>;
