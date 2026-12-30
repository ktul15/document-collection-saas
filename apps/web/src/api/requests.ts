import { z } from 'zod';
import { ApiError, request } from './session';

export const requestState = z.enum(['OPEN', 'COMPLETED', 'CANCELLED']);
export const requestSummarySchema = z.object({
  id: z.uuid(),
  clientId: z.uuid(),
  client: z.object({ id: z.uuid(), businessName: z.string() }),
  title: z.string(),
  periodLabel: z.string(),
  state: requestState,
  revision: z.number().int().positive(),
  dueAt: z.iso.datetime(),
  dueDateTimezone: z.string(),
  createdAt: z.iso.datetime(),
  progress: z.object({
    approved: z.number().int().nonnegative(),
    total: z.number().int().positive(),
  }),
  overdue: z.boolean(),
});
export const requestDetailSchema = requestSummarySchema.extend({
  instructions: z.string().nullable(),
  completedAt: z.iso.datetime().nullable(),
  cancelledAt: z.iso.datetime().nullable(),
  cancellationReason: z.string().nullable(),
  items: z.array(
    z.object({
      id: z.uuid(),
      label: z.string(),
      instructions: z.string().nullable(),
      order: z.number().int(),
      status: z.enum(['MISSING', 'PENDING_REVIEW', 'REJECTED', 'APPROVED']),
      revision: z.number().int().positive(),
    }),
  ),
});
export type RequestDetail = z.infer<typeof requestDetailSchema>;
export const receiptSchema = z.object({
  request: z.object({ id: z.uuid() }),
  notification: z.object({
    status: z.enum(['QUEUED', 'NO_RECIPIENT', 'EMAIL_UNAVAILABLE']),
  }),
});
export const notificationMessage = {
  QUEUED: 'Request saved. Email queued; delivery is not confirmed.',
  NO_RECIPIENT: 'Request saved. No eligible contact could receive email.',
  EMAIL_UNAVAILABLE:
    'Request saved. Email is disabled; no notification was queued.',
};
export async function requestApi(
  path: string,
  body?: object,
  signal?: AbortSignal,
  method: 'POST' | 'PATCH' = 'POST',
  key?: string,
) {
  try {
    return await request(path, body, signal, method, key);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404 && !signal?.aborted) {
      // Resource absence is not authority loss. Check the workspace once instead
      // of remounting the same missing URL resource on every 404.
      const organizationPath = /^\/organizations\/[^/]+/.exec(path)?.[0];
      if (organizationPath) {
        try {
          await request(organizationPath, undefined, signal);
        } catch (authorityError) {
          if (
            authorityError instanceof ApiError &&
            authorityError.status === 404 &&
            !signal?.aborted
          )
            window.dispatchEvent(new Event('identity-invalid'));
        }
      }
    }
    throw error;
  }
}
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => !v.includes('\0'));
export const dueDateSchema = z.iso
  .date()
  .refine((v) => v >= '0001-01-01' && v < '9999-12-31');
export const creationSchema = z.object({
  clientId: z.uuid(),
  templateId: z.uuid(),
  expectedTemplateRevision: z.number().int().positive(),
  title: text(160).min(1),
  periodLabel: text(160).min(1),
  dueDate: dueDateSchema,
  instructions: text(4000).transform((v) => v || null),
});
export const editSchema = z.object({
  expectedRevision: z.number().int().positive(),
  dueDate: dueDateSchema,
  instructions: text(4000).transform((v) => v || null),
});
export const reasonSchema = text(4000).min(1);
export function localDueDate(
  value: Pick<RequestDetail, 'dueAt' | 'dueDateTimezone'>,
) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: value.dueDateTimezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value.dueAt));
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
}

export const clientRequestSummaryKey = (root: string, clientId: string) =>
  ['client-request-summary', root, clientId] as const;
