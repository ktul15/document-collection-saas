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
afterEach(async () => clearTestData(persistence));
afterAll(async () => {
  await pool?.end();
  await persistence?.close();
});

async function fixture() {
  const org = await persistence.client.organization.create({
    data: { name: 'Synthetic Firm', timezone: 'Asia/Kolkata' },
  });
  const other = await persistence.client.organization.create({
    data: { name: 'Synthetic Other Firm' },
  });
  const client = await persistence.client.client.create({
    data: { organizationId: org.id, businessName: 'Synthetic Client' },
  });
  const template = await persistence.client.template.create({
    data: {
      organizationId: org.id,
      name: 'Synthetic Monthly',
      items: {
        create: [
          {
            label: 'Bank statement',
            instructions: 'Synthetic instructions',
            order: 0,
          },
        ],
      },
    },
    include: { items: true },
  });
  const request = await persistence.client.request.create({
    data: {
      organizationId: org.id,
      clientId: client.id,
      templateId: template.id,
      title: 'Synthetic Request',
      periodLabel: 'December 2026',
      dueAt: new Date('2027-01-01T18:29:59.999Z'),
      dueDateTimezone: 'Asia/Kolkata',
      items: {
        create: template.items.map(({ label, instructions, order }) => ({
          label,
          instructions,
          order,
        })),
      },
    },
    include: { items: true },
  });
  const record = await persistence.client.idempotencyRecord.create({
    data: {
      organizationId: org.id,
      operation: 'request.create',
      key: 'synthetic-key',
      fingerprint: 'a'.repeat(64),
      resultRequestId: request.id,
      expiresAt: new Date(Date.now() + 86400000),
    },
  });
  return {
    org,
    other,
    client,
    template,
    request,
    item: request.items[0]!,
    record,
  };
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

it('persists defaults, timezone, normalized snapshots and an idempotency result independently of template edits', async () => {
  const { org, client, template, request, item, record } = await fixture();
  expect(request).toMatchObject({
    state: 'OPEN',
    revision: 1,
    completedAt: null,
    cancelledAt: null,
    cancellationReason: null,
    instructions: null,
  });
  expect(request.dueAt.toISOString()).toBe('2027-01-01T18:29:59.999Z');
  expect(request.dueDateTimezone).toBe('Asia/Kolkata');
  expect(item).toMatchObject({
    status: 'MISSING',
    revision: 1,
    label: 'Bank statement',
    instructions: 'Synthetic instructions',
    order: 0,
  });
  expect(item.id).not.toBe(template.items[0]!.id);
  await persistence.client.$transaction([
    persistence.client.templateItem.deleteMany({
      where: { templateId: template.id },
    }),
    persistence.client.template.update({
      where: { id: template.id },
      data: { name: 'Synthetic Edited', revision: 2, archivedAt: new Date() },
    }),
    persistence.client.client.update({
      where: { id: client.id },
      data: { archivedAt: new Date() },
    }),
    persistence.client.organization.update({
      where: { id: org.id },
      data: { timezone: 'UTC' },
    }),
  ]);
  expect(
    await persistence.client.request.findUnique({
      where: { id: request.id },
      include: { items: true },
    }),
  ).toEqual(request);
  expect(
    await persistence.client.idempotencyRecord.findUnique({
      where: { id: record.id },
    }),
  ).toEqual(record);
  // Source template is optional; a service still has to provide nonempty snapshots.
  await persistence.client.request.update({
    where: { id: request.id },
    data: { templateId: null },
  });
});

it('rejects missing and cross-tenant client/template/item/result references on insert and update', async () => {
  const { org, other, client, template, request, item, record } =
    await fixture();
  const foreignClient = await persistence.client.client.create({
    data: { organizationId: other.id, businessName: 'Synthetic Foreign' },
  });
  const foreignTemplate = await persistence.client.template.create({
    data: { organizationId: other.id, name: 'Synthetic Foreign' },
  });
  const foreignRequest = await persistence.client.request.create({
    data: {
      organizationId: other.id,
      clientId: foreignClient.id,
      templateId: foreignTemplate.id,
      title: 'Synthetic',
      periodLabel: '2026-12',
      dueAt: new Date(),
      dueDateTimezone: 'UTC',
    },
  });
  for (const missing of [false, true]) {
    for (const [column, value, constraint] of [
      [
        'client_id',
        missing ? randomUUID() : foreignClient.id,
        'requests_organization_client_fkey',
      ],
      [
        'template_id',
        missing ? randomUUID() : foreignTemplate.id,
        'requests_organization_template_fkey',
      ],
    ]) {
      await rejected(
        `UPDATE requests SET ${column}=$1 WHERE id=$2`,
        [value, request.id],
        constraint!,
        '23503',
      );
      await rejected(
        `INSERT INTO requests(organization_id,client_id,template_id,title,period_label,due_at,due_date_timezone) VALUES($1,$2,$3,'Synthetic','2026-12',now(),'UTC')`,
        [
          org.id,
          column === 'client_id' ? value : client.id,
          column === 'template_id' ? value : template.id,
        ],
        constraint!,
        '23503',
      );
    }
    const parent = missing ? randomUUID() : foreignRequest.id;
    await rejected(
      'UPDATE request_items SET request_id=$1 WHERE id=$2',
      [parent, item.id],
      'request_items_organization_request_fkey',
      '23503',
    );
    await rejected(
      'INSERT INTO request_items(organization_id,request_id,label,"order") VALUES($1,$2,\'Synthetic\',1)',
      [org.id, parent],
      'request_items_organization_request_fkey',
      '23503',
    );
    await rejected(
      'UPDATE idempotency_records SET result_request_id=$1 WHERE id=$2',
      [parent, record.id],
      'idempotency_records_organization_result_fkey',
      '23503',
    );
    await rejected(
      "INSERT INTO idempotency_records(organization_id,operation,key,fingerprint,result_request_id,expires_at) VALUES($1,'request.create','other-key',$2,$3,now()+interval '1 day')",
      [org.id, 'a'.repeat(64), parent],
      'idempotency_records_organization_result_fkey',
      '23503',
    );
  }
  await rejected(
    'UPDATE request_items SET organization_id=$1 WHERE id=$2',
    [other.id, item.id],
    'request_items_organization_request_fkey',
    '23503',
  );
  await rejected(
    'UPDATE idempotency_records SET organization_id=$1 WHERE id=$2',
    [other.id, record.id],
    'idempotency_records_organization_result_fkey',
    '23503',
  );
});

it('restricts referenced history deletion and key updates', async () => {
  const { client, template, request, record } = await fixture();
  await persistence.client.templateItem.deleteMany({
    where: { templateId: template.id },
  });
  for (const [sql, id, constraint] of [
    [
      'DELETE FROM clients WHERE id=$1',
      client.id,
      'requests_organization_client_fkey',
    ],
    [
      'DELETE FROM templates WHERE id=$1',
      template.id,
      'requests_organization_template_fkey',
    ],
    [
      'DELETE FROM requests WHERE id=$1',
      request.id,
      'request_items_organization_request_fkey',
    ],
    [
      'UPDATE requests SET id=gen_random_uuid() WHERE id=$1',
      request.id,
      'request_items_organization_request_fkey',
    ],
  ]) {
    await rejected(sql!, [id], constraint!, '23001');
  }
  await persistence.client.requestItem.deleteMany({
    where: { requestId: request.id },
  });
  await rejected(
    'DELETE FROM requests WHERE id=$1',
    [request.id],
    'idempotency_records_organization_result_fkey',
    '23001',
  );
  await persistence.client.idempotencyRecord.delete({
    where: { id: record.id },
  });
});

it('scopes unique idempotency keys by organization and operation, including concurrent inserts', async () => {
  const { org, request, record } = await fixture();
  await rejected(
    "INSERT INTO idempotency_records(organization_id,operation,key,fingerprint,result_request_id,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '1 day')",
    [org.id, record.operation, record.key, record.fingerprint, request.id],
    'idempotency_records_organization_operation_key',
    '23505',
  );
  const data = {
    organizationId: org.id,
    operation: record.operation,
    key: 'synthetic-race',
    fingerprint: record.fingerprint,
    resultRequestId: request.id,
    expiresAt: record.expiresAt,
  };
  const results = await Promise.allSettled([
    persistence.client.idempotencyRecord.create({ data }),
    persistence.client.idempotencyRecord.create({ data }),
  ]);
  expect(
    results.filter((result) => result.status === 'fulfilled'),
  ).toHaveLength(1);
  const failures = results.filter((result) => result.status === 'rejected');
  expect(failures).toHaveLength(1);
  expect(failures[0]?.reason).toMatchObject({ code: 'P2002' });
  expect(
    await persistence.client.idempotencyRecord.count({
      where: {
        organizationId: org.id,
        operation: data.operation,
        key: data.key,
      },
    }),
  ).toBe(1);
  await rejected(
    'UPDATE idempotency_records SET key=$1 WHERE organization_id=$2 AND key=$3',
    [record.key, org.id, data.key],
    'idempotency_records_organization_operation_key',
    '23505',
  );
  await persistence.client.idempotencyRecord.create({
    data: { ...data, key: record.key, operation: 'synthetic.other' },
  });
  const other = await persistence.client.organization.create({
    data: { name: 'Synthetic Third' },
  });
  const client = await persistence.client.client.create({
    data: { organizationId: other.id, businessName: 'Synthetic Third' },
  });
  const otherRequest = await persistence.client.request.create({
    data: {
      organizationId: other.id,
      clientId: client.id,
      title: 'Synthetic',
      periodLabel: '2026-12',
      dueAt: new Date(),
      dueDateTimezone: 'UTC',
    },
  });
  await persistence.client.idempotencyRecord.create({
    data: {
      ...data,
      key: record.key,
      organizationId: other.id,
      resultRequestId: otherRequest.id,
    },
  });
});

it('enforces item order and revision checks on inserts and updates', async () => {
  const { org, request, item } = await fixture();
  for (const order of [-1, 100]) {
    await rejected(
      'UPDATE request_items SET "order"=$1 WHERE id=$2',
      [order, item.id],
      'request_items_order_check',
    );
    await rejected(
      'INSERT INTO request_items(organization_id,request_id,label,"order") VALUES($1,$2,$3,$4)',
      [org.id, request.id, 'Synthetic', order],
      'request_items_order_check',
    );
  }
  await rejected(
    'INSERT INTO request_items(organization_id,request_id,label,"order") VALUES($1,$2,$3,0)',
    [org.id, request.id, 'Synthetic'],
    'request_items_organization_request_order_key',
    '23505',
  );
  const second = await persistence.client.requestItem.create({
    data: {
      organizationId: org.id,
      requestId: request.id,
      label: 'Synthetic Second',
      order: 1,
    },
  });
  await rejected(
    'UPDATE request_items SET "order"=0 WHERE id=$1',
    [second.id],
    'request_items_organization_request_order_key',
    '23505',
  );
  for (const table of ['requests', 'request_items']) {
    for (const revision of [0, -1]) {
      await rejected(
        `UPDATE ${table} SET revision=$1 WHERE id=$2`,
        [revision, table === 'requests' ? request.id : item.id],
        `${table}_revision_check`,
      );
    }
  }
  for (const status of ['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'MISSING']) {
    await pool.query(
      'UPDATE request_items SET status=$1, revision=revision+1 WHERE id=$2',
      [status, item.id],
    );
  }
  await expect(
    pool.query("UPDATE request_items SET status='INVALID' WHERE id=$1", [
      item.id,
    ]),
  ).rejects.toMatchObject({ code: '22P02' });
});

it.each([
  ['requests', 'title', 160],
  ['requests', 'period_label', 160],
  ['requests', 'due_date_timezone', 64],
  ['requests', 'instructions', 4000],
  ['request_items', 'label', 160],
  ['request_items', 'instructions', 4000],
  ['idempotency_records', 'operation', 80],
  ['idempotency_records', 'key', 160],
] as const)(
  'enforces bounded trimmed %s.%s text',
  async (table, field, limit) => {
    const { request, item, record } = await fixture();
    const id =
      table === 'requests'
        ? request.id
        : table === 'request_items'
          ? item.id
          : record.id;
    for (const value of ['', ' ', '\t\n', ' leading', 'trailing\n']) {
      await rejected(
        `UPDATE ${table} SET "${field}"=$1 WHERE id=$2`,
        [value, id],
        `${table}_${field}_check`,
      );
    }
    await pool.query(`UPDATE ${table} SET "${field}"=$1 WHERE id=$2`, [
      'x'.repeat(limit),
      id,
    ]);
    await expect(
      pool.query(`UPDATE ${table} SET "${field}"=$1 WHERE id=$2`, [
        'x'.repeat(limit + 1),
        id,
      ]),
    ).rejects.toMatchObject({ code: '22001' });
  },
);

it('enforces lifecycle timestamp/reason pairing without claiming cross-row completion enforcement', async () => {
  const { request } = await fixture();
  for (const assignment of [
    "state='COMPLETED'",
    "state='CANCELLED'",
    'completed_at=now()',
    'cancelled_at=now()',
    "cancellation_reason='Synthetic'",
    "state='COMPLETED', completed_at=created_at - interval '1 millisecond'",
    "state='CANCELLED', cancelled_at=created_at - interval '1 millisecond', cancellation_reason='Synthetic'",
    "state='CANCELLED', cancelled_at=now(), cancellation_reason='Synthetic', completed_at=now()",
  ]) {
    await rejected(
      `UPDATE requests SET ${assignment} WHERE id=$1`,
      [request.id],
      'requests_lifecycle_check',
    );
  }
  await expect(
    pool.query("UPDATE requests SET state='INVALID' WHERE id=$1", [request.id]),
  ).rejects.toMatchObject({ code: '22P02' });
  await pool.query(
    "UPDATE requests SET state='CANCELLED',cancelled_at=now(),cancellation_reason='Synthetic cancellation' WHERE id=$1",
    [request.id],
  );
  for (const reason of ['', ' ', '\t\n', ' leading', 'trailing\n']) {
    await rejected(
      'UPDATE requests SET cancellation_reason=$1 WHERE id=$2',
      [reason, request.id],
      'requests_cancellation_reason_check',
    );
  }
  await expect(
    pool.query('UPDATE requests SET cancellation_reason=$1 WHERE id=$2', [
      'x'.repeat(4001),
      request.id,
    ]),
  ).rejects.toMatchObject({ code: '22001' });
  // SQL checks row metadata only. Future approval services must enforce all-items-approved under a request lock.
  await pool.query(
    "UPDATE requests SET state='COMPLETED',completed_at=now(),cancelled_at=NULL,cancellation_reason=NULL WHERE id=$1",
    [request.id],
  );
});

it('checks fingerprint and expiry and rolls back failed request/item/result transactions', async () => {
  const { org, client, record } = await fixture();
  for (const fingerprint of [
    '',
    'A'.repeat(64),
    'g'.repeat(64),
    'a'.repeat(63),
  ]) {
    await rejected(
      'UPDATE idempotency_records SET fingerprint=$1 WHERE id=$2',
      [fingerprint, record.id],
      'idempotency_records_fingerprint_check',
    );
  }
  for (const assignment of [
    'expires_at=created_at',
    "expires_at=created_at - interval '1 millisecond'",
  ]) {
    await rejected(
      `UPDATE idempotency_records SET ${assignment} WHERE id=$1`,
      [record.id],
      'idempotency_records_expiry_check',
    );
  }
  const id = randomUUID();
  await expect(
    persistence.client.$transaction(async (tx) => {
      await tx.request.create({
        data: {
          id,
          organizationId: org.id,
          clientId: client.id,
          title: 'Synthetic Rollback',
          periodLabel: '2026-12',
          dueAt: new Date(),
          dueDateTimezone: 'UTC',
          items: {
            create: [{ label: 'Synthetic', order: 0 }],
          },
        },
      });
      await tx.idempotencyRecord.create({
        data: {
          organizationId: org.id,
          operation: record.operation,
          key: record.key,
          fingerprint: record.fingerprint,
          resultRequestId: id,
          expiresAt: record.expiresAt,
        },
      });
    }),
  ).rejects.toMatchObject({ code: 'P2002' });
  expect(
    await persistence.client.request.findUnique({ where: { id } }),
  ).toBeNull();
  expect(
    await persistence.client.requestItem.count({ where: { requestId: id } }),
  ).toBe(0);
});

it('provides tenant list, review, result reference and bounded cleanup indexes', async () => {
  const { rows } = await pool.query<{ indexname: string }>(
    "SELECT indexname FROM pg_indexes WHERE schemaname='public'",
  );
  expect(rows.map((row) => row.indexname)).toEqual(
    expect.arrayContaining([
      'requests_organization_id_key',
      'requests_organization_state_due_id_idx',
      'requests_organization_client_created_id_idx',
      'requests_organization_template_idx',
      'request_items_organization_id_key',
      'request_items_organization_request_order_key',
      'request_items_organization_status_request_idx',
      'idempotency_records_organization_operation_key',
      'idempotency_records_expiry_id_idx',
      'idempotency_records_organization_result_idx',
    ]),
  );
});
