import { z } from 'zod';

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((value) => !value.includes('\0'));
const optionalText = text(4000)
  .transform((value) => value || null)
  .nullable();
const items = z
  .array(
    z
      .object({
        label: text(160).min(1),
        instructions: optionalText.optional(),
      })
      .strict(),
  )
  .min(1)
  .max(100)
  .refine(
    (rows) =>
      new Set(rows.map((row) => row.label.toLowerCase())).size === rows.length,
  );
export const createTemplateSchema = z
  .object({
    name: text(160).min(1),
    description: optionalText.optional(),
    items,
  })
  .strict();
export const editTemplateSchema = createTemplateSchema
  .partial()
  .extend({
    expectedRevision: z.number().int().min(1).max(2147483646),
  })
  .refine((value) =>
    Object.keys(value).some((key) => key !== 'expectedRevision'),
  );
export const archiveTemplateSchema = z.object({}).strict().optional();
const integer = (fallback: number, min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().min(min).max(max))
    .default(fallback);
export const templatesQuerySchema = z
  .object({
    search: text(160).default(''),
    status: z.enum(['active', 'archived', 'all']).default('active'),
    limit: integer(20, 1, 100),
    offset: integer(0, 0, 1000000),
  })
  .strict();
export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;
export type EditTemplateInput = z.infer<typeof editTemplateSchema>;
export type TemplatesQuery = z.infer<typeof templatesQuerySchema>;
