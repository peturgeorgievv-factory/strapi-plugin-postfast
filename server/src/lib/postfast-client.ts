/**
 * A small client for the PostFast REST API (https://postfa.st/docs). It only sends requests:
 * where the key comes from and what to do with an error is up to the caller.
 */
import { STATUS_CODES } from 'node:http';

export const DEFAULT_API_URL = 'https://api.postfa.st';

const REQUEST_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 5 * 60_000;

export type SocialAccount = {
  id: string;
  platform: string;
  platformUsername: string | null;
  displayName: string | null;
  connectionStatus: 'CONNECTED' | 'DISABLED' | string;
  disabledReason: string | null;
};

export type PinterestBoard = { id: string; boardId: string; name: string };
export type GbpLocation = {
  id: string;
  locationId: string;
  title: string;
  address?: string | null;
};
export type SignedUpload = { key: string; signedUrl: string };

export type MediaItem = { key: string; type: 'IMAGE' | 'VIDEO'; sortOrder: number };

export type PostInput = {
  content: string;
  socialMediaId: string;
  scheduledAt: string;
  mediaItems?: MediaItem[];
};

export type CreatePostsBody = {
  posts: PostInput[];
  status: 'SCHEDULED';
  approvalStatus: 'APPROVED' | 'PENDING_APPROVAL';
  controls?: Record<string, string>;
};

export type RemotePost = {
  id: string;
  status: string;
  approvalStatus: string | null;
  socialMediaId: string | null;
  platform: string | null;
  scheduledAt: string | null;
  publishedAt: string | null;
  failedAt: string | null;
  platformPostId: string | null;
  lastError: { message: string; code?: string | null } | null;
};

/** An API answer other than 2xx, or no answer at all. */
export class PostFastError extends Error {
  /** HTTP status, or 0 when PostFast could not be reached. */
  readonly status: number;
  /** PostFast's error code (`message` when it is a code, e.g. `subscription.required`). */
  readonly code: string | null;
  /** Seconds to wait before calling this endpoint again (429 only). */
  readonly retryAfterSeconds: number | null;
  /** True when the request may have been carried out even though no answer came back. */
  readonly uncertain: boolean;

  constructor(
    message: string,
    options: {
      status: number;
      code?: string | null;
      retryAfterSeconds?: number | null;
      uncertain?: boolean;
    }
  ) {
    super(message);
    this.name = 'PostFastError';
    this.status = options.status;
    this.code = options.code ?? null;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
    this.uncertain = options.uncertain ?? false;
  }
}

type ErrorBody = { message?: unknown; description?: unknown };

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

// PostFast puts the status text ("Bad Request") in `description` when it has no sentence.
const STATUS_TEXTS = new Set(Object.values(STATUS_CODES));

/** PostFast's own words for an error: its description, else its message, else the status. */
export const describeErrorBody = (
  status: number,
  body: unknown
): { text: string; code: string | null } => {
  const { message, description } = (body && typeof body === 'object' ? body : {}) as ErrorBody;
  const messageText = Array.isArray(message)
    ? message.filter((item): item is string => typeof item === 'string').join('; ')
    : typeof message === 'string'
      ? message.trim()
      : '';
  const code =
    typeof message === 'string' && /^[A-Za-z][\w-]*(\.[\w-]+)+$/.test(message) ? message : null;
  const descriptionText = typeof description === 'string' ? description.trim() : '';
  const text =
    (descriptionText && !STATUS_TEXTS.has(descriptionText) ? descriptionText : '') ||
    messageText ||
    `HTTP ${status}${STATUS_CODES[status] ? ` ${STATUS_CODES[status]}` : ''}`;
  return { text, code };
};

const parseRetryAfter = (value: string | null): number | null => {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, Math.ceil((date - Date.now()) / 1000));
};

const reachError = (error: unknown, uncertain: boolean): PostFastError => {
  const timedOut =
    error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
  const reason = timedOut ? 'PostFast did not answer in time' : 'PostFast could not be reached';
  const cause = !timedOut && error instanceof Error && error.message ? ` (${error.message})` : '';
  return new PostFastError(`${reason}${cause}.`, { status: 0, uncertain });
};

export type PostFastClientOptions = {
  apiKey: string;
  baseUrl?: string;
  /** Sent as X-PostFast-Client, so PostFast support can tell this integration apart. */
  clientName: string;
  fetch?: typeof fetch;
};

