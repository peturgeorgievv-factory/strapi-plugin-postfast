/**
 * The publish flow against a mocked PostFast API: a real HTTP server stands in for
 * api.postfa.st and its storage, and an in-memory Strapi runs the plugin's own services and
 * document middleware.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createPublishMiddleware } from '../document-middleware';
import { createAfterCommit } from '../lib/after-commit';
import type { ContentTypeConfig } from '../lib/config';
import services from '../services';
import type { DeliveriesService, Delivery } from '../services/deliveries';
import type { PublisherService } from '../services/publisher';

const API_KEY = 'pf_integration_key';
const ACCOUNTS = {
  x: '11111111-1111-4111-8111-111111111111',
  linkedin: '22222222-2222-4222-8222-222222222222',
  instagram: '33333333-3333-4333-8333-333333333333',
  threads: '44444444-4444-4444-8444-444444444444',
  pinterest: '55555555-5555-4555-8555-555555555555',
};
const IMAGE = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

type CreateCall = {
  body: {
    posts: Array<Record<string, unknown>>;
    status: string;
    approvalStatus: string;
    controls?: Record<string, string>;
  };
};

/** The mocked PostFast API. */
const createMockPostFast = () => {
  const state = {
    createCalls: [] as CreateCall[],
    uploads: new Map<string, { contentType: string; bytes: Buffer }>(),
    posts: new Map<string, Record<string, unknown>>(),
    // Scenario switches
    keyValid: true,
    rateLimited: false,
    refuseInstagramWithoutMedia: true,
  };

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks);
    const url = new URL(req.url ?? '/', 'http://localhost');
    const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };

    if (req.method === 'PUT' && url.pathname.startsWith('/storage/')) {
      const key = decodeURIComponent(url.pathname.slice('/storage/'.length));
      if (Number(req.headers['content-length']) !== raw.length)
        return send(400, { error: 'length' });
      state.uploads.set(key, { contentType: String(req.headers['content-type']), bytes: raw });
      return send(200, {});
    }

    if (req.headers['pf-api-key'] !== API_KEY || !state.keyValid) {
      return send(403, {
        statusCode: 403,
        message: 'Invalid API key. The provided key does not match any workspace.',
        error: 'Forbidden',
      });
    }
    if (
      req.headers['x-postfast-client'] !==
      `strapi-plugin-postfast/${require('../../../package.json').version}`
    ) {
      return send(400, { message: 'missing client header' });
    }

    if (req.method === 'GET' && url.pathname === '/social-media/my-social-accounts') {
      return send(200, [
        {
          id: ACCOUNTS.x,
          platform: 'X',
          platformUsername: 'postfast',
          displayName: null,
          connectionStatus: 'CONNECTED',
          disabledReason: null,
        },
        {
          id: ACCOUNTS.linkedin,
          platform: 'LINKEDIN',
          platformUsername: null,
          displayName: 'PostFast',
          connectionStatus: 'CONNECTED',
          disabledReason: null,
        },
        {
          id: ACCOUNTS.instagram,
          platform: 'INSTAGRAM',
          platformUsername: 'postfast.app',
          displayName: null,
          connectionStatus: 'CONNECTED',
          disabledReason: null,
        },
        {
          id: ACCOUNTS.threads,
          platform: 'THREADS',
          platformUsername: 'pf',
          displayName: null,
          connectionStatus: 'DISABLED',
          disabledReason: 'TOKEN_REVOKED',
        },
        {
          id: ACCOUNTS.pinterest,
          platform: 'PINTEREST',
          platformUsername: 'pf',
          displayName: null,
          connectionStatus: 'CONNECTED',
          disabledReason: null,
        },
      ]);
    }

    if (req.method === 'POST' && url.pathname === '/file/get-signed-upload-urls') {
      const { contentType } = JSON.parse(raw.toString());
      const key = `image/${randomUUID()}.png`;
      const address = server.address() as AddressInfo;
      return send(201, [
        {
          key,
          signedUrl: `http://127.0.0.1:${address.port}/storage/${encodeURIComponent(key)}?sig=secret`,
          contentType,
        },
      ]);
    }

    if (req.method === 'POST' && url.pathname === '/social-posts') {
      const body = JSON.parse(raw.toString());
      state.createCalls.push({ body });
      if (state.rateLimited) {
        return send(
          429,
          {
            statusCode: 429,
            message: 'Too many requests. Please try again later.',
            error: 'Too Many Requests',
          },
          { 'retry-after': '37' }
        );
      }
      const instagramWithoutMedia = body.posts.some(
        (post: Record<string, unknown>) =>
          post.socialMediaId === ACCOUNTS.instagram &&
          !(post.mediaItems as unknown[] | undefined)?.length
      );
      if (state.refuseInstagramWithoutMedia && instagramWithoutMedia) {
        return send(400, {
          statusCode: 400,
          message: 'media.required',
          error: 'BAD_REQUEST',
          description: 'Instagram posts need an image or a video.',
        });
      }
      const missingMedia = body.posts
        .flatMap((post: { mediaItems?: Array<{ key: string }> }) => post.mediaItems ?? [])
        .find((item: { key: string }) => !state.uploads.has(item.key));
      if (missingMedia)
        return send(400, {
          message: 'media.invalidMedia',
          description: 'Invalid media files: not uploaded',
        });
      const postIds = body.posts.map((post: Record<string, unknown>) => {
        const id = randomUUID();
        state.posts.set(id, {
          id,
          status: 'SCHEDULED',
          approvalStatus: body.approvalStatus,
          socialMediaId: post.socialMediaId,
          scheduledAt: post.scheduledAt,
          publishedAt: null,
          lastError: null,
        });
        return id;
      });
      return send(201, { postIds });
    }

    if (req.method === 'GET' && url.pathname === '/social-posts') {
      const ids = (url.searchParams.get('ids') ?? '').split(',');
      return send(200, {
        data: ids.map((id) => state.posts.get(id)).filter(Boolean),
        totalCount: null,
        pageInfo: {},
      });
    }

    return send(404, { message: 'notFound' });
  });

  return { server, state };
};

