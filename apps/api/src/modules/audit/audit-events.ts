import { z } from 'zod';

const identity = {
  organizationId: z.string().uuid(),
  actorType: z.enum(['USER', 'SYSTEM']),
  actorId: z.string().uuid().nullable(),
  entityId: z.string().uuid(),
};
const emptyMetadata = z.object({}).strict();
const eventSchema = z
  .discriminatedUnion('action', [
    z
      .object({
        ...identity,
        action: z.literal('submission.uploaded'),
        entityType: z.literal('SUBMISSION'),
        metadata: emptyMetadata,
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.enum([
          'request.created',
          'request.updated',
          'request.cancelled',
        ]),
        entityType: z.literal('REQUEST'),
        metadata: emptyMetadata,
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.literal('template.created'),
        entityType: z.literal('TEMPLATE'),
        metadata: emptyMetadata,
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.literal('template.updated'),
        entityType: z.literal('TEMPLATE'),
        metadata: emptyMetadata,
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.literal('template.archived'),
        entityType: z.literal('TEMPLATE'),
        metadata: emptyMetadata,
      })
      .strict(),

    z
      .object({
        ...identity,
        action: z.literal('auth.password_reset'),
        entityType: z.literal('USER'),
        metadata: emptyMetadata,
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.literal('invitation.created'),
        entityType: z.literal('INVITATION'),
        metadata: emptyMetadata,
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.literal('invitation.revoked'),
        entityType: z.literal('INVITATION'),
        metadata: emptyMetadata,
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.literal('invitation.accepted'),
        entityType: z.literal('INVITATION'),
        metadata: emptyMetadata,
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.literal('client.created'),
        entityType: z.literal('CLIENT'),
        metadata: emptyMetadata,
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.literal('client.updated'),
        entityType: z.literal('CLIENT'),
        metadata: z
          .object({
            businessNameChanged: z.boolean(),
            referenceCodeChanged: z.boolean(),
            contactNameChanged: z.boolean(),
            contactEmailChanged: z.boolean(),
            contactPhoneChanged: z.boolean(),
            internalNotesChanged: z.boolean(),
          })
          .strict(),
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.literal('client.archived'),
        entityType: z.literal('CLIENT'),
        metadata: emptyMetadata,
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.literal('client.reactivated'),
        entityType: z.literal('CLIENT'),
        metadata: emptyMetadata,
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.literal('workspace.settings_updated'),
        entityType: z.literal('ORGANIZATION'),
        metadata: z
          .object({
            nameChanged: z.boolean(),
            timezoneChanged: z.boolean(),
            remindersEnabledChanged: z.boolean(),
          })
          .strict(),
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.literal('membership.revoked'),
        entityType: z.literal('MEMBERSHIP'),
        metadata: z.object({ role: z.enum(['STAFF', 'CLIENT']) }).strict(),
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.literal('auth.owner_registered'),
        entityType: z.literal('ORGANIZATION'),
        metadata: emptyMetadata,
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.literal('auth.login_succeeded'),
        entityType: z.literal('USER'),
        metadata: emptyMetadata,
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.literal('auth.logout_succeeded'),
        entityType: z.literal('USER'),
        metadata: emptyMetadata,
      })
      .strict(),
    z
      .object({
        ...identity,
        action: z.literal('auth.session_replaced'),
        entityType: z.literal('USER'),
        metadata: z
          .object({ reason: z.enum(['LOGIN', 'REGISTRATION', 'INVITATION']) })
          .strict(),
      })
      .strict(),
  ])
  .refine((event) => (event.actorType === 'USER') === (event.actorId !== null));

export type AuditEventInput = z.infer<typeof eventSchema>;
export function parseAuditEvent(input: unknown): AuditEventInput {
  const parsed = eventSchema.safeParse(input);
  if (
    !parsed.success ||
    Buffer.byteLength(JSON.stringify(parsed.data.metadata), 'utf8') > 2048
  )
    throw new Error('Invalid audit event.');
  // Zod constructs a validated object; never persist a spread of the caller's input.
  return parsed.data;
}
