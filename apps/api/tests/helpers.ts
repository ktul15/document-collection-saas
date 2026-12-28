import { randomBytes } from 'node:crypto';
import { vi } from 'vitest';
import { parseConfiguration } from '../src/config/environment.js';
import type { Database } from '../src/infrastructure/database/connection.js';
import { createLogger } from '../src/runtime/logger.js';

export const testConfiguration = () =>
  parseConfiguration({
    NODE_ENV: 'test',
    CSRF_SECRET: randomBytes(32).toString('hex'),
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
    sessions: {
      findSession: vi
        .fn<
          import('../src/modules/auth/session-service.js').SessionService['findSession']
        >()
        .mockResolvedValue(null),
      login:
        vi.fn<
          import('../src/modules/auth/session-service.js').SessionService['login']
        >(),
      logout: vi
        .fn<
          import('../src/modules/auth/session-service.js').SessionService['logout']
        >()
        .mockResolvedValue(undefined),
    },
    clients: {
      list: vi.fn<
        import('../src/modules/clients/client-service.js').ClientService['list']
      >(),
      details:
        vi.fn<
          import('../src/modules/clients/client-service.js').ClientService['details']
        >(),
      contacts:
        vi.fn<
          import('../src/modules/clients/client-service.js').ClientService['contacts']
        >(),
      create:
        vi.fn<
          import('../src/modules/clients/client-service.js').ClientService['create']
        >(),
      edit: vi.fn<
        import('../src/modules/clients/client-service.js').ClientService['edit']
      >(),
      setArchived:
        vi.fn<
          import('../src/modules/clients/client-service.js').ClientService['setArchived']
        >(),
    },
    organizations: {
      auditEvents:
        vi.fn<
          import('../src/modules/orgs/org-service.js').OrganizationService['auditEvents']
        >(),
      details:
        vi.fn<
          import('../src/modules/orgs/org-service.js').OrganizationService['details']
        >(),
      members:
        vi.fn<
          import('../src/modules/orgs/org-service.js').OrganizationService['members']
        >(),
      settings:
        vi.fn<
          import('../src/modules/orgs/org-service.js').OrganizationService['settings']
        >(),
      revoke:
        vi.fn<
          import('../src/modules/orgs/org-service.js').OrganizationService['revoke']
        >(),
    },
    database,
    logger: createLogger('api', (line) => lines.push(line)),
    lines,
  };
}
