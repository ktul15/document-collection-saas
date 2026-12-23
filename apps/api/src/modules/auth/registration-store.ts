import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../middleware/errors.js';
import type { RegistrationInput } from './registration-schema.js';

export function createRegistrationStore(client: PrismaClient) {
  return async (input: RegistrationInput, passwordHash: string) => {
    try {
      return await client.$transaction(async (tx) => {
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
        return { user, organization, membership };
      });
    } catch (error) {
      // Only the user-email insertion has a caller-controlled unique key here.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new HttpError('EMAIL_ALREADY_REGISTERED');
      }
      throw error;
    }
  };
}
export type RegistrationStore = ReturnType<typeof createRegistrationStore>;
