import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertNotSymlink, validateResetRequest } from './local-db.js';

const confirm = '--confirm=document_collection_dev';

test('reset requires an exact development database confirmation and rejects production', () => {
  assert.doesNotThrow(() => validateResetRequest([confirm], 'development'));
  for (const args of [
    [],
    ['--confirm=postgres'],
    [confirm, '--host=remote'],
    ['--confirm=other_dev'],
  ]) {
    assert.throws(
      () => validateResetRequest(args, 'development'),
      /Reset refused/,
    );
  }
  assert.throws(
    () => validateResetRequest([confirm], 'production'),
    /Reset refused/,
  );
});

test('CLI refuses missing confirmation before invoking PostgreSQL or reading local state', () => {
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('./local-db.js', import.meta.url)), 'reset'],
    {
      encoding: 'utf8',
      env: { ...process.env, PG_BIN: '/does-not-exist' },
    },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Reset refused/);
  assert.equal(result.stdout, '');
});

test('management paths reject existing and dangling symlinks without modifying their targets', () => {
  const directory = mkdtempSync(join(tmpdir(), 'dcs-db-path-'));
  try {
    const regular = join(directory, 'regular');
    writeFileSync(regular, 'synthetic guard test');
    assert.doesNotThrow(() => assertNotSymlink(regular));
    assert.doesNotThrow(() => assertNotSymlink(join(directory, 'absent')));
    for (const [name, target] of [
      ['existing-link', regular],
      ['dangling-link', join(directory, 'missing')],
    ]) {
      const link = join(directory, name);
      symlinkSync(target, link);
      assert.throws(() => assertNotSymlink(link), /Refusing symlinked/);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
