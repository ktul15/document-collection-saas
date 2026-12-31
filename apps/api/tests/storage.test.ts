import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { parseStorage } from '../src/config/storage.js';
import {
  parseConfiguration,
  ConfigurationError,
} from '../src/config/environment.js';
import {
  createObjectStorage,
  newStorageKey,
  StorageError,
} from '../src/infrastructure/storage/object-storage.js';
const valid = {
  STORAGE_ENABLED: 'true',
  STORAGE_ENDPOINT: 'http://127.0.0.1:19000',
  STORAGE_BUCKET: 'dcs-development',
  STORAGE_ACCESS_KEY: 'a'.repeat(32),
  STORAGE_SECRET_KEY: 'b'.repeat(64),
};
describe('private storage configuration and boundary', () => {
  it('defaults disabled and ignores unused credentials', () => {
    expect(parseStorage({ STORAGE_SECRET_KEY: 'invalid' })).toEqual({
      config: { enabled: false },
      fields: [],
    });
  });
  const runtime = {
    DATABASE_URL: 'postgresql://synthetic:unused@127.0.0.1:55431/unused',
    CSRF_SECRET: 'a'.repeat(64),
    APP_ORIGIN: 'https://app.example.test',
  };
  it('integrates enabled storage into an otherwise valid runtime', () => {
    expect(parseConfiguration({ ...runtime, ...valid }).storage).toMatchObject({
      enabled: true,
      bucket: 'dcs-development',
    });
  });
  it.each([
    [{ STORAGE_ENABLED: 'yes' }, 'STORAGE_ENABLED'],
    [{ NODE_ENV: 'production' }, 'STORAGE_ENDPOINT'],
    [{ STORAGE_ENDPOINT: 'http://remote.test' }, 'STORAGE_ENDPOINT'],
    [{ STORAGE_ENDPOINT: 'https://secret@remote.test' }, 'STORAGE_ENDPOINT'],
    [{ STORAGE_ENDPOINT: 'https://remote.test/path' }, 'STORAGE_ENDPOINT'],
    [{ STORAGE_ENDPOINT: 'file:///tmp/bucket' }, 'STORAGE_ENDPOINT'],
    [{ STORAGE_BUCKET: '../public' }, 'STORAGE_BUCKET'],
    [{ STORAGE_ACCESS_KEY: '' }, 'STORAGE_ACCESS_KEY'],
    [{ STORAGE_SECRET_KEY: '' }, 'STORAGE_SECRET_KEY'],
    [{ STORAGE_TIMEOUT_MS: '0' }, 'STORAGE_TIMEOUT_MS'],
    [{ STORAGE_MAX_FILE_BYTES: '20971521' }, 'STORAGE_MAX_FILE_BYTES'],
  ] as const)(
    'rejects invalid storage settings by their exact field: %#',
    (override, field) => {
      const result = parseStorage({ ...valid, ...override });
      expect(result.fields).toEqual([field]);
      expect(result.config).toEqual({ enabled: false });
      let failure: unknown;
      try {
        parseConfiguration({ ...runtime, ...valid, ...override });
      } catch (error) {
        failure = error;
      }
      expect(failure).toBeInstanceOf(ConfigurationError);
      expect(failure).toMatchObject({ fields: [field] });
    },
  );
  it('uses bounded defaults and permits HTTPS S3 endpoints', () => {
    const result = parseStorage({
      ...valid,
      STORAGE_ENDPOINT: 'https://storage.example.test',
    });
    expect(result.fields).toEqual([]);
    expect(result.config).toMatchObject({
      enabled: true,
      timeoutMs: 30000,
      maxFileBytes: 20971520,
    });
  });
  it('disabled operations fail honestly without connecting', async () => {
    const storage = createObjectStorage({ enabled: false });
    await expect(storage.check()).rejects.toMatchObject({
      code: 'STORAGE_UNAVAILABLE',
    });
    await expect(
      storage.put(
        newStorageKey(),
        Readable.from(['demo']),
        4,
        'application/pdf',
      ),
    ).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    await expect(storage.get(newStorageKey())).rejects.toMatchObject({
      code: 'STORAGE_UNAVAILABLE',
    });
    await expect(storage.delete(newStorageKey())).rejects.toMatchObject({
      code: 'STORAGE_UNAVAILABLE',
    });
    storage.close();
  });
  it('rejects caller paths and oversized files before opening a socket', async () => {
    const config = parseStorage(valid).config;
    const storage = createObjectStorage(config);
    try {
      await expect(storage.get('../../secret')).rejects.toBeInstanceOf(
        StorageError,
      );
      await expect(storage.delete('original.pdf')).rejects.toMatchObject({
        code: 'STORAGE_INVALID_INPUT',
      });
      await expect(
        storage.put(
          newStorageKey(),
          Readable.from(['x']),
          20971521,
          'application/pdf',
        ),
      ).rejects.toMatchObject({ code: 'STORAGE_INVALID_INPUT' });
      expect(newStorageKey()).not.toBe(newStorageKey());
    } finally {
      storage.close();
    }
  });
});
