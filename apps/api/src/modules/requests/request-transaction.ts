import { HttpError } from '../../middleware/errors.js';

function retryable(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const detail = error as {
    code?: unknown;
    meta?: {
      code?: unknown;
      driverAdapterError?: {
        cause?: { originalCode?: unknown; kind?: unknown };
      };
    };
  };
  const cause = detail.meta?.driverAdapterError?.cause;
  return (
    detail.code === 'P2034' ||
    (detail.code === 'P2010' &&
      (detail.meta?.code === '40001' ||
        detail.meta?.code === '40P01' ||
        cause?.originalCode === '40001' ||
        cause?.originalCode === '40P01' ||
        cause?.kind === 'TransactionWriteConflict'))
  );
}
// Retry the entire transaction only; external effects must stay outside work.
export async function withRequestRetry<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (!retryable(error)) throw error;
      if (attempt === 2) throw new HttpError('REQUEST_CONFLICT');
    }
  }
}
