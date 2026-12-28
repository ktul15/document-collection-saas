import { z } from 'zod';
import { ApiError, request } from './session';

export const clientSchema = z.object({
  id: z.uuid(),
  businessName: z.string(),
  referenceCode: z.string().nullable(),
  contactName: z.string().nullable(),
  contactEmail: z.string().nullable(),
  contactPhone: z.string().nullable(),
  internalNotes: z.string().nullable(),
  archivedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Client = z.infer<typeof clientSchema>;
export const contactSchema = z.object({
  id: z.uuid(),
  status: z.enum(['ACTIVE', 'REVOKED']),
  createdAt: z.iso.datetime(),
  user: z.object({ id: z.uuid(), displayName: z.string(), email: z.string() }),
});
export function pageSchema<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    total: z.number().int().nonnegative(),
    limit: z.number().int().positive().max(100),
    offset: z.number().int().nonnegative(),
  });
}
export async function clientRequest(
  path: string,
  body?: object,
  signal?: AbortSignal,
  method: 'POST' | 'PATCH' | 'DELETE' = 'POST',
) {
  try {
    return await request(path, body, signal, method);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404 && !signal?.aborted)
      window.dispatchEvent(new Event('identity-invalid'));
    throw error;
  }
}
