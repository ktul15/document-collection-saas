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
          .object({ reason: z.enum(['LOGIN', 'REGISTRATION']) })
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
