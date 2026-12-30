import { z } from 'zod';
const timestamp = z.iso.datetime({ offset: true }).refine((v) => {
  const year = new Date(v).getUTCFullYear();
  return Number(v.slice(0, 4)) >= 1 && year >= 1 && year <= 9999;
});
const navigationSchema = z
  .object({
    request: z.uuid().optional(),
    search: z
      .string()
      .trim()
      .max(160)
      .refine((v) => !v.includes('\0'))
      .optional(),
    status: z.enum(['all', 'OPEN', 'COMPLETED', 'CANCELLED']).optional(),
    clientId: z.uuid().optional(),
    dueFrom: timestamp.optional(),
    dueTo: timestamp.optional(),
    offset: z
      .string()
      .regex(/^\d+$/)
      .transform(Number)
      .pipe(z.number().int().min(0).max(1000000))
      .optional(),
  })
  .strict()
  .refine(
    (v) => !v.dueFrom || !v.dueTo || new Date(v.dueFrom) <= new Date(v.dueTo),
  );
export function parseRequestNavigation(params: URLSearchParams) {
  const duplicate = [...params.keys()].some(
    (key) => params.getAll(key).length > 1,
  );
  return duplicate
    ? navigationSchema.safeParse({ invalid: true })
    : navigationSchema.safeParse(Object.fromEntries(params));
}
