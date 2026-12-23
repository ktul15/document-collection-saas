import { defineConfig, mergeConfig } from 'vite';
import base from './vite.config';
if (process.env.DCS_TEST_RUNNER !== '1')
  throw new Error('Use npm run test:e2e.');
export default mergeConfig(
  base,
  defineConfig({ preview: { proxy: { '/api': 'http://127.0.0.1:4318' } } }),
);
