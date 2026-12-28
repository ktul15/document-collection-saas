import { z } from 'zod';
import { contactSchema } from './clients';

export const settingsSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  timezone: z.string(),
  remindersEnabled: z.boolean(),
});
export const memberSchema = contactSchema.extend({
  role: z.enum(['OWNER', 'STAFF', 'CLIENT']),
  clientId: z.uuid().nullable(),
});
export const invitationSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  role: z.enum(['STAFF', 'CLIENT']),
  clientId: z.uuid().nullable(),
  expiresAt: z.iso.datetime(),
  consumedAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export const settingsInput = z.object({
  name: z.string().trim().min(1).max(160),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine((value) => {
      if (/^[+-]/.test(value)) return false;
      try {
        new Intl.DateTimeFormat('en', { timeZone: value });
        return true;
      } catch {
        return false;
      }
    }),
  remindersEnabled: z.boolean(),
});
