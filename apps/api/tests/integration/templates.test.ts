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
    data: { name: 'Synthetic Firm' },
  });
  const other = await persistence.client.organization.create({
    data: { name: 'Synthetic Other Firm' },
  });
  const template = await persistence.client.template.create({
    data: { organizationId: org.id, name: 'Synthetic Monthly' },
  });
  const item = await persistence.client.templateItem.create({
    data: {
      organizationId: org.id,
      templateId: template.id,
      label: 'Bank statement',
      order: 0,
    },
  });
  return { org, other, template, item };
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

it('persists UUIDs, defaults, optional details, ordered items and separate tenant ownership', async () => {
  const { org, other, template, item } = await fixture();
  expect(template).toMatchObject({
    revision: 1,
    archivedAt: null,
    description: null,
  });
  expect(template.createdAt).toBeInstanceOf(Date);
  expect(item.instructions).toBeNull();
  await persistence.client.templateItem.create({
    data: {
      organizationId: org.id,
      templateId: template.id,
      label: 'Receipts',
      instructions: 'Synthetic instructions',
      order: 1,
    },
  });
  const duplicateName = await persistence.client.template.create({
    data: {
      organizationId: other.id,
      name: template.name,
      description: 'Synthetic description',
    },
  });
  await persistence.client.templateItem.create({
    data: {
      organizationId: other.id,
      templateId: duplicateName.id,
      label: item.label,
      order: 0,
    },
  });
  const stored = await persistence.client.template.findUniqueOrThrow({
    where: { organizationId_id: { organizationId: org.id, id: template.id } },
    include: { items: { orderBy: { order: 'asc' } } },
  });
  expect(stored.items.map((row) => row.label)).toEqual([
    'Bank statement',
    'Receipts',
  ]);
  const archived = await persistence.client.template.update({
    where: { id: template.id },
    data: { archivedAt: new Date(), revision: { increment: 1 } },
  });
  expect(archived.revision).toBe(2);
  expect(
    await persistence.client.templateItem.findUnique({
      where: { id: item.id },
    }),
  ).toEqual(item);
});

it('rejects missing and cross-tenant parents on insert and update', async () => {
  const { org, other, template, item } = await fixture();
  for (const [organizationId, templateId] of [
    [other.id, template.id],
    [org.id, randomUUID()],
  ]) {
    await rejected(
      'INSERT INTO template_items(organization_id,template_id,label,"order") VALUES($1,$2,$3,1)',
      [organizationId, templateId, 'Synthetic'],
      'template_items_organization_id_template_id_fkey',
      '23503',
    );
  }
  await rejected(
    'UPDATE template_items SET organization_id=$1 WHERE id=$2',
    [other.id, item.id],
    'template_items_organization_id_template_id_fkey',
    '23503',
  );
  const foreign = await persistence.client.template.create({
    data: { organizationId: other.id, name: 'Synthetic Foreign' },
  });
  await rejected(
    'UPDATE template_items SET template_id=$1 WHERE id=$2',
    [foreign.id, item.id],
    'template_items_organization_id_template_id_fkey',
    '23503',
  );
  await rejected(
    'INSERT INTO templates(organization_id,name) VALUES($1,$2)',
    [randomUUID(), 'Synthetic'],
    'templates_organization_id_fkey',
    '23503',
  );
});

it('restricts deletion and parent key changes even after archival', async () => {
  const { org, other, template } = await fixture();
  await persistence.client.template.update({
    where: { id: template.id },
    data: { archivedAt: new Date() },
  });
  for (const [sql, values, constraint] of [
    [
      'DELETE FROM templates WHERE id=$1',
      [template.id],
      'template_items_organization_id_template_id_fkey',
    ],
    [
      'UPDATE templates SET id=$1 WHERE id=$2',
      [randomUUID(), template.id],
      'template_items_organization_id_template_id_fkey',
    ],
    [
      'UPDATE templates SET organization_id=$1 WHERE id=$2',
      [other.id, template.id],
      'template_items_organization_id_template_id_fkey',
    ],
    [
      'DELETE FROM organizations WHERE id=$1',
      [org.id],
      'templates_organization_id_fkey',
    ],
    [
      'UPDATE organizations SET id=$1 WHERE id=$2',
      [randomUUID(), org.id],
      'templates_organization_id_fkey',
    ],
  ] as const) {
    await rejected(sql, [...values], constraint, '23001');
  }
});

