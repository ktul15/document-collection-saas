import { expect, it } from 'vitest';
import { cleanupRetryDelay } from '../src/modules/submissions/upload-cleanup.js';

it('caps indefinite cleanup retry delays without overflowing persisted attempt counts', () => {
  expect([1, 2, 3, 6, 7, 100, 2147483647].map(cleanupRetryDelay)).toEqual([
    60000, 120000, 240000, 1920000, 3600000, 3600000, 3600000,
  ]);
});
