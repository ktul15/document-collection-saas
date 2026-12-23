import { z } from 'zod';

export const registrationSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1, 'Enter your name.')
    .max(120, 'Use at most 120 characters.'),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(320, 'Use at most 320 characters.')
    .email('Enter a valid email address.'),
  password: z
    .string()
    .min(15, 'Use at least 15 characters.')
    .max(128, 'Use at most 128 characters.'),
  organizationName: z
    .string()
    .trim()
    .min(1, 'Enter your organization name.')
    .max(160, 'Use at most 160 characters.'),
});
export type RegistrationInput = z.infer<typeof registrationSchema>;
const registrationFields = [
  'name',
  'email',
  'password',
  'organizationName',
] as const;
const errorSchema = z.object({
  error: z.object({
    code: z.string(),
    requestId: z.string().uuid().optional(),
    fields: z.array(z.enum(registrationFields)).optional(),
  }),
});
const successSchema = z.object({
  user: z.object({ id: z.string().uuid() }),
  organization: z.object({ id: z.string().uuid() }),
  membership: z.object({
    id: z.string().uuid(),
    role: z.literal('OWNER'),
    status: z.literal('ACTIVE'),
  }),
});
export class RegistrationError extends Error {
  constructor(
    readonly status: number,
    readonly fields: readonly (typeof registrationFields)[number][] = [],
    readonly requestId?: string,
    readonly retryAfter?: number,
  ) {
    super('Registration could not be completed.');
  }
}
export async function registerOwner(input: RegistrationInput): Promise<void> {
  let response: Response;
  try {
    response = await fetch('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    // Do not retain request bodies, arbitrary server text, or raw network errors.
    throw new RegistrationError(0);
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (response.status === 201 && successSchema.safeParse(body).success) return;
  const parsed = errorSchema.safeParse(body);
  const retry = Number(response.headers.get('Retry-After'));
  throw new RegistrationError(
    response.ok ? 0 : response.status,
    parsed.success ? parsed.data.error.fields : undefined,
    parsed.success ? parsed.data.error.requestId : undefined,
    Number.isFinite(retry) && retry > 0 && retry <= 86400 ? retry : undefined,
  );
}
