import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { defineConfig } from 'prisma/config';

let local: Record<string, string | undefined> = {};
try {
  local = parseEnv(
    readFileSync(fileURLToPath(new URL('../../.env', import.meta.url)), 'utf8'),
  );
} catch (error) {
  if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
    throw new Error('Cannot read root environment file.', { cause: error });
  }
}
const environment = {
  ...local,
  ...Object.fromEntries(
    Object.entries(process.env).filter(([, value]) => value !== undefined),
  ),
};
const url = environment.DATABASE_URL;
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Code generation and validation do not require a database or environment file.
  ...(url
    ? {
        datasource: {
          url,
          ...(environment.SHADOW_DATABASE_URL
            ? { shadowDatabaseUrl: environment.SHADOW_DATABASE_URL }
            : {}),
        },
      }
    : {}),
});
