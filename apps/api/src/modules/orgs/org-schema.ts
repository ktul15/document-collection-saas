import { z } from 'zod';

export const uuidSchema = z.string().uuid();
function validTimezone(value: string) {
  if (/^[+-]/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
export const settingsSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    timezone: z.string().min(1).max(64).refine(validTimezone).optional(),
    remindersEnabled: z.boolean().optional(),
  })
  .strict()
  .refine((input) => Object.keys(input).length > 0);
const integer = (fallback: number, max: number, min: number) =>
  z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().min(min).max(max))
    .default(fallback);
export const membersQuerySchema = z
  .object({
    limit: integer(20, 100, 1),
    offset: integer(0, 1000000, 0),
    role: z.enum(['OWNER', 'STAFF', 'CLIENT']).optional(),
    status: z.enum(['ACTIVE', 'REVOKED']).optional(),
  })
  .strict();
export type SettingsInput = z.infer<typeof settingsSchema>;
export type MembersQuery = z.infer<typeof membersQuerySchema>;
