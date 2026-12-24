import { z } from 'zod';
export const loginSchema = z.strictObject({
  email: z.string().trim().toLowerCase().max(320).email(),
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;
