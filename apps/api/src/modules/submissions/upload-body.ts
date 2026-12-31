import busboy from 'busboy';
import { openUploadSpool } from './upload-spool.js';
import { Transform, type Readable } from 'node:stream';
import type { Request } from 'express';
import { HttpError } from '../../middleware/errors.js';

export type UploadMediaType = 'application/pdf' | 'image/jpeg' | 'image/png';
export function validateFile(
  filename: string,
  mime: string,
  signature: Buffer,
): UploadMediaType {
  const extension = filename.split('.').pop()?.toLowerCase();
  const valid =
    (extension === 'pdf' &&
      mime === 'application/pdf' &&
      signature.subarray(0, 5).equals(Buffer.from('%PDF-'))) ||
    (['jpg', 'jpeg'].includes(extension ?? '') &&
      mime === 'image/jpeg' &&
      signature.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) ||
    (extension === 'png' &&
      mime === 'image/png' &&
      signature
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])));
  if (!valid) throw new HttpError('UPLOAD_TYPE');
  return mime;
}
export function safeFilename(filename: string) {
  const name = filename
    .split(/[\\/]/)
    .pop()!
    // Strip control characters from client-visible filename metadata.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    .trim();
  if (!name || name.length > 255) throw new HttpError('UPLOAD_INVALID');
  return name;
}

/** Disk spool has no directory entry while receiving; only this process holds it.
 * This supplies S3's exact ContentLength without buffering a document in memory.
 */
export async function receiveUpload(
  req: Request,
  maxBytes: number,
  timeoutMs: number,
) {
  assertUploadConnected(req);
  const handle = await openUploadSpool();
  let parser: ReturnType<typeof busboy> | undefined;
  let file: Readable | undefined;
  let writing: Promise<void> | undefined;
  let bytes = 0;
  let fileCount = 0;
  let filename = '';
  let mediaType: UploadMediaType = 'application/pdf';
  let signature = Buffer.alloc(0);
  let total = 0;
  const bounded = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      total += chunk.length;
      callback(
        total > maxBytes + 16384 ? new HttpError('BODY_TOO_LARGE') : null,
        chunk,
      );
    },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rejectBody: (error: unknown) => void = () => undefined;
  const fail = (error: unknown) => {
    req.unpipe(bounded);
    req.pause();
    file?.destroy();
    parser?.destroy();
    bounded.destroy();
    rejectBody(
      error instanceof HttpError ? error : new HttpError('UPLOAD_INVALID'),
    );
  };
  const aborted = () => fail(new HttpError('UPLOAD_INVALID'));
  try {
    await new Promise<void>((resolve, reject) => {
      rejectBody = reject;
      assertUploadConnected(req);
      // Busboy 1.6 rejects headers over 16 KiB and retains only the first 1999 pairs.
      // Name is checked explicitly; fieldNameSize/headerPairs are not configurable.
      parser = busboy({
        headers: req.headers,
        preservePath: true,
        highWaterMark: 16384,
        fileHwm: 16384,
        limits: {
          files: 1,
          fields: 0,
          parts: 2,
          fileSize: maxBytes + 1,
        },
      });
      parser.on('file', (name, stream, info) => {
        file = stream;
        fileCount++;
        writing = (async () => {
          if (
            name !== 'file' ||
            fileCount !== 1 ||
            !['7bit', 'binary'].includes(info.encoding)
          )
            throw new HttpError('UPLOAD_INVALID');
          filename = safeFilename(info.filename);
          for await (const value of stream) {
            const chunk = value as Buffer;
            bytes += chunk.length;
            if (bytes > maxBytes) throw new HttpError('BODY_TOO_LARGE');
            if (signature.length < 8)
              signature = Buffer.concat([
                signature,
                chunk.subarray(0, 8 - signature.length),
              ]);
            // FileHandle.write can legally write fewer bytes than requested.
            let offset = 0;
            while (offset < chunk.length) {
              const result = await handle.write(
                chunk,
                offset,
                chunk.length - offset,
              );
              offset += result.bytesWritten;
            }
          }
          if (stream.truncated) throw new HttpError('BODY_TOO_LARGE');
          if (!bytes) throw new HttpError('UPLOAD_INVALID');
          mediaType = validateFile(filename, info.mimeType, signature);
        })();
        void writing.catch(fail);
      });
      parser.on('field', () => fail(new HttpError('UPLOAD_INVALID')));
      parser.on('filesLimit', () => fail(new HttpError('UPLOAD_INVALID')));
      parser.on('fieldsLimit', () => fail(new HttpError('UPLOAD_INVALID')));
      parser.on('partsLimit', () => fail(new HttpError('UPLOAD_INVALID')));
      parser.on('error', fail);
      parser.on('close', resolve);
      bounded.on('error', fail);
      req.once('aborted', aborted);
      req.once('error', aborted);
      assertUploadConnected(req);
      timer = setTimeout(
        () => fail(new HttpError('UPLOAD_TIMEOUT')),
        timeoutMs,
      );
      req.pipe(bounded).pipe(parser);
    });
    await writing;
    if (fileCount !== 1) throw new HttpError('UPLOAD_INVALID');
    return {
      filename,
      mediaType,
      size: bytes,
      body: () => handle.createReadStream({ start: 0, autoClose: false }),
      close: () => handle.close(),
    };
  } catch (error) {
    fail(error);
    await writing?.catch(() => undefined);
    await handle.close().catch(() => undefined);
    throw error instanceof HttpError ? error : new HttpError('UPLOAD_INVALID');
  } finally {
    clearTimeout(timer);
    req.off('aborted', aborted);
    req.off('error', aborted);
    req.unpipe(bounded);
  }
}

export function assertUploadConnected(req: Request) {
  if (req.aborted || (req.destroyed && !req.complete))
    throw new HttpError('UPLOAD_INVALID');
}
