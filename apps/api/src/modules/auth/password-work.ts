import { HttpError } from '../../middleware/errors.js';

export function createPasswordWork(limit = 2) {
  let active = 0;
  return async function run<T>(work: () => Promise<T>): Promise<T> {
    if (active >= limit) throw new HttpError('SERVICE_UNAVAILABLE');
    active++;
    try {
      return await work();
    } finally {
      active--;
    }
  };
}
export type PasswordWork = ReturnType<typeof createPasswordWork>;
