import { z } from 'zod';

const boundedText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((value) => !value.includes('\0'));
const nullableText = (max: number) =>
  boundedText(max)
    .transform((value) => value || null)
    .nullable();
const fields = {
  businessName: boundedText(160).min(1),
  referenceCode: nullableText(80).optional(),
  contactName: nullableText(120).optional(),
  contactEmail: nullableText(320)
    .transform((v) => v?.toLowerCase() ?? null)
    .pipe(z.string().email().nullable())
    .optional(),
  contactPhone: nullableText(64).optional(),
  internalNotes: nullableText(4000).optional(),
};
export const createClientSchema = z.object(fields).strict();
export const editClientSchema = createClientSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0);
const integer = (fallback: number, min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().min(min).max(max))
    .default(fallback);
const pagination = {
  limit: integer(20, 1, 100),
  offset: integer(0, 0, 1000000),
};
export const clientsQuerySchema = z
  .object({
    ...pagination,
    search: boundedText(160).default(''),
    status: z.enum(['active', 'archived', 'all']).default('active'),
  })
  .strict();
export const contactsQuerySchema = z
  .object({
    ...pagination,
    status: z.enum(['ACTIVE', 'REVOKED', 'all']).default('ACTIVE'),
  })
  .strict();
export const emptyBodySchema = z.object({}).strict().optional();
export type CreateClientInput = z.infer<typeof createClientSchema>;
export type EditClientInput = z.infer<typeof editClientSchema>;
export type ClientsQuery = z.infer<typeof clientsQuerySchema>;
export type ContactsQuery = z.infer<typeof contactsQuerySchema>;
