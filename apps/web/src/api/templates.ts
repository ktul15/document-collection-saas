import { z } from 'zod';

export const templateSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  archivedAt: z.iso.datetime().nullable(),
  revision: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export const templateSchema = templateSummarySchema.extend({
  items: z
    .array(
      z.object({
        id: z.uuid(),
        label: z.string(),
        instructions: z.string().nullable(),
        order: z.number().int().nonnegative(),
      }),
    )
    .min(1)
    .max(100),
});
export const templateResponseSchema = z.object({ template: templateSchema });
export type Template = z.infer<typeof templateSchema>;
