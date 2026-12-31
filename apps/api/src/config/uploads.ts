import { z } from 'zod';

const positive = (fallback: number, max = 2147483647) =>
  z.coerce.number().int().min(1).max(max).default(fallback);
export const uploadSettings = z.object({
  UPLOAD_TIMEOUT_MS: positive(60000, 120000),
  UPLOAD_PROCESS_CONCURRENCY: positive(4, 64),
  UPLOAD_USER_CONCURRENCY: positive(2, 64),
  UPLOAD_TENANT_CONCURRENCY: positive(8, 256),
  UPLOAD_USER_ATTEMPTS_PER_HOUR: positive(30, 10000),
  UPLOAD_TENANT_ATTEMPTS_PER_HOUR: positive(300, 100000),
  UPLOAD_USER_BYTES_PER_HOUR: positive(104857600),
  UPLOAD_TENANT_BYTES_PER_HOUR: positive(1073741824),
});
export type UploadConfig = z.infer<typeof uploadSettings>;
export const defaultUploadConfig = uploadSettings.parse({});
