import { ConfigurationError } from '../../config/environment.js';
import type { EnabledEmail } from '../../config/email.js';
import type { Persistence } from '../../infrastructure/database/connection.js';
import type { Logger } from '../../runtime/logger.js';
import { decryptPayload, DeliveryError } from './payload.js';
import {
  assertPayloadKeys,
  claimJob,
  finishJob,
  jobContext,
  ownsClaim,
  recoverJobs,
  type EligibilityHandler,
  type Job,
  type Lane,
} from './store.js';
import type { MailTransport } from './smtp.js';
export type HandlerRegistry = Partial<
  Record<
    | 'tenant:INVITATION'
    | 'tenant:NEW_REQUEST'
    | 'tenant:SYNTHETIC'
    | 'account:PASSWORD_RESET',
    EligibilityHandler
  >
>;
function handlerFor(
  registry: HandlerRegistry,
  job: Job,
): EligibilityHandler | undefined {
  if (job.lane === 'account')
    return job.eventType === 'PASSWORD_RESET'
      ? registry['account:PASSWORD_RESET']
      : undefined;
  if (job.eventType === 'NEW_REQUEST') return registry['tenant:NEW_REQUEST'];
  if (job.eventType === 'INVITATION') return registry['tenant:INVITATION'];
  if (job.eventType === 'SYNTHETIC') return registry['tenant:SYNTHETIC'];
}
export const retryDelay = (
  attempt: number,
  random: () => number = Math.random,
) =>
  Math.min(
    900000,
    5000 *
      2 ** Math.min(10, Math.max(0, attempt - 1)) *
      (0.8 + Math.max(0, Math.min(1, random())) * 0.4),
  );
export function createDeliveryRunner(
  database: Persistence,
  config: EnabledEmail,
  transport: MailTransport,
  handlers: HandlerRegistry,
  logger: Logger,
  random: () => number = Math.random,
  onConfigurationFailure: (error: ConfigurationError) => void = () => {},
) {
  const abort = new AbortController();
  let nextLane: Lane = 'tenant';
  let active: Promise<boolean> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopping = false;
  let configurationFailure: ConfigurationError | undefined;
  async function runOne(): Promise<boolean> {
    if (configurationFailure) throw configurationFailure;
    if (stopping) return false;
    await database.client.$transaction((tx) => assertPayloadKeys(tx, config));
    const lanes: Lane[] =
      nextLane === 'tenant' ? ['tenant', 'account'] : ['account', 'tenant'];
    nextLane = lanes[1]!;
    for (const lane of lanes) {
      await database.client.$transaction((tx) => recoverJobs(tx, lane));
      if (stopping) return false;
      const job = await database.client.$transaction(async (tx) => {
        const claimed = await claimJob(tx, lane, config);
        if (claimed && handlerFor(handlers, claimed)) {
          try {
            decryptPayload(
              config,
              jobContext(claimed),
              claimed.payload ?? '',
              claimed.eventType,
            );
          } catch (error) {
            // A producer may commit a new-key job after the preflight check.
            // Roll back this claim so a configuration mismatch consumes no attempt.
            if (error instanceof ConfigurationError) throw error;
          }
        }
        return claimed;
      });
      if (!job) continue;
      if (stopping) return false; // Recover the claim; do not start SMTP during shutdown.
      try {
        const handler = handlerFor(handlers, job);
        if (!handler) throw new DeliveryError('UNSUPPORTED_EVENT');
        const payload = decryptPayload(
          config,
          jobContext(job),
          job.payload ?? '',
          job.eventType,
        );
        const eligible = await database.client.$transaction(async (tx) => {
          if (!(await ownsClaim(tx, job))) return false;
          return handler(tx, job, payload);
        });
        if (!eligible) {
          await database.client.$transaction((tx) =>
            finishJob(tx, job, 'SKIPPED'),
          );
          return true;
        }
        if (
          stopping ||
          !(await database.client.$transaction((tx) => ownsClaim(tx, job)))
        )
          return false;
        await transport.send(job, payload, abort.signal);
        const acknowledged = await database.client.$transaction((tx) =>
          finishJob(tx, job, 'SENT'),
        );
        if (acknowledged) logger('info', 'delivery.completed');
        else logger('error', 'delivery.failed', { code: 'CLAIM_LOST' });
      } catch (error) {
        if (stopping) return false;
        // Unknown/database exceptions leave claims recoverable; never mark them skipped.
        if (!(error instanceof DeliveryError)) throw error;
        await database.client.$transaction((tx) =>
          finishJob(
            tx,
            job,
            error.code === 'SMTP_TEMPORARY' ? 'PENDING' : 'FAILED',
            error.code,
            Math.round(retryDelay(job.attempts, random)),
          ),
        );
        logger('error', 'delivery.failed', { code: error.code });
      }
      return true;
    }
    return false;
  }
  function tick(): Promise<boolean> {
    if (configurationFailure) return Promise.reject(configurationFailure);
    active ??= runOne()
      .catch((error: unknown) => {
        if (error instanceof ConfigurationError) {
          configurationFailure = error;
          stopping = true;
          clearTimeout(timer);
          transport.close();
          logger('error', 'configuration.invalid', { fields: error.fields });
          // Queue a lifecycle stop after this active promise can settle.
          setImmediate(() => onConfigurationFailure(error));
        }
        throw error;
      })
      .finally(() => {
        active = undefined;
      });
    return active;
  }
  async function poll() {
    try {
      await tick();
    } catch (error) {
      if (!(error instanceof ConfigurationError))
        logger('error', 'delivery.failed', { code: 'QUEUE_UNAVAILABLE' });
    }
    if (!stopping)
      timer = setTimeout(() => {
        void poll();
      }, config.pollMs);
  }
  return {
    tick,
    start() {
      if (!stopping && !active && !timer) void poll();
    },
    async stop() {
      stopping = true;
      clearTimeout(timer);
      try {
        await active;
      } finally {
        transport.close();
      }
    },
    forceClose() {
      stopping = true;
      clearTimeout(timer);
      abort.abort();
      transport.close();
    },
  };
}
