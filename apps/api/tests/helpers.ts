import { vi } from 'vitest';
import { parseConfiguration } from '../src/config/environment.js';
import type { Database } from '../src/infrastructure/database/connection.js';
import { createLogger } from '../src/runtime/logger.js';

export const testConfiguration = () =>
  parseConfiguration({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:55431/unused',
  });

export function dependencies() {
  const lines: string[] = [];
  const database: Database = {
    check: vi.fn(() => Promise.resolve()),
    close: vi.fn(() => Promise.resolve()),
  };
  return {
    config: testConfiguration(),
    registerOwner:
      vi.fn<
        import('../src/modules/auth/registration-service.js').RegisterOwner
      >(),
    database,
    logger: createLogger('api', (line) => lines.push(line)),
    lines,
  };
}
