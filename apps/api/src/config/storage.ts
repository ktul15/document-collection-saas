import { z } from 'zod';

const settings = z.object({
  STORAGE_ENDPOINT: z.url().refine((value) => {
    const url = new URL(value);
    return (
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === '/' &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' &&
          ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
    );
  }),
  STORAGE_REGION: z
    .string()
    .regex(/^[a-z0-9-]{1,64}$/)
    .default('us-east-1'),
  STORAGE_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),
  STORAGE_ACCESS_KEY: z.string().min(16).max(128),
  STORAGE_SECRET_KEY: z.string().min(32).max(128),
  STORAGE_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(100)
    .max(120000)
    .default(30000),
  STORAGE_MAX_FILE_BYTES: z.coerce
    .number()
    .int()
    .min(1)
    .max(20971520)
    .default(20971520),
});
export type StorageConfig =
  | { enabled: false }
  | ({ enabled: true } & {
      endpoint: string;
      region: string;
      bucket: string;
      accessKey: string;
      secretKey: string;
      timeoutMs: number;
      maxFileBytes: number;
    });
export function parseStorage(environment: Record<string, string | undefined>): {
  config: StorageConfig;
  fields: string[];
} {
  if (
    environment.STORAGE_ENABLED === undefined ||
    environment.STORAGE_ENABLED === 'false'
  )
    return { config: { enabled: false }, fields: [] };
  if (environment.STORAGE_ENABLED !== 'true')
    return { config: { enabled: false }, fields: ['STORAGE_ENABLED'] };
  const result = settings.safeParse(environment);
  if (!result.success)
    return {
      config: { enabled: false },
      fields: [
        ...new Set(result.error.issues.map((issue) => String(issue.path[0]))),
      ],
    };
  const v = result.data;
  if (
    environment.NODE_ENV === 'production' &&
    !v.STORAGE_ENDPOINT.startsWith('https:')
  )
    return { config: { enabled: false }, fields: ['STORAGE_ENDPOINT'] };
  return {
    fields: [],
    config: {
      enabled: true,
      endpoint: v.STORAGE_ENDPOINT,
      region: v.STORAGE_REGION,
      bucket: v.STORAGE_BUCKET,
      accessKey: v.STORAGE_ACCESS_KEY,
      secretKey: v.STORAGE_SECRET_KEY,
      timeoutMs: v.STORAGE_TIMEOUT_MS,
      maxFileBytes: v.STORAGE_MAX_FILE_BYTES,
    },
  };
}