/** An in-memory Strapi with what the plugin uses. */
const createFakeStrapi = ({ apiUrl, publicDir }: { apiUrl: string; publicDir: string }) => {
  const store = new Map<string, unknown>();
  const rows: Delivery[] = [];
  let nextId = 1;
  const articles: Array<Record<string, unknown>> = [];

  const schemas: Record<
    string,
    {
      uid: string;
      attributes: Record<string, Record<string, unknown>>;
      options?: Record<string, unknown>;
    }
  > = {
    'api::article.article': {
      uid: 'api::article.article',
      options: { draftAndPublish: true },
      attributes: {
        title: { type: 'string' },
        description: { type: 'text' },
        slug: { type: 'uid' },
        cover: { type: 'media' },
      },
    },
  };

  const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([key, value]) => {
      if (value && typeof value === 'object' && '$notNull' in (value as object))
        return row[key] !== null && row[key] !== undefined;
      return row[key] === value;
    });

  const deliveryQuery = {
    findOne: async ({ where }: { where: Record<string, unknown> }) =>
      rows.find((row) => matches(row, where)) ?? null,
    findMany: async ({ where }: { where: Record<string, unknown> }) =>
      rows.filter((row) => matches(row, where)).reverse(),
    count: async ({ where }: { where: Record<string, unknown> }) =>
      rows.filter((row) => matches(row, where)).length,
    create: async ({ data }: { data: Partial<Delivery> }) => {
      if (rows.some((row) => row.claimKey === data.claimKey)) {
        throw Object.assign(new Error('UNIQUE constraint failed: postfast_deliveries.claim_key'), {
          code: 'SQLITE_CONSTRAINT_UNIQUE',
        });
      }
      const now = new Date().toISOString();
      const row = { ...data, id: nextId++, createdAt: now, updatedAt: now } as Delivery;
      rows.push(row);
      return row;
    },
    update: async ({ where, data }: { where: { id: number }; data: Partial<Delivery> }) => {
      const row = rows.find((item) => item.id === where.id) as Delivery;
      Object.assign(row, data, { updatedAt: new Date().toISOString() });
      return row;
    },
  };

  const articleQuery = {
    findMany: async ({ where }: { where: Record<string, unknown> }) =>
      articles.filter((row) => matches(row, where)),
    findOne: async ({ where }: { where: Record<string, unknown> }) =>
      articles.find((row) => matches(row, where)) ?? null,
  };

  const strapi: Record<string, unknown> = {
    log: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
    dirs: { static: { public: publicDir } },
    config: {
      get: (key: string) => (key === 'admin.secrets.encryptionKey' ? undefined : undefined),
    },
    service: () => undefined,
    store: () => ({
      get: async ({ key }: { key: string }) => store.get(key) ?? null,
      set: async ({ key, value }: { key: string; value: unknown }) => {
        store.set(key, JSON.parse(JSON.stringify(value)));
      },
      delete: async ({ key }: { key: string }) => {
        store.delete(key);
      },
    }),
    getModel: (uid: string) => schemas[uid],
    db: {
      query: (uid: string) => (uid === 'plugin::postfast.delivery' ? deliveryQuery : articleQuery),
      transaction: async (
        callback: (context: { onCommit: (task: () => unknown) => void }) => unknown
      ) => {
        const tasks: Array<() => unknown> = [];
        await callback({ onCommit: (task) => tasks.push(task) });
        for (const task of tasks) await task();
      },
    },
    documents: () => ({
      findOne: async ({ documentId, status }: { documentId: string; status: string }) =>
        articles.find(
          (row) =>
            row.documentId === documentId &&
            (status === 'published' ? row.publishedAt : !row.publishedAt)
        ) ?? null,
    }),
  };

  const instances = new Map<string, unknown>();
  strapi.plugin = (name: string) =>
    name === 'postfast'
      ? {
          service: (service: keyof typeof services) => {
            if (!instances.has(service))
              instances.set(service, services[service]({ strapi: strapi as never }));
            return instances.get(service);
          },
          config: (key: string) => (key === 'apiUrl' ? apiUrl : undefined),
        }
      : undefined;

  return { strapi, store, rows, articles };
};

