import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { z } from 'zod';
import { uploadSettings, type UploadConfig } from './uploads.js';
import { parseStorage, type StorageConfig } from './storage.js';
import { parseEmail, type EmailConfig } from './email.js';

export class ConfigurationError extends Error {
  constructor(readonly fields: readonly string[]) {
    super('Invalid runtime configuration.');
  }
}

function validDatabaseUrl(value: string) {
  try {
    const url = new URL(value);
    return (
      ['postgres:', 'postgresql:'].includes(url.protocol) &&
      Boolean(
        url.hostname &&
        decodeURIComponent(url.username) &&
        decodeURIComponent(url.password),
      ) &&
      Boolean(decodeURIComponent(url.pathname.slice(1))) &&
      (!url.port || Number(url.port) > 0) &&
      !url.hash
    );
  } catch {
    return false;
  }
}

function validOrigin(value: string) {
  try {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      url.pathname === '/' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

const schema = z
  .object({
    CSRF_SECRET: z.string().regex(/^[0-9a-f]{64}$/),
    SESSION_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(2592000)
      .default(604800),
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    DATABASE_URL: z.string().min(1).refine(validDatabaseUrl),
    API_HOST: z
      .enum(['127.0.0.1', '0.0.0.0', '::1', '::'])
      .default('127.0.0.1'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    APP_ORIGIN: z.string().refine(validOrigin).default('http://127.0.0.1:5173'),
    DB_CONNECT_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(10000)
      .default(1000),
    DB_QUERY_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(10000)
      .default(1000),
    SHUTDOWN_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(30000)
      .default(5000),
  })
  .superRefine((value, context) => {
    if (!validOrigin(value.APP_ORIGIN)) return;
    const origin = new URL(value.APP_ORIGIN);
    if (
      origin.protocol === 'http:' &&
      !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['APP_ORIGIN'],
        message: 'Local HTTP only.',
      });
    }
    if (
      value.NODE_ENV === 'production' &&
      !value.APP_ORIGIN.startsWith('https:')
    ) {
      context.addIssue({
        code: 'custom',
        path: ['APP_ORIGIN'],
        message: 'HTTPS required.',
      });
    }
  });

export interface RuntimeConfig {
  uploads?: UploadConfig;
  email: EmailConfig;
  storage: StorageConfig;
  csrfSecret: string;
  sessionTtlSeconds: number;
  environment: 'development' | 'test' | 'production';
  databaseUrl: string;
  host: string;
  port: number;
  appOrigin: string;
  dbConnectTimeoutMs: number;
  dbQueryTimeoutMs: number;
  shutdownTimeoutMs: number;
}

export function parseConfiguration(
  environment: Record<string, string | undefined>,
): RuntimeConfig {
  const uploads = uploadSettings.safeParse(environment);
  if (!uploads.success)
    throw new ConfigurationError(
      uploads.error.issues.map((issue) => String(issue.path[0])),
    );
  const storage = parseStorage(environment);
  if (storage.fields.length) throw new ConfigurationError(storage.fields);
  const email = parseEmail(environment);
  if (email.fields.length) throw new ConfigurationError(email.fields);
  const result = schema.safeParse(environment);
  if (!result.success) {
    throw new ConfigurationError([
      ...new Set(result.error.issues.map((issue) => String(issue.path[0]))),
    ]);
  }
  const value = result.data;
  if (
    email.config.enabled &&
    email.config.sendTimeoutMs + 1000 >= value.SHUTDOWN_TIMEOUT_MS
  )
    throw new ConfigurationError([
      'EMAIL_SEND_TIMEOUT_MS',
      'SHUTDOWN_TIMEOUT_MS',
    ]);
  return {
    uploads: uploads.data,
    email: email.config,
    storage: storage.config,
    csrfSecret: value.CSRF_SECRET,
    sessionTtlSeconds: value.SESSION_TTL_SECONDS,
    environment: value.NODE_ENV,
    databaseUrl: value.DATABASE_URL,
    host: value.API_HOST,
    port: value.API_PORT,
    appOrigin: new URL(value.APP_ORIGIN).origin,
    dbConnectTimeoutMs: value.DB_CONNECT_TIMEOUT_MS,
    dbQueryTimeoutMs: value.DB_QUERY_TIMEOUT_MS,
    shutdownTimeoutMs: value.SHUTDOWN_TIMEOUT_MS,
  };
}

// Source and compiled config modules have the same depth below the repository root.
export const rootEnvironmentFile = fileURLToPath(
  new URL('../../../../.env', import.meta.url),
);

export function loadConfiguration(
  environment: Record<string, string | undefined> = process.env,
  envFile = rootEnvironmentFile,
): RuntimeConfig {
  let fileEnvironment: Record<string, string | undefined> = {};
  try {
    fileEnvironment = parseEnv(readFileSync(envFile, 'utf8'));
  } catch (error) {
    if (!(
      error instanceof Error &&
      'code' in error &&
      error.code === 'ENOENT'
    )) {
      throw new ConfigurationError(['ENV_FILE']);
    }
  }
  const overrides = Object.fromEntries(
    Object.entries(environment).filter(([, value]) => value !== undefined),
  );
  return parseConfiguration({ ...fileEnvironment, ...overrides });
}
