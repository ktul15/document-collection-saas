import { z } from 'zod';

const enabledSchema = z.object({
  EMAIL_ENABLED: z.enum(['true', 'false']).default('false'),
});
const smtpSchema = z
  .object({
    SMTP_HOST: z.enum(['127.0.0.1', '::1']),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535),
    EMAIL_FROM: z
      .email()
      .max(320)
      .refine((s) => !/[\r\n]/.test(s)),
    EMAIL_PAYLOAD_KEY_ID: z.string().regex(/^[a-zA-Z0-9_-]{1,32}$/),
    EMAIL_PAYLOAD_KEYS: z
      .string()
      .transform((value, ctx) => {
        try {
          return JSON.parse(value) as unknown;
        } catch {
          ctx.addIssue({ code: 'custom', message: 'Invalid keys.' });
          return z.NEVER;
        }
      })
      .pipe(
        z
          .record(
            z.string().regex(/^[a-zA-Z0-9_-]{1,32}$/),
            z.string().regex(/^[0-9a-f]{64}$/),
          )
          .refine(
            (keys) =>
              Object.keys(keys).length >= 1 && Object.keys(keys).length <= 8,
          ),
      ),
    EMAIL_POLL_MS: z.coerce.number().int().min(100).max(60000).default(5000),
    EMAIL_LEASE_MS: z.coerce
      .number()
      .int()
      .min(30000)
      .max(300000)
      .default(60000),
    EMAIL_SEND_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(20000)
      .default(2000),
    EMAIL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
  })
  .superRefine((value, ctx) => {
    if (!Object.hasOwn(value.EMAIL_PAYLOAD_KEYS, value.EMAIL_PAYLOAD_KEY_ID))
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_PAYLOAD_KEYS'],
        message: 'Missing active key.',
      });
  });
export type EnabledEmail = {
  enabled: true;
  host: string;
  port: number;
  from: string;
  keyId: string;
  keys: Record<string, string>;
  pollMs: number;
  leaseMs: number;
  sendTimeoutMs: number;
  maxAttempts: number;
};
export type EmailConfig = { enabled: false } | EnabledEmail;
export function parseEmail(environment: Record<string, string | undefined>): {
  config: EmailConfig;
  fields: string[];
} {
  const flag = enabledSchema.safeParse(environment);
  if (!flag.success)
    return { config: { enabled: false }, fields: ['EMAIL_ENABLED'] };
  if (flag.data.EMAIL_ENABLED === 'false')
    return { config: { enabled: false }, fields: [] };
  const parsed = smtpSchema.safeParse(environment);
  if (!parsed.success)
    return {
      config: { enabled: false },
      fields: [...new Set(parsed.error.issues.map((i) => String(i.path[0])))],
    };
  const v = parsed.data;
  return {
    fields: [],
    config: {
      enabled: true,
      host: v.SMTP_HOST,
      port: v.SMTP_PORT,
      from: v.EMAIL_FROM,
      keyId: v.EMAIL_PAYLOAD_KEY_ID,
      keys: v.EMAIL_PAYLOAD_KEYS,
      pollMs: v.EMAIL_POLL_MS,
      leaseMs: v.EMAIL_LEASE_MS,
      sendTimeoutMs: v.EMAIL_SEND_TIMEOUT_MS,
      maxAttempts: v.EMAIL_MAX_ATTEMPTS,
    },
  };
}
