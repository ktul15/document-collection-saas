import { z } from 'zod';

const role = z.enum(['OWNER', 'STAFF', 'CLIENT']);
const organization = z.object({
  id: z.uuid(),
  name: z.string(),
  timezone: z.string(),
});
export const identitySchema = z.object({
  user: z.object({ id: z.uuid(), email: z.string(), displayName: z.string() }),
  session: z.object({ expiresAt: z.iso.datetime() }),
  workspaces: z.array(
    z.object({
      organization,
      membership: z.object({ id: z.uuid(), role }),
    }),
  ),
});
export type Identity = z.infer<typeof identitySchema>;
export const workspaceSchema = z.object({
  organization,
  membership: z.object({ id: z.uuid(), role, clientId: z.uuid().nullable() }),
});
export type Workspace = z.infer<typeof workspaceSchema>;
const safeError = z.object({
  error: z.object({
    code: z.string(),
    requestId: z.uuid().optional(),
    fields: z.array(z.string()).optional(),
  }),
});
export class ApiError extends Error {
  constructor(
    readonly status = 0,
    readonly code = '',
    readonly fields: string[] = [],
    readonly requestId?: string,
    readonly retryAfter?: number,
  ) {
    super('The request could not be completed.');
  }
}
export async function request(
  path: string,
  body?: object,
  signal?: AbortSignal,
  method: 'POST' | 'PATCH' | 'DELETE' = 'POST',
  idempotencyKey?: string,
): Promise<unknown> {
  let response: Response;
  try {
    let csrfToken: string | undefined;
    if (body !== undefined) {
      const proof = z
        .object({ csrfToken: z.string().min(1).max(256) })
        .safeParse(await request('/auth/csrf', undefined, signal));
      if (!proof.success) throw new ApiError();
      csrfToken = proof.data.csrfToken;
    }
    response = await fetch(`/api/v1${path}`, {
      credentials: 'include',
      cache: 'no-store',
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000),
      ...(body !== undefined
        ? {
            method,
            headers: {
              'Content-Type': 'application/json',
              'X-CSRF-Token': csrfToken!,
              ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
            },
            body: JSON.stringify(body),
          }
        : {}),
    });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError();
  }
  const data: unknown =
    response.status === 204
      ? undefined
      : await response.json().catch(() => undefined);
  if (!response.ok) {
    const parsed = safeError.safeParse(data);
    const retry = Number(response.headers.get('Retry-After'));
    if (
      (response.status === 401 || response.status === 403) &&
      path !== '/auth/me'
    )
      window.dispatchEvent(new Event('identity-invalid'));
    throw new ApiError(
      response.status,
      parsed.success ? parsed.data.error.code : '',
      parsed.success ? parsed.data.error.fields : undefined,
      parsed.success ? parsed.data.error.requestId : undefined,
      Number.isFinite(retry) && retry > 0 && retry <= 86400 ? retry : undefined,
    );
  }
  if (path === '/auth/login' && !identitySchema.safeParse(data).success)
    throw new ApiError();
  if (
    (path === '/auth/logout' || path === '/auth/password-reset/confirm') &&
    response.status !== 204
  )
    throw new ApiError();
  if (
    path === '/auth/password-reset/request' &&
    (response.status !== 202 ||
      !z
        .object({
          message: z.literal(
            'If the account is eligible, a password reset email will be sent.',
          ),
        })
        .safeParse(data).success)
  )
    throw new ApiError();
  if (
    path === '/invitations/accept' &&
    !z
      .object({
        user: z.object({ id: z.uuid() }),
        organizationId: z.uuid(),
        membership: z.object({
          id: z.uuid(),
          role,
          status: z.literal('ACTIVE'),
        }),
      })
      .safeParse(data).success
  )
    throw new ApiError();
  return data;
}
export function failureMessage(
  error: unknown,
  operation: 'general' | 'recovery' = 'general',
): string {
  if (!(error instanceof ApiError))
    return 'We could not confirm the result. Please try again.';
  if (error.status === 429)
    return `Too many attempts. ${error.retryAfter ? `Wait ${Math.ceil(error.retryAfter / 60)} minute(s)` : 'Wait before trying again'}.`;
  if (error.status === 503)
    return operation === 'recovery'
      ? 'Password recovery is unavailable. It requires configured email delivery. Please try again later.'
      : 'This service is temporarily unavailable. Please try again later.';
  if (error.code === 'INVALID_CREDENTIALS')
    return 'Email or password is incorrect, or this account is unavailable.';
  if (error.code === 'INVITATION_INVALID')
    return 'This invitation cannot be accepted. Check the invited account or ask your firm for a new link.';
  if (error.code === 'PASSWORD_RESET_INVALID')
    return 'This reset link is invalid, expired, or already used. Request a new link.';
  if (error.status === 422)
    return 'Check the highlighted fields and try again.';
  if (error.status === 403)
    return 'Access was denied. Check your account and try again.';
  return 'We could not confirm the result. Check your connection before trying again.';
}
