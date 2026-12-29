import nodemailer from 'nodemailer';
import type { EnabledEmail } from '../../config/email.js';
import { DeliveryError, type MailPayload } from './payload.js';
import type { Job } from './store.js';
export interface MailTransport {
  send(job: Job, payload: MailPayload, signal: AbortSignal): Promise<void>;
  close(): void;
}
export function createSmtpTransport(
  config: EnabledEmail,
  appOrigin: string,
): MailTransport {
  const active = new Set<ReturnType<typeof nodemailer.createTransport>>();
  let closed = false;
  return {
    async send(job, payload, signal) {
      if (closed || signal.aborted) throw new DeliveryError('SMTP_TEMPORARY');
      const isRequest = job.eventType === 'NEW_REQUEST';
      const route = isRequest
        ? '/workspace'
        : job.eventType === 'PASSWORD_RESET'
          ? '/password-reset/confirm'
          : '/invitations/accept';
      const link = new URL(route, appOrigin);
      // Fragment avoids ordinary HTTP access logs; future acceptance UIs consume it.
      if (!isRequest) {
        if (!payload.token) throw new DeliveryError('PAYLOAD_INVALID');
        link.hash = new URLSearchParams({ token: payload.token }).toString();
      }
      const subject = isRequest
        ? 'A document request is available'
        : job.eventType === 'PASSWORD_RESET'
          ? 'Reset your password'
          : job.eventType === 'SYNTHETIC'
            ? 'Synthetic delivery test'
            : 'Workspace invitation';
      // A dedicated single-message pool supports forced cancellation of active sends.
      const smtp = nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: false,
        ignoreTLS: true,
        pool: true,
        maxConnections: 1,
        maxMessages: 1,
        connectionTimeout: config.sendTimeoutMs,
        greetingTimeout: config.sendTimeoutMs,
        socketTimeout: config.sendTimeoutMs,
        socketCloseTimeout: 0,
        maxRequeues: 0,
        logger: false,
        debug: false,
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      active.add(smtp);
      let timer: ReturnType<typeof setTimeout> | undefined;
      let abort: () => void = () => {};
      const interrupted = new Promise<never>((_, reject) => {
        abort = () => {
          smtp.close({ force: true });
          reject(new DeliveryError('SMTP_TEMPORARY'));
        };
        signal.addEventListener('abort', abort, { once: true });
        timer = setTimeout(abort, config.sendTimeoutMs);
      });
      try {
        const send = smtp.sendMail({
          from: config.from,
          to: payload.recipient,
          subject,
          text: isRequest
            ? `${subject}\n\nSign in to your workspace to view available requests.\n\n${link.href}`
            : `${subject}\n\n${link.href}\n\nThis link expires. If you did not expect this message, ignore it.`,
          messageId: `<${job.id}@document-collection.invalid>`,
        });
        const info = await Promise.race([send, interrupted]);
        if (info.rejected.length || !info.accepted.length)
          throw new DeliveryError('SMTP_PERMANENT');
      } catch (error) {
        if (error instanceof DeliveryError) throw error;
        const code =
          error && typeof error === 'object' && 'responseCode' in error
            ? Number(error.responseCode)
            : 0;
        throw new DeliveryError(
          code >= 500 && code < 600 ? 'SMTP_PERMANENT' : 'SMTP_TEMPORARY',
        );
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        smtp.close({ force: true });
        active.delete(smtp);
      }
    },
    close() {
      closed = true;
      for (const smtp of active) smtp.close({ force: true });
      active.clear();
    },
  };
}
