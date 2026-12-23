import { z } from 'zod';

export const registrationSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().max(320).email(),
  password: z.string().min(15).max(128),
  organizationName: z.string().trim().min(1).max(160),
});
export type RegistrationInput = z.infer<typeof registrationSchema>;
