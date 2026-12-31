import * as fs from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import { openUploadSpool } from '../src/modules/submissions/upload-spool.js';

it.each(['open', 'unlink', 'rmdir'] as const)(
  'cleans spool initialization after %s fails and preserves the original error',
  async (operation) => {
    let directory: string | undefined;
    let handle: fs.FileHandle | undefined;
    const failure = new Error('Synthetic spool initialization failure');
    const filesystem = {
      mkdtemp: vi.fn(async (...args: Parameters<typeof fs.mkdtemp>) => {
        const result = await fs.mkdtemp(...args);
        directory = String(result);
        return result;
      }),
      open: vi.fn(async (...args: Parameters<typeof fs.open>) => {
        handle = await fs.open(...args);
        return handle;
      }),
      unlink: vi.fn(fs.unlink),
      rmdir: vi.fn(fs.rmdir),
    };
    filesystem[operation].mockRejectedValueOnce(failure);
    try {
      await expect(openUploadSpool(filesystem)).rejects.toBe(failure);
      if (handle) expect(handle.fd).toBe(-1);
      expect(directory).toBeDefined();
      await expect(fs.access(directory!)).rejects.toMatchObject({
        code: 'ENOENT',
      });
    } finally {
      await handle?.close().catch(() => undefined);
      if (directory) await fs.rm(directory, { recursive: true, force: true });
    }
  },
);
