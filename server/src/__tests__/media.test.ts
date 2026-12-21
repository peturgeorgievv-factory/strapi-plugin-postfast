import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { PluginError } from '../lib/errors';
import type { PostFastClient } from '../lib/postfast-client';
import media, { IMAGE_LIMIT_BYTES } from '../services/media';

const PNG = Buffer.alloc(3000, 7);

const collect = async (body: Buffer | AsyncIterable<Uint8Array>): Promise<Buffer> => {
  if (Buffer.isBuffer(body)) return body;
  const chunks: Buffer[] = [];
  for await (const chunk of body) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
};

/** A client that records the upload instead of sending it. */
const recordingClient = () => {
  const uploads: Array<{ contentType: string; bytes: Buffer; length: number }> = [];
  const client = {
    getSignedUpload: jest.fn(async (contentType: string) => ({
      key: `image/00000000-0000-4000-8000-000000000000.${contentType.split('/')[1]}`,
      signedUrl: 'https://storage.example.test/put?signature=secret',
    })),
    uploadToSignedUrl: jest.fn(
      async (
        _url: string,
        contentType: string,
        body: Buffer | AsyncIterable<Uint8Array>,
        length: number
      ) => {
        uploads.push({ contentType, bytes: await collect(body), length });
      }
    ),
  };
  return { client: client as unknown as PostFastClient, uploads, raw: client };
};

describe('media upload', () => {
  let publicDir: string;
  let server: http.Server;
  let base: string;
  const service = () =>
    media({
      strapi: {
        dirs: { static: { public: publicDir } },
        plugin: () => undefined,
        log: { warn: jest.fn() },
      } as never,
    });

  beforeAll(async () => {
    publicDir = mkdtempSync(path.join(tmpdir(), 'postfast-media-'));
    mkdirSync(path.join(publicDir, 'uploads'));
    writeFileSync(path.join(publicDir, 'uploads', 'cover.png'), PNG);
    server = http.createServer((req, res) => {
      if (req.url === '/with-length.png') {
        res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(PNG.length) });
        res.end(PNG);
      } else if (req.url === '/chunked.png') {
        res.writeHead(200, { 'content-type': 'image/png' });
        res.write(PNG.subarray(0, 1000));
        res.end(PNG.subarray(1000));
      } else if (req.url === '/huge.png') {
        res.writeHead(200, { 'content-type': 'image/png' });
        res.write(Buffer.alloc(IMAGE_LIMIT_BYTES));
        res.end(Buffer.alloc(10));
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(publicDir, { recursive: true, force: true });
  });

  it('reads a local upload from the public folder', async () => {
    const { client, uploads } = recordingClient();
    const item = await service().upload(
      { name: 'cover.png', url: '/uploads/cover.png', mime: 'image/png', size: 3 },
      client
    );
    expect(item).toEqual({
      key: 'image/00000000-0000-4000-8000-000000000000.png',
      type: 'IMAGE',
      sortOrder: 0,
    });
    expect(uploads).toEqual([{ contentType: 'image/png', bytes: PNG, length: PNG.length }]);
  });

  it('never reads outside the public folder', async () => {
    const { client, raw } = recordingClient();
    await expect(
      service().upload(
        { name: 'x', url: '/uploads/..%2f..%2f..%2fetc%2fpasswd', mime: 'image/png' },
        client
      )
    ).rejects.toThrow('is not in the public folder');
    await expect(
      service().upload({ name: 'x', url: '/../../../../etc/hosts', mime: 'image/png' }, client)
    ).rejects.toThrow('is missing from the uploads folder');
    expect(raw.getSignedUpload).not.toHaveBeenCalled();
  });

  it('streams a remote file of known length, and reads one without a length', async () => {
    const { client, uploads } = recordingClient();
    await service().upload(
      { name: 'a.png', url: `${base}/with-length.png`, mime: 'image/png' },
      client
    );
    await service().upload(
      { name: 'b.png', url: `${base}/chunked.png`, mime: 'image/png' },
      client
    );
    expect(uploads.map((upload) => [upload.length, upload.bytes.equals(PNG)])).toEqual([
      [PNG.length, true],
      [PNG.length, true],
    ]);
  });

  it('stops reading a file that turns out larger than PostFast takes', async () => {
    const { client, raw } = recordingClient();
    await expect(
      service().upload({ name: 'huge.png', url: `${base}/huge.png`, mime: 'image/png' }, client)
    ).rejects.toThrow('is larger than 10.0 MB');
    expect(raw.getSignedUpload).not.toHaveBeenCalled();
  });

  it("sends Strapi's large copy of an image over the limit", async () => {
    const { client, uploads } = recordingClient();
    await service().upload(
      {
        name: 'photo.png',
        url: `${base}/missing-original.png`,
        mime: 'image/png',
        size: 12_000,
        formats: { large: { url: '/uploads/cover.png', mime: 'image/png', size: 3 } },
      },
      client
    );
    expect(uploads[0].bytes).toEqual(PNG);
  });

  it('explains files PostFast cannot take', async () => {
    const { client } = recordingClient();
    await expect(
      service().upload(
        { name: 'doc.pdf', url: '/uploads/doc.pdf', mime: 'application/pdf' },
        client
      )
    ).rejects.toThrow('"doc.pdf" is a application/pdf file. PostFast posts images and videos.');
    await expect(
      service().upload(
        { name: 'video.mp4', url: '/uploads/video.mp4', mime: 'video/mp4', size: 300 * 1024 },
        client
      )
    ).rejects.toThrow('PostFast takes up to 250.0 MB');
    await expect(
      service().upload({ name: 'gone.png', url: `${base}/gone.png`, mime: 'image/png' }, client)
    ).rejects.toBeInstanceOf(PluginError);
  });
});
