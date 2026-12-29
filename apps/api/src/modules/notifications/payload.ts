import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { ConfigurationError } from '../../config/environment.js';
import type { EnabledEmail } from '../../config/email.js';

export class DeliveryError extends Error {
  constructor(
    readonly code:
      | 'EMAIL_UNAVAILABLE'
      | 'EVENT_CONFLICT'
      | 'PAYLOAD_INVALID'
      | 'UNSUPPORTED_EVENT'
      | 'SMTP_TEMPORARY'
      | 'SMTP_PERMANENT',
  ) {
    super(code);
  }
}
export const payloadSchema = z
  .object({
    recipient: z
      .email()
      .max(320)
      .refine((v) => !/[\r\n]/.test(v)),
    token: z.string().regex(/^[A-Za-z0-9_-]{32,256}$/),
  })
  .strict();
export const requestPayloadSchema = payloadSchema
  .omit({ token: true })
  .strict();
export type TokenPayload = z.infer<typeof payloadSchema>;
export type MailPayload =
  TokenPayload | (z.infer<typeof requestPayloadSchema> & { token?: never });
export const eventPayloadSchema = (eventType: string) =>
  eventType === 'NEW_REQUEST' ? requestPayloadSchema : payloadSchema;
const envelopeSchema = z
  .object({
    v: z.literal(1),
    keyId: z.string().regex(/^[a-zA-Z0-9_-]{1,32}$/),
    iv: z.string().regex(/^[0-9a-f]{24}$/),
    tag: z.string().regex(/^[0-9a-f]{32}$/),
    data: z.string().regex(/^[0-9a-f]+$/),
  })
  .strict();
export function encryptPayload(
  config: EnabledEmail,
  context: string,
  input: MailPayload,
  eventType = 'INVITATION',
): string {
  const result = eventPayloadSchema(eventType).safeParse(input);
  if (!result.success) throw new DeliveryError('PAYLOAD_INVALID');
  const key = config.keys[config.keyId];
  if (!key) throw new DeliveryError('PAYLOAD_INVALID');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(result.data), 'utf8'),
    cipher.final(),
  ]);
  return JSON.stringify({
    v: 1,
    keyId: config.keyId,
    iv: iv.toString('hex'),
    tag: cipher.getAuthTag().toString('hex'),
    data: data.toString('hex'),
  });
}
export function decryptPayload(
  config: EnabledEmail,
  context: string,
  payload: string,
): TokenPayload;
export function decryptPayload(
  config: EnabledEmail,
  context: string,
  payload: string,
  eventType: string,
): MailPayload;
export function decryptPayload(
  config: EnabledEmail,
  context: string,
  payload: string,
  eventType = 'INVITATION',
): MailPayload {
  try {
    if (Buffer.byteLength(payload) > 4096) throw new Error();
    const e = envelopeSchema.parse(JSON.parse(payload));
    const key = config.keys[e.keyId];
    if (!key) throw new ConfigurationError(['EMAIL_PAYLOAD_KEYS']);
    const decipher = createDecipheriv(
      'aes-256-gcm',
      Buffer.from(key, 'hex'),
      Buffer.from(e.iv, 'hex'),
    );
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(e.tag, 'hex'));
    const data = Buffer.concat([
      decipher.update(Buffer.from(e.data, 'hex')),
      decipher.final(),
    ]);
    return eventPayloadSchema(eventType).parse(
      JSON.parse(data.toString('utf8')),
    );
  } catch (error) {
    if (error instanceof ConfigurationError) throw error;
    throw new DeliveryError('PAYLOAD_INVALID');
  }
}
