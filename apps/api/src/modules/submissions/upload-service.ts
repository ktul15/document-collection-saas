import type { Request } from 'express';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { UploadConfig } from '../../config/uploads.js';
import type { StorageConfig } from '../../config/storage.js';
import type { createObjectStorage } from '../../infrastructure/storage/object-storage.js';
import { HttpError } from '../../middleware/errors.js';
import type { PresentedSession } from '../auth/session-store.js';
import { assertUploadConnected, receiveUpload } from './upload-body.js';
import { createUploadStore, type UploadTarget } from './upload-store.js';

export type UploadStorage = Pick<
  ReturnType<typeof createObjectStorage>,
  'put' | 'retire'
>;
export function createUploadService(
  db: PrismaClient,
  storage: UploadStorage,
  storageConfig: StorageConfig,
  config: UploadConfig,
) {
  const store = createUploadStore(db, config);
  let active = 0;
  return {
    async upload(auth: PresentedSession, target: UploadTarget, req: Request) {
      if (!storageConfig.enabled) throw new HttpError('SERVICE_UNAVAILABLE');
      if (active >= config.UPLOAD_PROCESS_CONCURRENCY)
        throw new HttpError('RATE_LIMITED');
      assertUploadConnected(req);
      active++;
      let reservation: Awaited<ReturnType<typeof store.reserve>> | undefined;
      let file: Awaited<ReturnType<typeof receiveUpload>> | undefined;
      try {
        reservation = await store.reserve(
          auth,
          target,
          storageConfig.maxFileBytes,
        );
        assertUploadConnected(req);
        file = await receiveUpload(
          req,
          storageConfig.maxFileBytes,
          config.UPLOAD_TIMEOUT_MS,
        );
        assertUploadConnected(req);
        // A paused/expired producer must not initiate a late object write.
        if (
          reservation.intent.expiresAt.getTime() <=
          Date.now() + storageConfig.timeoutMs
        )
          throw new HttpError('UPLOAD_TIMEOUT');
        const body = file.body();
        try {
          await storage.put(
            reservation.intent.storageKey,
            body,
            file.size,
            file.mediaType,
          );
        } finally {
          body.destroy();
        }
        assertUploadConnected(req);
        return await store.publish(auth, target, reservation, file);
      } catch (error) {
        if (reservation)
          await store.abandon(reservation).catch(() => undefined);
        // A failed compensation write is still durably tracked by the expiring intent.
        throw error instanceof HttpError
          ? error
          : new HttpError('UPLOAD_FAILED');
      } finally {
        try {
          await file?.close();
        } finally {
          active--;
        }
      }
    },
  };
}
export type UploadService = ReturnType<typeof createUploadService>;
