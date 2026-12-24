import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { clearTestData, openTestPersistence } from '../support/postgres.js';
import type { createDatabase } from '../../src/infrastructure/database/connection.js';

let persistence: ReturnType<typeof createDatabase>;
let pool: pg.Pool;
beforeAll(async () => {
  const opened = await openTestPersistence();
  persistence = opened.persistence;
  pool = new pg.Pool({
    connectionString: opened.config.databaseUrl,
    max: 3,
    connectionTimeoutMillis: 1000,
    statement_timeout: 3000,
    query_timeout: 4000,
    options: '',
  });
});
afterEach(async () => {
  await clearTestData(persistence);
});
afterAll(async () => {
  await pool?.end();
  await persistence?.close();
});

async function fixture() {
  const db = persistence.client;
  const org = await db.organization.create({
    data: { name: 'Synthetic Firm' },
  });
  const other = await db.organization.create({
    data: { name: 'Synthetic Other Firm' },
  });
  const user = await db.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      displayName: 'Synthetic Contact',
      passwordHash: 'SYNTHETIC_HASH_ONLY',
    },
  });
  const client = await db.client.create({
    data: { organizationId: org.id, businessName: 'Synthetic Business' },
  });
  return { org, other, user, client };
}
async function rejected(
  sql: string,
  values: unknown[],
  constraint: string,
  code = '23514',
) {
  await expect(pool.query(sql, values)).rejects.toMatchObject({
    code,
    constraint,
  });
}

it('persists standalone clients, optional details, shared contacts and distinct organization memberships', async () => {
  const { org, other, user, client } = await fixture();
  expect(client.archivedAt).toBeNull();
  expect(client.contactEmail).toBeNull();
  expect(client.createdAt).toBeInstanceOf(Date);
  const second = await persistence.client.client.create({
    data: {
      organizationId: other.id,
      businessName: client.businessName,
      referenceCode: 'DEMO',
      contactName: 'Synthetic Contact',
      contactEmail: 'contact@example.test',
      contactPhone: '+1 555 0100',
      internalNotes: 'Synthetic internal note',
    },
  });
  await persistence.client.membership.createMany({
    data: [
      {
        organizationId: org.id,
        userId: user.id,
        clientId: client.id,
        role: 'CLIENT',
      },
      {
        organizationId: other.id,
        userId: user.id,
        clientId: second.id,
        role: 'CLIENT',
      },
    ],
  });
  const contact = await persistence.client.user.create({
    data: {
      email: 'second@example.test',
      displayName: 'Synthetic Second Contact',
      passwordHash: 'SYNTHETIC_HASH_ONLY',
    },
  });
  await persistence.client.membership.create({
    data: {
      organizationId: org.id,
      userId: contact.id,
      clientId: client.id,
      role: 'CLIENT',
    },
  });
  const stored = await persistence.client.client.findUniqueOrThrow({
    where: { id: client.id },
    include: { memberships: true, organization: true },
  });
  expect(stored.memberships).toHaveLength(2);
  expect(stored.organization.id).toBe(org.id);
  expect(
    await persistence.client.membership.findMany({
      where: { userId: user.id },
      include: { client: true },
    }),
  ).toHaveLength(2);
});

it.each(['ACTIVE', 'REVOKED'])(
  'enforces role/client pairing on inserts and updates for %s',
  async (status) => {
    const { org, user, client } = await fixture();
    for (const role of ['OWNER', 'STAFF', 'CLIENT']) {
      const badClient = role === 'CLIENT' ? null : client.id;
      await rejected(
        'INSERT INTO memberships(organization_id,user_id,role,status,client_id) VALUES($1,$2,$3,$4,$5)',
        [org.id, user.id, role, status, badClient],
        'memberships_role_client_check',
      );
    }
    const m = await persistence.client.membership.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        role: 'CLIENT',
        clientId: client.id,
        status: status as 'ACTIVE' | 'REVOKED',
      },
    });
    for (const assignment of ["role='OWNER'", "role='STAFF'", 'client_id=NULL'])
      await rejected(
        `UPDATE memberships SET ${assignment} WHERE id=$1`,
        [m.id],
        'memberships_role_client_check',
      );
    await pool.query(
      "UPDATE memberships SET role='STAFF',client_id=NULL WHERE id=$1",
      [m.id],
    );
    await rejected(
      "UPDATE memberships SET role='CLIENT' WHERE id=$1",
      [m.id],
      'memberships_role_client_check',
    );
  },
);

