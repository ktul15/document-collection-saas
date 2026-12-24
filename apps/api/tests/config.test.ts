import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ConfigurationError,
  loadConfiguration,
  parseConfiguration,
} from '../src/config/environment.js';

const csrfSecret = randomBytes(32).toString('hex');
const databaseUrl =
  'postgresql://example:dummy_password@127.0.0.1:55431/unused';
const directories: string[] = [];
afterEach(() => {
  directories
    .splice(0)
    .forEach((directory) =>
      rmSync(directory, { recursive: true, force: true }),
    );
});

function envFile(contents: string) {
  const directory = mkdtempSync(join(tmpdir(), 'dcs-config-'));
  directories.push(directory);
  const file = join(directory, '.env');
  writeFileSync(file, `CSRF_SECRET=${csrfSecret}\n${contents}`);
  return file;
}

describe('runtime configuration', () => {
  it('loads a specified env file with explicit environment precedence, without mutating process.env', () => {
    const original = process.env.DATABASE_URL;
    const config = loadConfiguration(
      { API_PORT: '4302', DATABASE_URL: undefined },
      envFile(`DATABASE_URL=${databaseUrl}\nAPI_PORT=4301\n`),
    );
    expect(config.port).toBe(4302);
    expect(config.databaseUrl).toBe(databaseUrl);
    expect(process.env.DATABASE_URL).toBe(original);
  });

  it('supports an absent file when the explicit environment is complete', () => {
    const file = envFile('');
    rmSync(file);
    expect(
      loadConfiguration(
        { DATABASE_URL: databaseUrl, CSRF_SECRET: csrfSecret },
        file,
      ).host,
    ).toBe('127.0.0.1');
  });

  it.each([
    { DATABASE_URL: undefined },
    { DATABASE_URL: databaseUrl, CSRF_SECRET: undefined },
    { DATABASE_URL: databaseUrl, CSRF_SECRET: 'weak' },
    { DATABASE_URL: databaseUrl, SESSION_TTL_SECONDS: '0' },
    { DATABASE_URL: databaseUrl, SESSION_TTL_SECONDS: '2592001' },
    { DATABASE_URL: databaseUrl, APP_ORIGIN: 'http://unrelated.test' },
    { DATABASE_URL: 'SECRET_INVALID_URL' },
    { DATABASE_URL: 'postgresql://name:bad%ZZ@localhost/db' },
    { DATABASE_URL: databaseUrl, API_PORT: '0' },
    { DATABASE_URL: databaseUrl, API_PORT: '' },
    { DATABASE_URL: databaseUrl, API_PORT: '3001.5' },
    { DATABASE_URL: databaseUrl, DB_CONNECT_TIMEOUT_MS: '0' },
    { DATABASE_URL: databaseUrl, SHUTDOWN_TIMEOUT_MS: 'forever' },
    { DATABASE_URL: databaseUrl, APP_ORIGIN: 'not-an-origin' },
    { DATABASE_URL: databaseUrl, APP_ORIGIN: 'https://example.test/path' },
    { DATABASE_URL: databaseUrl, APP_ORIGIN: 'https://secret@example.test' },
    { DATABASE_URL: databaseUrl, NODE_ENV: 'production' },
  ])(
    'rejects invalid configuration without exposing values: %#',
    (environment) => {
      try {
        parseConfiguration({ CSRF_SECRET: csrfSecret, ...environment });
        throw new Error('Expected rejection');
      } catch (error) {
        expect(error).toBeInstanceOf(ConfigurationError);
        expect(String(error)).not.toContain('SECRET_INVALID_URL');
        expect(String(error)).not.toContain(databaseUrl);
        if (error instanceof ConfigurationError)
          expect(error.fields.length).toBeGreaterThan(0);
      }
    },
  );

  it('does not fall back to env-file values when an explicit override is blank', () => {
    expect(() =>
      loadConfiguration(
        { DATABASE_URL: '' },
        envFile(`DATABASE_URL=${databaseUrl}`),
      ),
    ).toThrow(ConfigurationError);
  });

  it('normalizes the configured origin and permits a production HTTPS origin', () => {
    expect(
      parseConfiguration({
        CSRF_SECRET: csrfSecret,
        NODE_ENV: 'production',
        DATABASE_URL: databaseUrl,
        APP_ORIGIN: 'https://example.test/',
      }).appOrigin,
    ).toBe('https://example.test');
  });

  it('ignores settings for services not implemented yet', () => {
    expect(
      parseConfiguration({ DATABASE_URL: databaseUrl, CSRF_SECRET: csrfSecret })
        .databaseUrl,
    ).toBe(databaseUrl);
  });
});

it('reports an env-file read error by field name without exposing file contents', () => {
  const file = envFile('DATABASE_URL=SECRET_FILE_CONTENT');
  const directory = join(file, '..');
  try {
    loadConfiguration({}, directory);
    throw new Error('Expected env-file rejection');
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigurationError);
    if (error instanceof ConfigurationError)
      expect(error.fields).toEqual(['ENV_FILE']);
    expect(String(error)).not.toContain('SECRET_FILE_CONTENT');
  }
});
