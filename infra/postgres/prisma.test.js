import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertIntegrationTarget } from './prisma.js';

const expected =
  'postgresql://dcs_test:synthetic_password@127.0.0.1:55432/document_collection_test';
test('integration guard permits only the exact marked test target', () => {
  assert.doesNotThrow(() =>
    assertIntegrationTarget(expected, expected, 'test'),
  );
  for (const value of [
    expected.replace('document_collection_test', 'document_collection_dev'),
    expected.replace('dcs_test', 'dcs_dev'),
    expected.replace('127.0.0.1', 'remote.example'),
    expected + '?host=remote.example',
    expected.replace('55432', '5432'),
    'not-a-url',
  ])
    assert.throws(
      () => assertIntegrationTarget(value, expected, 'test'),
      /Refusing/,
    );
  assert.throws(
    () => assertIntegrationTarget(expected, expected, 'production'),
    /Refusing/,
  );
});

test('production mode rejects integration setup before reading management credentials', () => {
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('./prisma.js', import.meta.url)), 'integration'],
    {
      env: { ...process.env, NODE_ENV: 'production', PG_BIN: '/invalid' },
      encoding: 'utf8',
    },
  );
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
});