it('rejects missing/cross-tenant references on insert and update', async () => {
  const { org, other, user, client } = await fixture();
  for (const [orgId, clientId] of [
    [other.id, client.id],
    [org.id, randomUUID()],
  ])
    await rejected(
      "INSERT INTO memberships(organization_id,user_id,role,client_id) VALUES($1,$2,'CLIENT',$3)",
      [orgId, user.id, clientId],
      'memberships_organization_id_client_id_fkey',
      '23503',
    );
  const m = await persistence.client.membership.create({
    data: {
      organizationId: org.id,
      userId: user.id,
      role: 'CLIENT',
      clientId: client.id,
    },
  });
  await rejected(
    'UPDATE memberships SET organization_id=$1 WHERE id=$2',
    [other.id, m.id],
    'memberships_organization_id_client_id_fkey',
    '23503',
  );
  const foreign = await persistence.client.client.create({
    data: { organizationId: other.id, businessName: 'Synthetic Foreign' },
  });
  await rejected(
    'UPDATE memberships SET client_id=$1 WHERE id=$2',
    [foreign.id, m.id],
    'memberships_organization_id_client_id_fkey',
    '23503',
  );
});

it('restricts deletion and key changes, including revoked references', async () => {
  const { org, other, user, client } = await fixture();
  await persistence.client.membership.create({
    data: {
      organizationId: org.id,
      userId: user.id,
      role: 'CLIENT',
      clientId: client.id,
      status: 'REVOKED',
    },
  });
  await rejected(
    'DELETE FROM clients WHERE id=$1',
    [client.id],
    'memberships_organization_id_client_id_fkey',
    '23001',
  );
  await rejected(
    'UPDATE clients SET id=$1 WHERE id=$2',
    [randomUUID(), client.id],
    'memberships_organization_id_client_id_fkey',
    '23001',
  );
  await rejected(
    'UPDATE clients SET organization_id=$1 WHERE id=$2',
    [other.id, client.id],
    'memberships_organization_id_client_id_fkey',
    '23001',
  );
  await rejected(
    'DELETE FROM organizations WHERE id=$1',
    [org.id],
    'memberships_organization_id_fkey',
    '23001',
  );
  await persistence.client.client.create({
    data: { organizationId: other.id, businessName: 'Synthetic Standalone' },
  });
  await rejected(
    'DELETE FROM organizations WHERE id=$1',
    [other.id],
    'clients_organization_id_fkey',
    '23001',
  );
});

it('archive/reactivation preserves membership identity and revoked state', async () => {
  const { org, user, client } = await fixture();
  const m = await persistence.client.membership.create({
    data: {
      organizationId: org.id,
      userId: user.id,
      role: 'CLIENT',
      clientId: client.id,
      status: 'REVOKED',
    },
  });
  await persistence.client.client.update({
    where: { id: client.id },
    data: { archivedAt: new Date() },
  });
  await persistence.client.client.update({
    where: { id: client.id },
    data: { archivedAt: null },
  });
  expect(
    await persistence.client.membership.findUnique({ where: { id: m.id } }),
  ).toEqual(m);
  await rejected(
    "INSERT INTO memberships(organization_id,user_id,role) VALUES($1,$2,'OWNER')",
    [org.id, user.id],
    'memberships_organization_user_key',
    '23505',
  );
  const reactivated = await persistence.client.membership.update({
    where: { id: m.id },
    data: { status: 'ACTIVE' },
  });
  expect(reactivated.id).toBe(m.id);
  expect(reactivated.clientId).toBe(client.id);
  await rejected(
    "INSERT INTO memberships(organization_id,user_id,role,client_id) VALUES($1,$2,'CLIENT',$3)",
    [org.id, user.id, client.id],
    'memberships_organization_user_key',
    '23505',
  );
});

