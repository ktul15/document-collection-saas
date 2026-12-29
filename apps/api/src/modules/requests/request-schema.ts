import { createHash } from 'node:crypto';
import { z } from 'zod';
import { uuidSchema } from '../orgs/org-schema.js';

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((value) => !value.includes('\0'));
export const idempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9._:-]{1,160}$/);
export const createRequestSchema = z
  .object({
    clientId: uuidSchema.transform((value) => value.toLowerCase()),
    templateId: uuidSchema.transform((value) => value.toLowerCase()),
    expectedTemplateRevision: z.number().int().min(1).max(2147483647),
    title: text(160).min(1),
    periodLabel: text(160).min(1),
    dueDate: z.iso
      .date()
      .refine((value) => value >= '0001-01-01' && value < '9999-12-31'),
    instructions: text(4000)
      .nullable()
      .optional()
      .transform((value) => value || null),
  })
  .strict();
export type CreateRequestInput = z.infer<typeof createRequestSchema>;
export function requestFingerprint(input: CreateRequestInput) {
  // Fixed field order; callers pass validated/normalized input, never raw JSON.
  return createHash('sha256')
    .update(
      JSON.stringify([
        input.clientId,
        input.templateId,
        input.expectedTemplateRevision,
        input.title,
        input.periodLabel,
        input.dueDate,
        input.instructions,
      ]),
    )
    .digest('hex');
}

const expectedRevision = z.number().int().min(1).max(2147483647);
export const editRequestSchema = z
  .object({
    expectedRevision,
    dueDate: createRequestSchema.shape.dueDate.optional(),
    instructions: text(4000)
      .nullable()
      .optional()
      .transform((value) => (value === undefined ? undefined : value || null)),
  })
  .strict()
  .refine(
    (value) => value.dueDate !== undefined || value.instructions !== undefined,
  );
export const cancelRequestSchema = z
  .object({
    expectedRevision,
    reason: text(4000).min(1),
  })
  .strict();
export type EditRequestInput = z.infer<typeof editRequestSchema>;
export type CancelRequestInput = z.infer<typeof cancelRequestSchema>;
