import { afterEach, expect, it, vi } from 'vitest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createIdempotencyCleanup } from '../src/modules/requests/idempotency-cleanup.js';
afterEach(() => vi.useRealTimers());
it('drains an active cleanup and prevents overlapping scans or work after stop', async () => {
  vi.useFakeTimers();
  let finish!: (count: number) => void;
  const execute = vi.fn(
    () =>
      new Promise<number>((resolve) => {
        finish = resolve;
      }),
  );
  const runner = createIdempotencyCleanup(
    { $executeRaw: execute } as unknown as PrismaClient,
    vi.fn(),
  );
  runner.start();
  runner.start();
  await vi.advanceTimersByTimeAsync(180000);
  expect(execute).toHaveBeenCalledTimes(1);
  const stopped = runner.stop();
  finish(0);
  await stopped;
  await vi.advanceTimersByTimeAsync(180000);
  runner.start();
  expect(execute).toHaveBeenCalledTimes(1);
});
it('retries cleanup failures on the next minute and forceClose cancels polling', async () => {
  vi.useFakeTimers();
  const logger = vi.fn();
  const execute = vi
    .fn()
    .mockRejectedValueOnce(new Error('PRIVATE'))
    .mockResolvedValue(0);
  const runner = createIdempotencyCleanup(
    { $executeRaw: execute } as unknown as PrismaClient,
    logger,
  );
  runner.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(logger).toHaveBeenCalledExactlyOnceWith(
    'error',
    'idempotency.cleanup_failed',
  );
  await vi.advanceTimersByTimeAsync(60000);
  expect(execute).toHaveBeenCalledTimes(2);
  runner.forceClose();
  await vi.advanceTimersByTimeAsync(180000);
  expect(execute).toHaveBeenCalledTimes(2);
});
