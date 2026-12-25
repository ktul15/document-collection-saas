import { z } from 'zod';
import { loginSchema } from './login-schema.js';
import { registrationSchema } from './registration-schema.js';
import { validSessionToken } from './session-token.js';

export const resetRequestSchema = loginSchema.pick({ email: true });
export const resetConfirmSchema = z.strictObject({
  token: z.string().refine(validSessionToken),
  password: registrationSchema.shape.password,
});
