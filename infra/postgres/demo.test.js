import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertDemoRequest,
  assertDemoTarget,
  assertDemoResources,
  demoMarker,
} from './demo.js';

const expected =
  'postgresql://dcs_demo:synthetic_password@127.0.0.1:55432/document_collection_demo';
test('demo URL guard rejects foreign targets, overrides and production', () => {
  assert.doesNotThrow(() =>
    assertDemoTarget(expected, expected, 'development'),
  );
  for (const value of [
    expected.replace('document_collection_demo', 'document_collection_dev'),
    expected.replace('document_collection_demo', 'document_collection_test'),
    expected.replace('dcs_demo', 'dcs_dev'),
    expected.replace('127.0.0.1', 'remote.example'),
    expected.replace('55432', '5432'),
    expected.replace('postgresql:', 'postgres:'),
    expected.replace('synthetic_password', ''),
    expected + '?host=remote.example',
    expected + '#fragment',
    'invalid',
  ])
    assert.throws(
      () => assertDemoTarget(value, expected, 'development'),
      /Refusing/,
    );
  assert.throws(
    () => assertDemoTarget(expected, expected, 'production'),
    /Refusing/,
  );
});

test('demo commands require exact reset confirmation and reject ambiguous environment', () => {
  for (const command of ['setup', 'seed'])
    assert.doesNotThrow(() => assertDemoRequest([command], {}));
  assert.doesNotThrow(() =>
    assertDemoRequest(['reset', '--confirm=document_collection_demo'], {}),
  );
  for (const args of [
    [],
    ['unknown'],
    ['seed', '--url=foreign'],
    ['reset'],
    ['reset', '--confirm=document_collection_dev'],
    ['reset', '--confirm=document_collection_demo', 'extra'],
  ])
    assert.throws(() => assertDemoRequest(args, {}));
  for (const environment of [
    { NODE_ENV: 'production' },
    { DATABASE_URL: expected },
    { TEST_DATABASE_URL: expected },
    { SHADOW_DATABASE_URL: expected },
  ])
    assert.throws(() => assertDemoRequest(['setup'], environment));
  assert.throws(() =>
    assertDemoRequest(['seed'], {}, { NODE_ENV: 'production' }),
  );
});

test('resource guard checks database ownership, both markers, privileges and role memberships', () => {
  const values = [`dcs_demo|${demoMarker}`, `${demoMarker}|f|f|f|f|f|t`, '0'];
  const check = (rows) => {
    let call = 0;
    return () => assertDemoResources({ sql: () => rows[call++] });
  };
  assert.doesNotThrow(check(values));
  for (const [index, value] of [
    [0, ''],
    [0, 'dcs_demo|unmarked'],
    [0, `foreign|${demoMarker}`],
    [1, '|f|f|f|f|f|t'],
    [1, `${demoMarker}|t|f|f|f|f|t`],
    [1, `${demoMarker}|f|t|f|f|f|t`],
    [1, `${demoMarker}|f|f|t|f|f|t`],
    [1, `${demoMarker}|f|f|f|t|f|t`],
    [1, `${demoMarker}|f|f|f|f|t|t`],
    [1, `${demoMarker}|f|f|f|f|f|f`],
    [2, '1'],
  ]) {
    const rows = [...values];
    rows[index] = value;
    assert.throws(check(rows), /Refusing/);
  }
});

test('invalid/production CLI requests fail before management access without leaking values', () => {
  for (const args of [
    ['reset'],
    ['reset', '--confirm=document_collection_dev'],
    ['setup'],
    ['seed'],
  ]) {
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('./demo.js', import.meta.url)), ...args],
      {
        env: {
          ...process.env,
          NODE_ENV: 'production',
          DEMO_DATABASE_URL: 'SECRET_URL_DO_NOT_PRINT',
          PG_BIN: '/invalid',
        },
        encoding: 'utf8',
        timeout: 5000,
      },
    );
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Demo operation refused/);
    assert.doesNotMatch(result.stderr, /SECRET_URL_DO_NOT_PRINT|\/invalid/);
  }
});
