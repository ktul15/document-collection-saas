import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assertIntegrationTarget,
  verificationSettings,
} from '../../../../infra/postgres/prisma.js';
import { parseConfiguration } from '../../src/config/environment.js';
import { createDatabase } from '../../src/infrastructure/database/connection.js';

let pool: pg.Pool;
let persistence: ReturnType<typeof createDatabase>;

beforeAll(async () => {
  if (process.env.NODE_ENV !== 'test')
    throw new Error('Integration mode must be test.');
  const expected = verificationSettings().testUrl;
  const target = process.env.TEST_DATABASE_URL ?? '';
  assertIntegrationTarget(target, expected, process.env.NODE_ENV);
  const config = parseConfiguration({
    NODE_ENV: 'test',
    DATABASE_URL: target,
    DB_QUERY_TIMEOUT_MS: '3000',
  });
  pool = new pg.Pool({
    connectionString: target,
    max: 1,
    connectionTimeoutMillis: 1000,
    query_timeout: 3000,
    statement_timeout: 3000,
    options: '',
  });
  persistence = createDatabase(config, () => undefined);
  await persistence.check();
});
afterAll(async () => {
  await persistence?.close();
  await pool?.end();
});

async function transaction(action: (client: pg.PoolClient) => Promise<void>) {
  const client = await pool.connect();
  await client.query('BEGIN');
  try {
    await action(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}
async function user(client: pg.PoolClient) {
  return (
    await client.query<{ id: string }>(
      "INSERT INTO users(normalized_email,display_name,password_hash) VALUES('synthetic@example.test','Synthetic User','SYNTHETIC_HASH_ONLY') RETURNING id",
    )
  ).rows[0]!.id;
}
async function org(client: pg.PoolClient) {
  return (
    await client.query<{ id: string }>(
      "INSERT INTO organizations(name) VALUES('Synthetic Firm') RETURNING id",
    )
  ).rows[0]!.id;
}

it('stores DB-generated UUIDs, UTC instants and intended defaults', async () =>
  transaction(async (client) => {
    const id = await user(client);
    const organization = await org(client);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const result = await client.query<{
      timezone: string;
      reminders_enabled: boolean;
    }>('SELECT timezone,reminders_enabled FROM organizations WHERE id=$1', [
      organization,
    ]);
    expect(result.rows[0]).toEqual({
      timezone: 'UTC',
      reminders_enabled: true,
    });
    const types = await client.query<{
      data_type: string;
      datetime_precision: number;
    }>(
      "SELECT data_type,datetime_precision FROM information_schema.columns WHERE table_name='sessions' AND column_name='expires_at'",
    );
    expect(types.rows[0]).toEqual({
      data_type: 'timestamp with time zone',
      datetime_precision: 3,
    });
    const dates = await client.query<{ expires_at: Date }>(
      "INSERT INTO sessions(user_id,token_hash,created_at,expires_at) VALUES($1,$2,'2026-01-01T00:00:00Z','2027-01-02T12:00:00+05:30') RETURNING expires_at",
      [id, 'a'.repeat(64)],
    );
    expect(dates.rows[0]!.expires_at.toISOString()).toBe(
      '2027-01-02T06:30:00.000Z',
    );
  }));

it('rejects duplicate normalized emails', async () =>
  transaction(async (client) => {
    await user(client);
    await expect(
      client.query(
        "INSERT INTO users(normalized_email,display_name,password_hash) VALUES('synthetic@example.test','Another','TEST_HASH')",
      ),
    ).rejects.toMatchObject({ code: '23505' });
  }));
it.each([
  'UPPER@example.test',
  ' leading@example.test',
  'with space@example.test',
  '',
])('rejects non-normalized/empty email: %s', async (email) =>
  transaction(async (client) => {
    await expect(
      client.query(
        "INSERT INTO users(normalized_email,display_name,password_hash) VALUES($1,'Name','TEST_HASH')",
        [email],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  }),
);
it.each(['display_name', 'password_hash'])('rejects empty %s', async (field) =>
  transaction(async (client) => {
    const query =
      field === 'display_name'
        ? "INSERT INTO users(normalized_email,display_name,password_hash) VALUES('a@example.test','   ','TEST_HASH')"
        : "INSERT INTO users(normalized_email,display_name,password_hash) VALUES('a@example.test','Name','')";
    await expect(client.query(query)).rejects.toMatchObject({ code: '23514' });
  }),
);
it('rejects null required fields and invalid status values', async () => {
  await transaction(async (c) => {
    await expect(
      c.query(
        "INSERT INTO users(normalized_email,display_name,password_hash) VALUES(NULL,'Name','TEST_HASH')",
      ),
    ).rejects.toMatchObject({ code: '23502' });
  });
  await transaction(async (c) => {
    await expect(
      c.query(
        "INSERT INTO users(normalized_email,display_name,password_hash,status) VALUES('a@example.test','Name','TEST_HASH','INVALID')",
      ),
    ).rejects.toMatchObject({ code: '22P02' });
  });
});
it('enforces one membership per organization/user, including revoked rows', async () =>
  transaction(async (c) => {
    const u = await user(c),
      o = await org(c);
    await c.query(
      "INSERT INTO memberships(user_id,organization_id,role,status) VALUES($1,$2,'OWNER','REVOKED')",
      [u, o],
    );
    await expect(
      c.query(
        "INSERT INTO memberships(user_id,organization_id,role) VALUES($1,$2,'STAFF')",
        [u, o],
      ),
    ).rejects.toMatchObject({ code: '23505' });
  }));
it.each(['user', 'organization'])(
  'rejects an invalid %s reference',
  async (which) =>
    transaction(async (c) => {
      const u = await user(c),
        o = await org(c);
      await expect(
        c.query(
          "INSERT INTO memberships(user_id,organization_id,role) VALUES($1,$2,'OWNER')",
          [
            which === 'user' ? '00000000-0000-0000-0000-000000000001' : u,
            which === 'organization'
              ? '00000000-0000-0000-0000-000000000002'
              : o,
          ],
        ),
      ).rejects.toMatchObject({ code: '23503' });
    }),
);
it('cannot create an unscoped client membership before M2', async () =>
  transaction(async (c) => {
    const u = await user(c),
      o = await org(c);
    await expect(
      c.query(
        "INSERT INTO memberships(user_id,organization_id,role) VALUES($1,$2,'CLIENT')",
        [u, o],
      ),
    ).rejects.toMatchObject({ code: '22P02' });
  }));
it.each(['user', 'organization'])(
  'restricts deletion of a referenced %s',
  async (which) =>
    transaction(async (c) => {
      const u = await user(c),
        o = await org(c);
      await c.query(
        "INSERT INTO memberships(user_id,organization_id,role) VALUES($1,$2,'OWNER')",
        [u, o],
      );
      await expect(
        c.query(
          which === 'user'
            ? 'DELETE FROM users WHERE id=$1'
            : 'DELETE FROM organizations WHERE id=$1',
          [which === 'user' ? u : o],
        ),
      ).rejects.toMatchObject({ code: '23001' });
    }),
);
it('rejects duplicate session hashes', async () =>
  transaction(async (c) => {
    const u = await user(c);
    await c.query(
      "INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",
      [u, 'b'.repeat(64)],
    );
    await expect(
      c.query(
        "INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '2 hours')",
        [u, 'b'.repeat(64)],
      ),
    ).rejects.toMatchObject({ code: '23505' });
  }));
it.each(['raw-bearer-token', 'A'.repeat(64)])(
  'rejects a non-canonical session hash',
  async (hash) =>
    transaction(async (c) => {
      const u = await user(c);
      await expect(
        c.query(
          "INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",
          [u, hash],
        ),
      ).rejects.toMatchObject({ code: '23514' });
    }),
);
it('rejects invalid session chronology and invalid users', async () => {
  await transaction(async (c) => {
    const u = await user(c);
    await expect(
      c.query(
        "INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()-interval '1 hour')",
        [u, 'c'.repeat(64)],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
  await transaction(async (c) => {
    await expect(
      c.query(
        "INSERT INTO sessions(user_id,token_hash,expires_at) VALUES('00000000-0000-0000-0000-000000000003',$1,now()+interval '1 hour')",
        ['c'.repeat(64)],
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });
});
it('has lookup/expiry indexes and only the initial feature tables', async () => {
  const indexes = await pool.query<{ indexname: string }>(
    "SELECT indexname FROM pg_indexes WHERE schemaname='public'",
  );
  expect(indexes.rows.map((r) => r.indexname)).toEqual(
    expect.arrayContaining([
      'users_normalized_email_key',
      'memberships_user_status_idx',
      'sessions_token_hash_key',
      'sessions_expires_at_idx',
      'sessions_user_expiry_idx',
    ]),
  );
  const tables = await pool.query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
  );
  expect(tables.rows.map((r) => r.tablename)).toEqual([
    '_prisma_migrations',
    'memberships',
    'organizations',
    'sessions',
    'users',
  ]);
});

class RollbackProbe extends Error {}
it('supports typed four-model Prisma writes and rolls back the whole unit of work', async () => {
  await expect(
    persistence.client.$transaction(async (tx) => {
      const u = await tx.user.create({
        data: {
          email: 'transaction@example.test',
          displayName: 'Synthetic User',
          passwordHash: 'SYNTHETIC_HASH_ONLY',
        },
      });
      const o = await tx.organization.create({
        data: { name: 'Synthetic Firm' },
      });
      const m = await tx.membership.create({
        data: { userId: u.id, organizationId: o.id, role: 'OWNER' },
      });
      const s = await tx.session.create({
        data: {
          userId: u.id,
          tokenHash: 'd'.repeat(64),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      expect(m.status).toBe('ACTIVE');
      expect(s.userId).toBe(u.id);
      expect(u.createdAt).toBeInstanceOf(Date);
      throw new RollbackProbe();
    }),
  ).rejects.toBeInstanceOf(RollbackProbe);
  expect(
    await persistence.client.user.count({
      where: { email: 'transaction@example.test' },
    }),
  ).toBe(0);
  expect(await persistence.client.organization.count()).toBe(0);
  expect(await persistence.client.membership.count()).toBe(0);
  expect(await persistence.client.session.count()).toBe(0);
});

describe('test login isolation', () => {
  it('cannot connect to the development database', async () => {
    const target = new URL(verificationSettings().testUrl);
    target.pathname = '/document_collection_dev';
    const client = new pg.Client({
      connectionString: target.toString(),
      connectionTimeoutMillis: 1000,
    });
    try {
      await expect(client.connect()).rejects.toMatchObject({ code: '42501' });
    } finally {
      await client.end();
    }
  });
});

it.each(['name', 'timezone'])('rejects blank organization %s', async (field) =>
  transaction(async (c) => {
    const query =
      field === 'name'
        ? "INSERT INTO organizations(name) VALUES('   ')"
        : "INSERT INTO organizations(name,timezone) VALUES('Synthetic Firm','   ')";
    await expect(c.query(query)).rejects.toMatchObject({ code: '23514' });
  }),
);
it('rejects an invalid membership status', async () =>
  transaction(async (c) => {
    const u = await user(c),
      o = await org(c);
    await expect(
      c.query(
        "INSERT INTO memberships(user_id,organization_id,role,status) VALUES($1,$2,'OWNER','INVALID')",
        [u, o],
      ),
    ).rejects.toMatchObject({ code: '22P02' });
  }));
it('restricts deletion of a session user and rejects invalid revocation chronology', async () => {
  await transaction(async (c) => {
    const u = await user(c);
    await c.query(
      "INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",
      [u, 'e'.repeat(64)],
    );
    await expect(
      c.query('DELETE FROM users WHERE id=$1', [u]),
    ).rejects.toMatchObject({ code: '23001' });
  });
  await transaction(async (c) => {
    const u = await user(c);
    await expect(
      c.query(
        "INSERT INTO sessions(user_id,token_hash,expires_at,revoked_at) VALUES($1,$2,now()+interval '1 hour',now()-interval '1 day')",
        [u, 'e'.repeat(64)],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});
