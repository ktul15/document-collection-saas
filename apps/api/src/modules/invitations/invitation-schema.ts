import { z } from 'zod';
import { registrationSchema } from '../auth/registration-schema.js';
import { validSessionToken } from '../auth/session-token.js';

export const createInvitationSchema = z.discriminatedUnion('role', [
  z.strictObject({
    email: registrationSchema.shape.email,
    role: z.literal('STAFF'),
  }),
  z.strictObject({
    email: registrationSchema.shape.email,
    role: z.literal('CLIENT'),
    clientId: z.uuid(),
  }),
]);
export const acceptInvitationSchema = z.union([
  z.strictObject({ token: z.string().refine(validSessionToken) }),
  z.strictObject({
    token: z.string().refine(validSessionToken),
    name: registrationSchema.shape.name,
    password: registrationSchema.shape.password,
  }),
]);
export const invitationsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
});
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;
export type InvitationsQuery = z.infer<typeof invitationsQuerySchema>;
