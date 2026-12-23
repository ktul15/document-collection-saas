import { pathToFileURL } from 'node:url';
import { ConfigurationError } from '../config/environment.js';
import type { Logger } from './logger.js';

export function isMain(moduleUrl: string) {
  return Boolean(
    process.argv[1] && pathToFileURL(process.argv[1]).href === moduleUrl,
  );
}

export function startupFailure(error: unknown, logger: Logger) {
  if (error instanceof ConfigurationError)
    logger('error', 'configuration.invalid', { fields: error.fields });
  else logger('error', 'startup.failed');
  process.exitCode = 1;
}
