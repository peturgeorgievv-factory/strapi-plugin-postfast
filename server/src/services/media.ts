import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';

import type { Core } from '@strapi/strapi';

import { PluginError } from '../lib/errors';
import type { MediaItem, PostFastClient } from '../lib/postfast-client';

/** PostFast's upload limits (https://postfa.st/docs, POST /file/get-signed-upload-urls). */
export const IMAGE_LIMIT_BYTES = 10 * 1024 * 1024;
export const VIDEO_LIMIT_BYTES = 250 * 1024 * 1024;

const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;

export type UploadFile = {
  name?: string;
  url?: string;
  mime?: string;
  /** Size in KB, as Strapi's media library stores it. */
  size?: number;
  provider?: string;
  /** Smaller copies Strapi makes of an image (large, medium, small, thumbnail). */
  formats?: Record<string, UploadFile | undefined> | null;
};

type Source = {
  body: Buffer | AsyncIterable<Uint8Array>;
  length: number;
  close: () => Promise<void>;
};

const mediaError = (message: string) => new PluginError('media', message);

const sizeText = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** The first file of a single or multiple media field value. */
export const firstFile = (value: unknown): UploadFile | null => {
  const file = Array.isArray(value) ? value[0] : value;
  return file && typeof file === 'object' && typeof (file as UploadFile).url === 'string'
    ? (file as UploadFile)
    : null;
};

const readCapped = async (
  body: AsyncIterable<Uint8Array>,
  limit: number,
  name: string
): Promise<Buffer> => {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of body) {
    total += chunk.byteLength;
    if (total > limit)
      throw mediaError(`"${name}" is larger than ${sizeText(limit)}, the most PostFast takes.`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
};

/**
 * Copies an entry's media file to PostFast: a signed upload URL from the API, then a PUT of the
 * bytes, streamed when their length is known. Local uploads are read from the public folder;
 * other providers' files are downloaded from their URL (signed first for private buckets).
 */
const media = ({ strapi }: { strapi: Core.Strapi }) => {
  const openLocal = async (file: UploadFile, limit: number, name: string): Promise<Source> => {
    const publicDir = path.resolve(strapi.dirs.static.public);
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(file.url as string, 'http://localhost').pathname);
    } catch {
      throw mediaError(`"${name}" has an address that can't be read.`);
    }
    const filePath = path.resolve(publicDir, `.${pathname}`);
    if (!filePath.startsWith(publicDir + path.sep)) {
      throw mediaError(`"${name}" is not in the public folder, so it can't be read.`);
    }
    let size: number;
    try {
      size = (await stat(filePath)).size;
    } catch {
      throw mediaError(`"${name}" is missing from the uploads folder.`);
    }
    if (size > limit)
      throw mediaError(`"${name}" is ${sizeText(size)}. PostFast takes up to ${sizeText(limit)}.`);
    const stream = createReadStream(filePath);
    return {
      body: stream,
      length: size,
      close: async () => {
        stream.destroy();
      },
    };
  };

  const signedUrl = async (file: UploadFile): Promise<string> => {
    try {
      const fileService = strapi.plugin('upload')?.service('file') as
        { signFileUrls?: (file: UploadFile) => Promise<UploadFile> } | undefined;
      if (typeof fileService?.signFileUrls === 'function') {
        return (await fileService.signFileUrls({ ...file })).url ?? (file.url as string);
      }
    } catch (error) {
      // An unsigned URL still works for public buckets; the download reports the rest.
      strapi.log.warn(`[postfast] Could not sign the media URL: ${(error as Error).message}`);
    }
    return file.url as string;
  };

  const openRemote = async (file: UploadFile, limit: number, name: string): Promise<Source> => {
    const url = await signedUrl(file);
    if (!/^https?:\/\//i.test(url))
      throw mediaError(`"${name}" has no web address PostFast can use.`);
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { 'accept-encoding': 'identity' },
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
    } catch (error) {
      throw mediaError(
        `"${name}" could not be downloaded from ${new URL(url).host} (${(error as Error).message}).`
      );
    }
    const close = async () => {
      try {
        await response.body?.cancel();
      } catch {
        // The body was already read or closed: nothing is left to release.
      }
    };
    if (!response.ok || !response.body) {
      await close();
      throw mediaError(
        `"${name}" could not be downloaded from ${new URL(url).host} (HTTP ${response.status}).`
      );
    }
    const length = Number(response.headers.get('content-length'));
    const encoding = response.headers.get('content-encoding');
    if (Number.isInteger(length) && length > 0 && (!encoding || encoding === 'identity')) {
      if (length > limit) {
        await close();
        throw mediaError(
          `"${name}" is ${sizeText(length)}. PostFast takes up to ${sizeText(limit)}.`
        );
      }
      return { body: response.body as unknown as AsyncIterable<Uint8Array>, length, close };
    }
    // No usable length: read it whole, within the limit, so the upload can state its size.
    const buffer = await readCapped(
      response.body as unknown as AsyncIterable<Uint8Array>,
      limit,
      name
    );
    return { body: buffer, length: buffer.length, close: async () => undefined };
  };

  return {
    /** Uploads the file to PostFast and returns the media item for the posts. */
    async upload(original: UploadFile, client: PostFastClient): Promise<MediaItem> {
      const name = original.name || 'The media file';
      const mime = (original.mime || '').toLowerCase();
      const type = mime.startsWith('video/') ? 'VIDEO' : mime.startsWith('image/') ? 'IMAGE' : null;
      if (!type) {
        throw mediaError(
          `"${name}" is ${mime ? `a ${mime} file` : 'not an image or a video'}. PostFast posts images and videos.`
        );
      }
      const limit = type === 'VIDEO' ? VIDEO_LIMIT_BYTES : IMAGE_LIMIT_BYTES;
      const fits = (candidate: UploadFile | undefined) =>
        Boolean(candidate?.url) && Math.round((candidate?.size ?? 0) * 1024) <= limit * 1.01;
      // An image over the limit goes as Strapi's own large copy (1000 px), when it has one.
      const large = original.formats?.large;
      const file =
        type === 'IMAGE' && !fits(original) && large && fits(large) && large.mime === original.mime
          ? large
          : original;
      if (!fits(file)) {
        const size = Math.round((file.size ?? 0) * 1024);
        throw mediaError(
          `"${name}" is ${sizeText(size)}. PostFast takes up to ${sizeText(limit)}.`
        );
      }

      const url = file.url as string;
      const source = url.startsWith('//')
        ? await openRemote({ ...file, url: `https:${url}` }, limit, name)
        : url.startsWith('/')
          ? await openLocal(file, limit, name)
          : await openRemote(file, limit, name);
      try {
        const upload = await client.getSignedUpload(mime);
        await client.uploadToSignedUrl(upload.signedUrl, mime, source.body, source.length);
        return { key: upload.key, type, sortOrder: 0 };
      } finally {
        await source.close();
      }
    },
  };
};

export default media;
export type MediaService = ReturnType<typeof media>;
