import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  receiveUpload,
  safeFilename,
  validateFile,
} from '../src/modules/submissions/upload-body.js';
import { errorHandler } from '../src/middleware/errors.js';
import { uploadSettings } from '../src/config/uploads.js';

const pdf = Buffer.from('%PDF-1.7\nDEMO — NOT REAL FINANCIAL DATA');
function app(max = 128) {
  const api = express();
  api.post('/', async (req, res) => {
    const file = await receiveUpload(req, max, 100);
    try {
      const parts: Buffer[] = [];
      for await (const part of file.body()) parts.push(part as Buffer);
      res.json({
        size: file.size,
        filename: file.filename,
        mediaType: file.mediaType,
        roundtrip: Buffer.concat(parts).equals(pdf),
      });
    } finally {
      await file.close();
    }
  });
  api.use(errorHandler(() => {}));
  return api;
}
describe('bounded multipart receiver', () => {
  it('spools synthetic bytes and accepts exactly the file cap', async () => {
    const result = await request(app(pdf.length))
      .post('/')
      .attach('file', pdf, {
        filename: 'DEMO.pdf',
        contentType: 'application/pdf',
      });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      size: pdf.length,
      filename: 'DEMO.pdf',
      roundtrip: true,
    });
  });
  it('rejects oversized, empty, duplicate, unexpected fields, and absent files', async () => {
    expect(
      (await request(app(5)).post('/').attach('file', pdf, 'DEMO.pdf')).status,
    ).toBe(413);
    expect(
      (
        await request(app())
          .post('/')
          .attach('file', Buffer.alloc(0), 'DEMO.pdf')
      ).status,
    ).toBe(422);
    expect(
      (
        await request(app())
          .post('/')
          .attach('file', pdf, 'DEMO.pdf')
          .attach('file', pdf, 'DEMO.pdf')
      ).status,
    ).toBe(422);
    expect(
      (
        await request(app())
          .post('/')
          .field('privileged', 'true')
          .attach('file', pdf, 'DEMO.pdf')
      ).status,
    ).toBe(422);
    expect(
      (await request(app()).post('/').attach('other', pdf, 'DEMO.pdf')).status,
    ).toBe(422);
    expect(
      (
        await request(app())
          .post('/')
          .set('Content-Type', 'multipart/form-data; boundary=x')
          .send('--x--\r\n')
      ).status,
    ).toBe(422);
  });
  it('rejects mismatches, malformed multipart and oversized framing', async () => {
    expect(
      (
        await request(app()).post('/').attach('file', pdf, {
          filename: 'DEMO.png',
          contentType: 'image/png',
        })
      ).status,
    ).toBe(415);
    expect(
      (
        await request(app())
          .post('/')
          .set('Content-Type', 'multipart/form-data; boundary=x')
          .send('broken')
      ).status,
    ).toBe(422);
    expect(
      (
        await request(app())
          .post('/')
          .set('Content-Type', 'multipart/form-data; boundary=x')
          .send('x'.repeat(20000))
      ).status,
    ).toBe(413);
  });
});
it('validates signatures and sanitizes filenames without trusting paths', () => {
  expect(safeFilename('C:\\private\\DEMO.pdf')).toBe('DEMO.pdf');
  expect(safeFilename('../DEMO\u0000.pdf')).toBe('DEMO.pdf');
  expect(() => safeFilename('a'.repeat(256))).toThrow();
  expect(
    validateFile(
      'DEMO.PNG',
      'image/png',
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    ),
  ).toBe('image/png');
  expect(
    validateFile('DEMO.jpg', 'image/jpeg', Buffer.from([255, 216, 255])),
  ).toBe('image/jpeg');
  for (const [name, mime, bytes] of [
    ['DEMO.pdf', 'text/plain', pdf],
    ['DEMO.zip', 'application/pdf', pdf],
    ['DEMO.pdf', 'application/pdf', Buffer.from('html')],
  ] as const)
    expect(() => validateFile(name, mime, bytes)).toThrow();
});
it('rejects invalid limits instead of silently disabling controls', () => {
  expect(
    uploadSettings.safeParse({ UPLOAD_USER_BYTES_PER_HOUR: '0' }).success,
  ).toBe(false);
  expect(
    uploadSettings.safeParse({ UPLOAD_PROCESS_CONCURRENCY: '65' }).success,
  ).toBe(false);
  expect(
    uploadSettings.safeParse({ UPLOAD_TIMEOUT_MS: '120001' }).success,
  ).toBe(false);
});
it('times out a stalled body and rejects a client abort while reading a file', async () => {
  const { PassThrough } = await import('node:stream');
  const header = { 'content-type': 'multipart/form-data; boundary=synthetic' };
  const stalled = new PassThrough();
  Object.assign(stalled, { headers: header });
  const timed = receiveUpload(
    stalled as unknown as import('express').Request,
    128,
    20,
  );
  await expect(timed).rejects.toMatchObject({ code: 'UPLOAD_TIMEOUT' });
  stalled.destroy();
  const aborted = new PassThrough();
  Object.assign(aborted, { headers: header });
  const failure = receiveUpload(
    aborted as unknown as import('express').Request,
    128,
    100,
  );
  const assertion = expect(failure).rejects.toMatchObject({
    code: 'UPLOAD_INVALID',
  });
  // Wait until the asynchronous private spool is open and the parser is attached.
  await new Promise<void>((resolve) => {
    aborted.once('resume', () => {
      aborted.write(
        '--synthetic\r\nContent-Disposition: form-data; name="file"; filename="DEMO.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-',
      );
      aborted.emit('aborted');
      resolve();
    });
  });
  await assertion;
  aborted.destroy();
});
it('rejects an already aborted or destroyed body before starting the receive timeout', async () => {
  const { PassThrough } = await import('node:stream');
  for (const destroyed of [false, true]) {
    const req = new PassThrough();
    Object.assign(req, {
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
      aborted: !destroyed,
    });
    if (destroyed) req.destroy();
    await expect(
      receiveUpload(req as unknown as import('express').Request, 128, 100),
    ).rejects.toMatchObject({ code: 'UPLOAD_INVALID' });
    req.destroy();
  }
});
it('enforces the pinned multipart parser hardcoded header bounds', async () => {
  for (const headers of [
    'X: ' + 'a'.repeat(17000),
    'X:a\r\n'.repeat(2001).slice(0, -2),
  ]) {
    const body =
      '--x\r\nContent-Disposition: form-data; name="file"; filename="DEMO.pdf"\r\nContent-Type: application/pdf\r\n' +
      headers +
      '\r\n\r\n%PDF-1.7\r\n--x--\r\n';
    const response = await request(app(20000))
      .post('/')
      .set('Content-Type', 'multipart/form-data; boundary=x')
      .send(body);
    expect(response.status).toBe(headers.length > 16384 ? 422 : 200);
  }
});