const CONFIG: ContentTypeConfig = {
  enabled: true,
  accounts: [{ id: ACCOUNTS.x }, { id: ACCOUNTS.linkedin }, { id: ACCOUNTS.threads }],
  textTemplate: '{title}\n\n{description}\n\n{url}',
  urlTemplate: 'https://blog.example.com/{slug}',
  mediaField: 'cover',
  mode: 'approval',
  delayMinutes: 5,
  trigger: 'first',
  locales: [],
};

describe('publish flow against a mocked PostFast API', () => {
  let mock: ReturnType<typeof createMockPostFast>;
  let fake: ReturnType<typeof createFakeStrapi>;
  let publicDir: string;
  let baseUrl: string;
  let middleware: ReturnType<typeof createPublishMiddleware>;

  beforeAll(async () => {
    mock = createMockPostFast();
    await new Promise<void>((resolve) => mock.server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(mock.server.address() as AddressInfo).port}`;
    publicDir = mkdtempSync(path.join(tmpdir(), 'postfast-public-'));
    mkdirSync(path.join(publicDir, 'uploads'));
    writeFileSync(path.join(publicDir, 'uploads', 'cover.png'), IMAGE);
  });

  afterAll(async () => {
    await new Promise((resolve) => mock.server.close(resolve));
    rmSync(publicDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    mock.state.createCalls.length = 0;
    mock.state.uploads.clear();
    mock.state.keyValid = true;
    mock.state.rateLimited = false;
    fake = createFakeStrapi({ apiUrl: baseUrl, publicDir });
    fake.store.set('api-key', {
      value: API_KEY,
      encrypted: false,
      savedAt: new Date().toISOString(),
    });
    fake.store.set('content-type:api::article.article', CONFIG);
    middleware = createPublishMiddleware(
      fake.strapi as never,
      createAfterCommit(fake.strapi.db as never)
    );
  });

  const publisher = () =>
    (fake.strapi.plugin as (name: string) => { service: (name: string) => unknown })(
      'postfast'
    ).service('publisher') as PublisherService;
  const deliveries = () =>
    (fake.strapi.plugin as (name: string) => { service: (name: string) => unknown })(
      'postfast'
    ).service('deliveries') as DeliveriesService;

  /** Publishes a document the way the Document Service does, through the middleware. */
  const publish = async (documentId: string, data: Record<string, unknown> = {}) => {
    const published = {
      id: fake.articles.length + 1,
      documentId,
      title: 'Launch day',
      description: 'Everything that shipped this week.',
      slug: 'launch-day',
      cover: {
        name: 'cover.png',
        url: '/uploads/cover.png',
        mime: 'image/png',
        size: IMAGE.length / 1024,
      },
      publishedAt: new Date(),
      ...data,
    };
    const result = { documentId, entries: [published] };
    const returned = await middleware(
      {
        uid: 'api::article.article',
        action: 'publish',
        params: { documentId },
        contentType: { options: { draftAndPublish: true } },
      } as never,
      async () => {
        fake.articles.push(published);
        return result;
      }
    );
    expect(returned).toBe(result);
    return result;
  };

  it('sends one request of posts held for approval, with the uploaded image', async () => {
    await publish('doc-1');

    expect(mock.state.createCalls).toHaveLength(1);
    const { body } = mock.state.createCalls[0];
    expect(body.status).toBe('SCHEDULED');
    expect(body.approvalStatus).toBe('PENDING_APPROVAL');
    expect(body.posts.map((post) => post.socialMediaId)).toEqual([ACCOUNTS.x, ACCOUNTS.linkedin]);
    expect(body.posts[0].content).toBe(
      'Launch day\n\nEverything that shipped this week.\n\nhttps://blog.example.com/launch-day'
    );
    const scheduledIn = Date.parse(String(body.posts[0].scheduledAt)) - Date.now();
    expect(scheduledIn).toBeGreaterThan(4 * 60_000);
    expect(scheduledIn).toBeLessThanOrEqual(5 * 60_000);

    const [mediaItem] = body.posts[0].mediaItems as Array<{ key: string; type: string }>;
    expect(mediaItem.type).toBe('IMAGE');
    expect(mock.state.uploads.get(mediaItem.key)).toEqual({
      contentType: 'image/png',
      bytes: IMAGE,
    });

    const [delivery] = fake.rows;
    expect(delivery.state).toBe('partial');
    expect(delivery.source).toBe('publish');
    expect(delivery.mediaName).toBe('cover.png');
    expect(
      delivery.posts?.map((post) => [post.account, Boolean(post.postId), post.error ?? null])
    ).toEqual([
      ['@postfast', true, null],
      ['PostFast', true, null],
      [
        '@pf',
        false,
        'This account is disconnected in PostFast (TOKEN_REVOKED). Reconnect it in PostFast, then send again.',
      ],
    ]);
    expect(JSON.stringify(fake.rows)).not.toContain(API_KEY);
  });

  it('does not send again when the entry is published again', async () => {
    await publish('doc-2');
    // The entry is published now, so the next publish is a re-publish.
    await publish('doc-2', { title: 'Launch day (updated)' });
    expect(mock.state.createCalls).toHaveLength(1);
    expect(fake.rows).toHaveLength(1);
  });

  it('sends on every publish when set to, once per publish', async () => {
    fake.store.set('content-type:api::article.article', {
      ...CONFIG,
      trigger: 'every',
      accounts: [{ id: ACCOUNTS.x }],
    });
    await publish('doc-3');
    await publish('doc-3');
    expect(mock.state.createCalls).toHaveLength(2);

    // The same publish arriving twice (another server, a retry) is sent once.
    const job = {
      uid: 'api::article.article',
      documentId: 'doc-3',
      locale: '',
      claimKey: 'publish:api::article.article:doc-3::1:same',
      source: 'publish' as const,
      config: { ...CONFIG, accounts: [{ id: ACCOUNTS.x }] },
    };
    const [first, second] = await Promise.all([publisher().send(job), publisher().send(job)]);
    expect([first, second].filter(Boolean)).toHaveLength(1);
    expect(mock.state.createCalls).toHaveLength(3);
  });

  it('auto mode schedules approved posts', async () => {
    fake.store.set('content-type:api::article.article', {
      ...CONFIG,
      mode: 'auto',
      delayMinutes: 30,
      accounts: [{ id: ACCOUNTS.x }],
    });
    await publish('doc-4');
    const { body } = mock.state.createCalls[0];
    expect(body.approvalStatus).toBe('APPROVED');
    const scheduledIn = Date.parse(String(body.posts[0].scheduledAt)) - Date.now();
    expect(scheduledIn).toBeGreaterThan(29 * 60_000);
  });

  it('sends the other posts when PostFast refuses one, and shows its words', async () => {
    fake.store.set('content-type:api::article.article', {
      ...CONFIG,
      mediaField: null,
      accounts: [{ id: ACCOUNTS.x }, { id: ACCOUNTS.instagram }, { id: ACCOUNTS.linkedin }],
    });
    await publish('doc-5');

    // The batch, then each post alone.
    expect(mock.state.createCalls.map((call) => call.body.posts.length)).toEqual([3, 1, 1, 1]);
    const [delivery] = fake.rows;
    expect(delivery.state).toBe('partial');
    expect(delivery.posts?.map((post) => post.error ?? post.postId?.length)).toEqual([
      36,
      'Instagram posts need an image or a video.',
      36,
    ]);
  });

  it('records a bad key and still returns the publish', async () => {
    mock.state.keyValid = false;
    await publish('doc-6');
    const [delivery] = fake.rows;
    expect(delivery.state).toBe('failed');
    expect(delivery.error).toBe('Invalid API key. The provided key does not match any workspace.');
  });

  it('waits out a 429 without calling PostFast again', async () => {
    mock.state.rateLimited = true;
    await publish('doc-7');
    expect(mock.state.createCalls).toHaveLength(1);
    expect(fake.rows[0].state).toBe('failed');
    expect(fake.rows[0].posts?.[0].error).toBe(
      "PostFast's rate limit for this action is reached. Try again in 37 seconds."
    );

    const uploadsBefore = mock.state.uploads.size;
    await publish('doc-8');
    // Blocked locally: no second POST /social-posts, and no upload, while the wait runs.
    expect(mock.state.createCalls).toHaveLength(1);
    expect(mock.state.uploads.size).toBe(uploadsBefore);
    expect(fake.rows[1].state).toBe('failed');
    expect(fake.rows[1].error).toMatch(
      /^PostFast's rate limit for this action is reached\. Try again in \d+ seconds\.$/
    );
  });

  it('records PostFast being down and still returns the publish', async () => {
    fake.strapi.plugin = ((original) => (name: string) => {
      const plugin = original(name);
      return name === 'postfast' ? { ...plugin, config: () => 'http://127.0.0.1:9' } : plugin;
    })(fake.strapi.plugin as (name: string) => Record<string, unknown>);
    await publish('doc-9');
    const [delivery] = fake.rows;
    expect(delivery.state).toBe('failed');
    expect(delivery.error).toMatch(/^PostFast could not be reached/);
  });

  it('refreshes the state of the posts from PostFast', async () => {
    await publish('doc-10');
    const [delivery] = fake.rows;
    const [first, second] = delivery.posts ?? [];
    mock.state.posts.set(first.postId as string, {
      ...mock.state.posts.get(first.postId as string),
      status: 'PUBLISHED',
      approvalStatus: 'APPROVED',
      publishedAt: '2027-01-01T10:00:00.000Z',
    });
    mock.state.posts.delete(second.postId as string);

    const [refreshed] = await deliveries().refreshStatuses(
      await deliveries().listFor({ uid: 'api::article.article', documentId: 'doc-10', locale: '' }),
      await (
        (fake.strapi.plugin as (name: string) => { service: (name: string) => unknown })(
          'postfast'
        ).service('postfast') as { client: () => Promise<never> }
      ).client()
    );
    expect(refreshed.posts?.map((post) => post.status)).toEqual([
      'PUBLISHED',
      'NOT_FOUND',
      undefined,
    ]);
    expect(refreshed.statusCheckedAt).toBeTruthy();
  });

  it('does nothing for content types that are not set up', async () => {
    fake.store.delete('content-type:api::article.article');
    await publish('doc-11');
    expect(mock.state.createCalls).toHaveLength(0);
    expect(fake.rows).toHaveLength(0);
  });
});