export const createPostFastClient = ({
  apiKey,
  baseUrl = DEFAULT_API_URL,
  clientName,
  fetch: fetchImpl = globalThis.fetch,
}: PostFastClientOptions) => {
  const root = baseUrl.replace(/\/+$/, '');

  const request = async <T>(
    method: 'GET' | 'POST',
    path: string,
    { body, query }: { body?: unknown; query?: Record<string, string> } = {}
  ): Promise<T> => {
    const url = new URL(`${root}${path}`);
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: {
          'pf-api-key': apiKey,
          'x-postfast-client': clientName,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        // A redirect would carry the key to another host.
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      // Without an answer, a POST may still have been carried out.
      throw reachError(error, method === 'POST');
    }
    let text = '';
    try {
      text = await response.text();
    } catch {
      // A body cut off mid-way reads as empty; the status still says what happened.
    }
    if (!response.ok) {
      const described = describeErrorBody(response.status, parseJson(text));
      const { code } = described;
      // A 5xx body holds no sentence for people, only a code.
      const message =
        response.status >= 500
          ? `PostFast had a problem (HTTP ${response.status}). Try again later.`
          : described.text;
      throw new PostFastError(message, {
        status: response.status,
        code,
        retryAfterSeconds:
          response.status === 429 ? parseRetryAfter(response.headers.get('retry-after')) : null,
        // A 5xx can come after the posts were saved.
        uncertain: method === 'POST' && response.status >= 500,
      });
    }
    return (text ? parseJson(text) : undefined) as T;
  };

  return {
    listAccounts: () => request<SocialAccount[]>('GET', '/social-media/my-social-accounts'),

    listPinterestBoards: (accountId: string) =>
      request<PinterestBoard[]>(
        'GET',
        `/social-media/${encodeURIComponent(accountId)}/pinterest-boards`
      ),

    listGbpLocations: (accountId: string) =>
      request<GbpLocation[]>('GET', `/social-media/${encodeURIComponent(accountId)}/gbp-locations`),

    getSignedUpload: async (contentType: string): Promise<SignedUpload> => {
      const uploads = await request<SignedUpload[]>('POST', '/file/get-signed-upload-urls', {
        body: { contentType, count: 1 },
      });
      const upload = Array.isArray(uploads) ? uploads[0] : undefined;
      if (!upload?.key || !upload.signedUrl) {
        throw new PostFastError('PostFast returned no upload URL.', { status: 502 });
      }
      return upload;
    },

    /** PUTs the file to a signed upload URL. The URL is a credential, so it is never logged. */
    uploadToSignedUrl: async (
      signedUrl: string,
      contentType: string,
      body: Buffer | AsyncIterable<Uint8Array>,
      contentLength: number
    ): Promise<void> => {
      let response: Response;
      try {
        response = await fetchImpl(signedUrl, {
          method: 'PUT',
          headers: { 'content-type': contentType, 'content-length': String(contentLength) },
          body: body as RequestInit['body'],
          redirect: 'error',
          signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
          // Needed by Node's fetch to send a streamed body.
          duplex: 'half',
        } as RequestInit & { duplex: 'half' });
      } catch (error) {
        throw reachError(error, false);
      }
      try {
        // Read the answer so the connection is released.
        await response.arrayBuffer();
      } catch {
        // Nothing in the answer is needed.
      }
      if (!response.ok) {
        throw new PostFastError(`PostFast's storage refused the file (HTTP ${response.status}).`, {
          status: response.status,
        });
      }
    },

    createPosts: async (body: CreatePostsBody): Promise<string[]> => {
      const result = await request<{ postIds?: unknown }>('POST', '/social-posts', { body });
      const ids = result?.postIds;
      if (
        !Array.isArray(ids) ||
        ids.length !== body.posts.length ||
        ids.some((id) => typeof id !== 'string')
      ) {
        throw new PostFastError('PostFast answered without the ids of the new posts.', {
          status: 502,
          uncertain: true,
        });
      }
      return ids as string[];
    },

    /** Up to 100 posts by id. Ids PostFast no longer has are left out of the answer. */
    getPosts: async (ids: string[]): Promise<RemotePost[]> => {
      if (ids.length === 0) return [];
      const result = await request<{ data?: RemotePost[] }>('GET', '/social-posts', {
        query: { ids: ids.join(',') },
      });
      return Array.isArray(result?.data) ? result.data : [];
    },
  };
};

export type PostFastClient = ReturnType<typeof createPostFastClient>;