it('enforces bounded unique positions on inserts and updates and caps each template at 100 items', async () => {
  const { org, template, item } = await fixture();
  for (const order of [-1, 100]) {
    await rejected(
      'INSERT INTO template_items(organization_id,template_id,label,"order") VALUES($1,$2,$3,$4)',
      [org.id, template.id, 'Synthetic', order],
      'template_items_order_check',
    );
    await rejected(
      'UPDATE template_items SET "order"=$1 WHERE id=$2',
      [order, item.id],
      'template_items_order_check',
    );
  }
  await rejected(
    'INSERT INTO template_items(organization_id,template_id,label,"order") VALUES($1,$2,$3,0)',
    [org.id, template.id, 'Synthetic'],
    'template_items_organization_template_order_key',
    '23505',
  );
  const second = await persistence.client.templateItem.create({
    data: {
      organizationId: org.id,
      templateId: template.id,
      label: 'Receipts',
      order: 1,
    },
  });
  await rejected(
    'UPDATE template_items SET "order"=0 WHERE id=$1',
    [second.id],
    'template_items_organization_template_order_key',
    '23505',
  );
  await persistence.client.templateItem.createMany({
    data: Array.from({ length: 98 }, (_, i) => ({
      organizationId: org.id,
      templateId: template.id,
      label: `Synthetic ${i}`,
      order: i + 2,
    })),
  });
  expect(
    await persistence.client.templateItem.count({
      where: { templateId: template.id },
    }),
  ).toBe(100);
});

it.each([
  ['templates', 'name', 160],
  ['templates', 'description', 4000],
  ['template_items', 'label', 160],
  ['template_items', 'instructions', 4000],
] as const)(
  'enforces trimmed nonempty and bounded %s.%s values',
  async (table, field, limit) => {
    const { template, item } = await fixture();
    const id = table === 'templates' ? template.id : item.id;
    for (const value of ['', ' ', '\t\r\n', ' leading', 'trailing\n']) {
      await rejected(
        `UPDATE ${table} SET ${field}=$1 WHERE id=$2`,
        [value, id],
        `${table}_${field}_check`,
      );
    }
    await pool.query(`UPDATE ${table} SET ${field}=$1 WHERE id=$2`, [
      'x'.repeat(limit),
      id,
    ]);
    await expect(
      pool.query(`UPDATE ${table} SET ${field}=$1 WHERE id=$2`, [
        'x'.repeat(limit + 1),
        id,
      ]),
    ).rejects.toMatchObject({ code: '22001' });
    if (field === 'description' || field === 'instructions') {
      await pool.query(`UPDATE ${table} SET ${field}=NULL WHERE id=$1`, [id]);
    } else {
      await expect(
        pool.query(`UPDATE ${table} SET ${field}=NULL WHERE id=$1`, [id]),
      ).rejects.toMatchObject({ code: '23502' });
    }
  },
);

it('rejects invalid revisions and archival times', async () => {
  const { template } = await fixture();
  for (const revision of [0, -1]) {
    await rejected(
      'UPDATE templates SET revision=$1 WHERE id=$2',
      [revision, template.id],
      'templates_revision_check',
    );
  }
  await rejected(
    "UPDATE templates SET archived_at=created_at - interval '1 millisecond' WHERE id=$1",
    [template.id],
    'templates_archive_check',
  );
});

it('rolls back a new template when an item violates a constraint', async () => {
  const { org } = await fixture();
  const id = randomUUID();
  await expect(
    persistence.client.$transaction(async (tx) => {
      await tx.template.create({
        data: { id, organizationId: org.id, name: 'Synthetic Rollback' },
      });
      await tx.templateItem.create({
        data: {
          organizationId: org.id,
          templateId: id,
          label: 'Synthetic',
          order: -1,
        },
      });
    }),
  ).rejects.toMatchObject({ code: 'P2039' });
  expect(
    await persistence.client.template.findUnique({ where: { id } }),
  ).toBeNull();
});

it('provides the tenant lookup and ordered-item indexes', async () => {
  const { rows } = await pool.query<{ indexname: string }>(
    "SELECT indexname FROM pg_indexes WHERE schemaname='public'",
  );
  expect(rows.map((row) => row.indexname)).toEqual(
    expect.arrayContaining([
      'templates_organization_id_key',
      'templates_organization_archive_name_id_idx',
      'template_items_organization_id_key',
      'template_items_organization_template_order_key',
    ]),
  );
});
