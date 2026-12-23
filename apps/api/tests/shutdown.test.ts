import { afterEach, expect, it, vi } from 'vitest';
import { createShutdown } from '../src/runtime/shutdown.js';
import { createLogger } from '../src/runtime/logger.js';

afterEach(() => {
  vi.useRealTimers();
});

it('marks shutdown once, awaits resource cleanup, and detaches its signal listeners', async () => {
  const initial = process.listenerCount('SIGTERM');
  let finish!: () => void;
  const closed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const close = vi.fn(() => closed);
  const exit = vi.fn();
  const shutdown = createShutdown({
    close,
    exit,
    forceClose: vi.fn(),
    logger: vi.fn(),
    timeoutMs: 1000,
  });
  shutdown.installSignalHandlers();
  const first = shutdown.stop();
  expect(shutdown.isShuttingDown()).toBe(true);
  expect(shutdown.stop()).toBe(first);
  expect(close).toHaveBeenCalledOnce();
  finish();
  await first;
  expect(process.listenerCount('SIGTERM')).toBe(initial);
  expect(exit).not.toHaveBeenCalled();
});

it('forces termination at a bounded deadline instead of hanging on resources', async () => {
  vi.useFakeTimers();
  let finish!: () => void;
  const close = () =>
    new Promise<void>((resolve) => {
      finish = resolve;
    });
  const forceClose = vi.fn();
  const exit = vi.fn();
  const shutdown = createShutdown({
    close,
    forceClose,
    exit,
    logger: vi.fn(),
    timeoutMs: 100,
  });
  const completion = shutdown.stop();
  await vi.advanceTimersByTimeAsync(100);
  expect(forceClose).toHaveBeenCalledOnce();
  expect(exit).toHaveBeenCalledWith(1);
  finish();
  await completion;
});

it('fails closed if cleanup rejects, without logging the raw exception', async () => {
  const lines: string[] = [];
  const exit = vi.fn();
  const markFailure = vi.fn();
  const forceClose = vi.fn();
  const shutdown = createShutdown({
    close: () => Promise.reject(new Error('SECRET_POOL_ERROR')),
    forceClose,
    exit,
    markFailure,
    logger: createLogger('worker', (line) => lines.push(line)),
    timeoutMs: 1000,
  });
  await shutdown.stop();
  expect(markFailure).toHaveBeenCalledOnce();
  expect(forceClose).toHaveBeenCalledOnce();
  expect(exit).toHaveBeenCalledWith(1);
  expect(lines.join('')).not.toContain('SECRET_POOL_ERROR');
});

it('logging drops properties outside the explicit safe-field allowlist', () => {
  const lines: string[] = [];
  const logger = createLogger('api', (line) => lines.push(line));
  const unsafe = {
    requestId: 'server-generated-id',
    rawRequest: 'SECRET_REQUEST_DATA',
  };
  logger('info', 'http.completed', unsafe);
  expect(lines.join('')).not.toContain('SECRET_REQUEST_DATA');
});
