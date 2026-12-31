import { configDefaults, defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    exclude: [
      ...configDefaults.exclude,
      'tests/integration/**',
      'tests/storage-native.test.ts',
      'tests/e2e/**',
    ],
  },
});
