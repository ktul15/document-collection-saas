import { randomBytes, randomUUID } from 'node:crypto';
import net from 'node:net';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import { parseEmail } from '../src/config/email.js';
import type { EnabledEmail } from '../src/config/email.js';
import {
  ConfigurationError,
  parseConfiguration,
} from '../src/config/environment.js';
import {
  decryptPayload,
  encryptPayload,
} from '../src/modules/notifications/payload.js';
import { createSmtpTransport } from '../src/modules/notifications/smtp.js';
import { retryDelay } from '../src/modules/notifications/runner.js';
import { createLogger } from '../src/runtime/logger.js';
import type { Job } from '../src/modules/notifications/store.js';

const secret = randomBytes(32).toString('hex');
const environment = {
  EMAIL_ENABLED: 'true',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '11025',
  EMAIL_FROM: 'sender@example.test',
  EMAIL_PAYLOAD_KEY_ID: 'test',
  EMAIL_PAYLOAD_KEYS: JSON.stringify({ test: secret }),
};
function email(): EnabledEmail {
  const parsed = parseEmail(environment);
  if (!parsed.config.enabled) throw new Error('fixture');
  return parsed.config;
}
const payload = {
  recipient: 'synthetic@example.test',
  token: randomBytes(32).toString('base64url'),
};
describe('email configuration and privacy', () => {
  it('is explicitly disabled by default and rejects malformed enabled configuration', () => {
    expect(parseEmail({}).config).toEqual({ enabled: false });
    expect(
      parseEmail({ EMAIL_ENABLED: 'false', EMAIL_PAYLOAD_KEYS: 'unused' })
        .fields,
    ).toEqual([]);
    for (const extra of [
      { EMAIL_ENABLED: 'yes' },
      { SMTP_HOST: '0.0.0.0' },
      { SMTP_HOST: 'remote.example.test' },
      { SMTP_PORT: '0' },
      { EMAIL_PAYLOAD_KEYS: 'SECRET_BAD_KEYS' },
      { EMAIL_PAYLOAD_KEY_ID: 'unknown' },
      { EMAIL_FROM: 'a@example.test\r\nBcc:b@example.test' },
      { EMAIL_LEASE_MS: '1' },
      { EMAIL_MAX_ATTEMPTS: '11' },
    ]) {
      const result = parseEmail({ ...environment, ...extra });
      expect(result.fields.length).toBeGreaterThan(0);
      expect(JSON.stringify(result)).not.toContain('SECRET_BAD_KEYS');
    }
  });
  it('requires a send deadline that fits bounded shutdown', () => {
    expect(() =>
      parseConfiguration({
        ...environment,
        DATABASE_URL: 'postgresql://dummy:dummy@127.0.0.1:55431/unused',
        CSRF_SECRET: secret,
        EMAIL_SEND_TIMEOUT_MS: '5000',
      }),
    ).toThrow(ConfigurationError);
  });
  it('encrypts with fresh nonces, binds context, rejects tampering and supports retained rotation keys', () => {
    const config = email();
    const encrypted = encryptPayload(config, 'job-context', payload);
    expect(encrypted).not.toContain(payload.token);
    expect(encrypted).not.toContain(payload.recipient);
    expect(encryptPayload(config, 'job-context', payload)).not.toBe(encrypted);
    expect(decryptPayload(config, 'job-context', encrypted)).toEqual(payload);
    expect(() => decryptPayload(config, 'other-context', encrypted)).toThrow(
      'PAYLOAD_INVALID',
    );
    const altered = JSON.parse(encrypted) as { tag: string };
    altered.tag = '0'.repeat(32);
    expect(() =>
      decryptPayload(config, 'job-context', JSON.stringify(altered)),
    ).toThrow('PAYLOAD_INVALID');
    expect(() =>
      decryptPayload(config, 'job-context', 'x'.repeat(4097)),
    ).toThrow('PAYLOAD_INVALID');
    expect(() =>
      encryptPayload(config, 'context', { ...payload, token: 'invalid\r\n' }),
    ).toThrow('PAYLOAD_INVALID');
    const rotated = {
      ...config,
      keyId: 'next',
      keys: { ...config.keys, next: randomBytes(32).toString('hex') },
    };
    expect(decryptPayload(rotated, 'job-context', encrypted)).toEqual(payload);
  });
  it('bounds retries and allowlists operational log fields', () => {
    expect(retryDelay(1, () => 0)).toBe(4000);
    expect(retryDelay(100, () => 1)).toBeLessThanOrEqual(900000);
    const lines: string[] = [];
    const logger = createLogger('worker', (line) => lines.push(line));
    logger('error', 'delivery.failed', {
      code: 'SMTP_TEMPORARY',
      ...{ payload: payload.token },
    });
    expect(lines.join()).not.toContain(payload.token);
  });
});
it('bounds a stalled SMTP connection and aborts active sockets', async () => {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('fixture');
  const config = { ...email(), port: address.port, sendTimeoutMs: 150 };
  const transport = createSmtpTransport(config, 'http://127.0.0.1:5173');
  const job = { id: randomUUID(), eventType: 'SYNTHETIC' } as Job;
  try {
    await expect(
      transport.send(job, payload, new AbortController().signal),
    ).rejects.toThrow('SMTP_TEMPORARY');
    const abort = new AbortController();
    const sending = transport.send(job, payload, abort.signal);
    abort.abort();
    await expect(sending).rejects.toThrow('SMTP_TEMPORARY');
  } finally {
    transport.close();
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it.each(['deadline', 'abort', 'close'] as const)(
  'destroys an active post-DATA socket on %s',
  async (mode) => {
    const sockets = new Set<net.Socket>();
    let reachedData!: () => void;
    const postData = new Promise<void>((resolve) => {
      reachedData = resolve;
    });
    let peerClosed!: () => void;
    const closed = new Promise<void>((resolve) => {
      peerClosed = resolve;
    });
    const server = net.createServer((socket) => {
      sockets.add(socket);
      socket.write('220 synthetic SMTP\r\n');
      let buffer = '';
      let inData = false;
      let trickle: ReturnType<typeof setInterval> | undefined;
      socket.on('error', () => {});
      socket.on('close', () => {
        clearInterval(trickle);
        sockets.delete(socket);
        peerClosed();
      });
      socket.on('data', (chunk) => {
        buffer += chunk.toString();
        if (inData) {
          if (buffer.includes('\r\n.\r\n')) {
            buffer = '';
            reachedData();
            // Keep the socket active so inactivity timeouts cannot mask a failed deadline.
            socket.write('250-synthetic partial response\r\n');
            trickle = setInterval(
              () => socket.write('250-still waiting\r\n'),
              10,
            );
          }
          return;
        }
        while (buffer.includes('\r\n')) {
          const end = buffer.indexOf('\r\n');
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (line.startsWith('EHLO')) socket.write('250 synthetic SMTP\r\n');
          else if (line.startsWith('DATA')) {
            inData = true;
            socket.write('354 send synthetic message\r\n');
            break;
          } else socket.write('250 OK\r\n');
        }
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('fixture');
    const config = { ...email(), port: address.port, sendTimeoutMs: 500 };
    const transport = createSmtpTransport(config, 'http://127.0.0.1:5173');
    const abort = new AbortController();
    const result = transport
      .send(
        { id: randomUUID(), eventType: 'SYNTHETIC' } as Job,
        payload,
        abort.signal,
      )
      .catch((error: unknown) => error);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await postData;
      if (mode === 'abort') abort.abort();
      if (mode === 'close') transport.close();
      expect(await result).toBeInstanceOf(Error);
      await Promise.race([
        closed,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () =>
              reject(
                new Error('SMTP socket remained open after cancellation.'),
              ),
            250,
          );
        }),
      ]);
      expect(sockets.size).toBe(0);
    } finally {
      clearTimeout(timeout);
      transport.close();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);

it('validates bounded event-specific request payloads without bearers or extra fields', () => {
  const config = email();
  const input = { recipient: 'synthetic@example.test' };
  const encrypted = encryptPayload(
    config,
    'request-context',
    input,
    'NEW_REQUEST',
  );
  expect(
    decryptPayload(config, 'request-context', encrypted, 'NEW_REQUEST'),
  ).toEqual(input);
  expect(encrypted).not.toContain(input.recipient);
  expect(() => decryptPayload(config, 'request-context', encrypted)).toThrow(
    'PAYLOAD_INVALID',
  );
  for (const invalid of [
    payload,
    { ...input, notes: 'private' },
    { recipient: 'x'.repeat(321) },
    { recipient: 'a@example.test\r\nBcc:b@example.test' },
  ]) {
    expect(() =>
      encryptPayload(config, 'request-context', invalid, 'NEW_REQUEST'),
    ).toThrow('PAYLOAD_INVALID');
  }
});