it.each([
  'business_name',
  'reference_code',
  'contact_name',
  'contact_email',
  'contact_phone',
  'internal_notes',
])('rejects whitespace-only %s', async (field) => {
  const { client } = await fixture();
  for (const value of ['', '   ', '\t', '\n', ' \t\r\n ']) {
    await rejected(
      `UPDATE clients SET ${field}=$1 WHERE id=$2`,
      [value, client.id],
      `clients_${field}_check`,
    );
  }
});
it('enforces required values and detail lengths', async () => {
  const { org, client } = await fixture();
  await expect(
    pool.query(
      'INSERT INTO clients(organization_id,business_name) VALUES($1,NULL)',
      [org.id],
    ),
  ).rejects.toMatchObject({ code: '23502' });
  await expect(
    pool.query('UPDATE clients SET business_name=$1 WHERE id=$2', [
      'x'.repeat(161),
      client.id,
    ]),
  ).rejects.toMatchObject({ code: '22001' });
  await rejected(
    'UPDATE clients SET internal_notes=$1 WHERE id=$2',
    ['x'.repeat(8001), client.id],
    'clients_internal_notes_length_check',
  );
});
it('rolls back accompanying client writes when membership scope fails', async () => {
  const { other, user } = await fixture();
  const id = randomUUID();
  let clientInserted = false;
  await expect(
    persistence.client.$transaction(async (tx) => {
      const c = await tx.client.create({
        data: {
          id,
          organizationId: other.id,
          businessName: 'Synthetic Rollback',
        },
      });
      clientInserted = c.id === id;
      await tx.membership.create({
        data: {
          organizationId: other.id,
          userId: user.id,
          role: 'STAFF',
          clientId: c.id,
        },
      });
    }),
  ).rejects.toMatchObject({ code: 'P2039' });
  expect(clientInserted).toBe(true);
  expect(
    await persistence.client.client.findUnique({ where: { id } }),
  ).toBeNull();
});
it('allows exactly one concurrent membership insert without partial transaction writes', async () => {
  const { org, user, client } = await fixture();
  const a = await pool.connect(),
    b = await pool.connect();
  const loserClient = randomUUID();
  try {
    await a.query('BEGIN');
    await b.query('BEGIN');
    await b.query(
      'INSERT INTO clients(id,organization_id,business_name) VALUES($1,$2,$3)',
      [loserClient, org.id, 'Synthetic Losing Transaction'],
    );
    await a.query(
      "INSERT INTO memberships(organization_id,user_id,role,client_id) VALUES($1,$2,'CLIENT',$3)",
      [org.id, user.id, client.id],
    );
    // Start the conflicting write before releasing the winner; no sleeps or unbounded waits.
    const backend = await b.query<{ pid: number }>(
      'SELECT pg_backend_pid() AS pid',
    );
    const losing = b
      .query(
        "INSERT INTO memberships(organization_id,user_id,role,client_id) VALUES($1,$2,'CLIENT',$3)",
        [org.id, user.id, loserClient],
      )
      .then(
        () => null,
        (error: unknown) => error,
      );
    const deadline = Date.now() + 2000;
    let blocked = false;
    while (!blocked && Date.now() < deadline) {
      const observed = await pool.query<{ blocked: boolean }>(
        'SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked',
        [backend.rows[0]!.pid],
      );
      blocked = observed.rows[0]!.blocked;
    }
    expect(blocked).toBe(true);
    await a.query('COMMIT');
    expect(await losing).toMatchObject({
      code: '23505',
      constraint: 'memberships_organization_user_key',
    });
    await b.query('ROLLBACK');
    expect(
      await persistence.client.membership.count({
        where: { organizationId: org.id, userId: user.id },
      }),
    ).toBe(1);
    expect(
      await persistence.client.client.findUnique({
        where: { id: loserClient },
      }),
    ).toBeNull();
  } finally {
    await a.query('ROLLBACK');
    await b.query('ROLLBACK');
    a.release();
    b.release();
  }
});
it('has the tenant lookup indexes and composite unique key', async () => {
  const { rows } = await pool.query<{ indexname: string }>(
    "SELECT indexname FROM pg_indexes WHERE schemaname='public'",
  );
  expect(rows.map((r) => r.indexname)).toEqual(
    expect.arrayContaining([
      'clients_organization_id_key',
      'clients_organization_archive_name_idx',
      'memberships_organization_client_idx',
    ]),
  );
});
