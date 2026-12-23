import { beforeEach, expect, it, vi } from 'vitest';
import { createDatabase } from '../src/infrastructure/database/connection.js';
import { testConfiguration } from './helpers.js';

const pool = vi.hoisted(() => ({
  query: vi.fn<(sql: string) => Promise<unknown>>(),
  disconnect: vi.fn<() => Promise<void>>(),
  end: vi.fn<() => Promise<void>>(),
  on: vi.fn<(event: string, listener: () => void) => void>(),
}));
vi.mock('pg', () => ({
  default: {
    Pool: class {
      query = pool.query;
      end = pool.end;
      on = pool.on;
    },
  },
}));

vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: class {} }));
vi.mock('../src/generated/prisma/client.js', () => ({
  PrismaClient: class {
    $disconnect = pool.disconnect;
  },
}));

beforeEach(() => {
  pool.query.mockReset().mockResolvedValue(undefined);
  pool.end.mockReset().mockResolvedValue(undefined);
  pool.on.mockReset();
  pool.disconnect.mockReset().mockResolvedValue(undefined);
});

it('coalesces concurrent readiness queries and permits a later fresh check', async () => {
  let finish!: () => void;
  pool.query.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const database = createDatabase(testConfiguration(), vi.fn());
  const first = database.check();
  const second = database.check();
  expect(first).toBe(second);
  expect(pool.query).toHaveBeenCalledOnce();
  finish();
  await first;
  await database.check();
  expect(pool.query).toHaveBeenCalledTimes(2);
  await database.close();
});

it('closes the pool once and refuses checks after shutdown begins', async () => {
  const database = createDatabase(testConfiguration(), vi.fn());
  const first = database.close();
  expect(database.close()).toBe(first);
  await first;
  expect(pool.end).toHaveBeenCalledOnce();
  expect(pool.disconnect).toHaveBeenCalledOnce();
  await expect(database.check()).rejects.toThrow('closing');
  expect(pool.query).not.toHaveBeenCalled();
});

it('handles idle pool errors with a safe event instead of an unhandled error', () => {
  const logger = vi.fn();
  createDatabase(testConfiguration(), logger);
  expect(pool.on).toHaveBeenCalledWith('error', expect.any(Function));
  const listener = pool.on.mock.calls[0]?.[1];
  listener?.();
  expect(logger).toHaveBeenCalledWith('error', 'database.pool_error');
});

it('still closes its owned pool if Prisma disconnect fails', async () => {
  pool.disconnect.mockRejectedValueOnce(new Error('disconnect failed'));
  const database = createDatabase(testConfiguration(), vi.fn());
  await expect(database.close()).rejects.toThrow('disconnect failed');
  expect(pool.end).toHaveBeenCalledOnce();
});
