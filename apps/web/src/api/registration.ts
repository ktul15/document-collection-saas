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
    readonly phase: 'preparation' | 'submission' = 'submission',
  ) {
    super('Registration could not be completed.');
  }
}
function responseError(
  response: Response,
  body: unknown,
  phase: 'preparation' | 'submission',
) {
  const parsed = errorSchema.safeParse(body);
  const retry = Number(response.headers.get('Retry-After'));
  return new RegistrationError(
    response.ok ? 0 : response.status,
    phase === 'submission' && parsed.success
      ? parsed.data.error.fields
      : undefined,
    parsed.success ? parsed.data.error.requestId : undefined,
    Number.isFinite(retry) && retry > 0 && retry <= 86400 ? retry : undefined,
    phase,
  );
}
export async function registerOwner(
  input: RegistrationInput,
): Promise<boolean> {
  let bootstrap: Response;
  try {
    bootstrap = await fetch('/api/v1/auth/csrf', {
      credentials: 'include',
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new RegistrationError(
      0,
      undefined,
      undefined,
      undefined,
      'preparation',
    );
  }
  const bootstrapBody: unknown = await bootstrap.json().catch(() => undefined);
  const proof = z
    .object({ csrfToken: z.string().min(1).max(256) })
    .safeParse(bootstrapBody);
  if (!bootstrap.ok || !proof.success)
    throw responseError(bootstrap, bootstrapBody, 'preparation');
  let response: Response;
  try {
    response = await fetch('/api/v1/auth/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': proof.data.csrfToken,
      },
      credentials: 'include',
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    // Do not retain request bodies, arbitrary server text, or raw network errors.
    throw new RegistrationError(0);
  }
  const body: unknown = await response.json().catch(() => undefined);
  const created = successSchema.safeParse(body);
  if (response.status === 201 && created.success) {
    try {
      const me = await fetch('/api/v1/auth/me', {
        credentials: 'include',
        signal: AbortSignal.timeout(15000),
      });
      const identity = z
        .object({ user: z.object({ id: z.string().uuid() }) })
        .safeParse(await me.json());
      return (
        me.ok &&
        identity.success &&
        identity.data.user.id === created.data.user.id
      );
    } catch {
      return false;
    }
  }
  throw responseError(response, body, 'submission');
}
