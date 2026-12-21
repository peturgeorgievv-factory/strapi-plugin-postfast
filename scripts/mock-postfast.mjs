// A stand-in for api.postfa.st and its upload storage, to try the plugin in a real Strapi app
// without a PostFast account: `node scripts/mock-postfast.mjs`, then set the plugin's apiUrl to
// http://127.0.0.1:4010 and save the key pf_mock_key_0123456789.
// Switches: POST /__control {"keyValid":false} | {"rateLimited":true} | {"status500":true},
// POST /__reset, GET /__state (the calls it got), POST /__posts/<id> {"status":"PUBLISHED"}.
import http from 'node:http';
import { randomUUID } from 'node:crypto';

const PORT = Number(process.env.MOCK_PORT || 4010);
const KEY = process.env.MOCK_KEY || 'pf_mock_key_0123456789';

const A = {
  x: '11111111-1111-4111-8111-111111111111',
  linkedin: '22222222-2222-4222-8222-222222222222',
  instagram: '33333333-3333-4333-8333-333333333333',
  threads: '44444444-4444-4444-8444-444444444444',
  pinterest: '55555555-5555-4555-8555-555555555555',
  gbp: '66666666-6666-4666-8666-666666666666',
};
const accounts = [
  {
    id: A.x,
    platform: 'X',
    platformUsername: 'postfast_demo',
    displayName: 'PostFast Demo',
    connectionStatus: 'CONNECTED',
    disabledReason: null,
  },
  {
    id: A.linkedin,
    platform: 'LINKEDIN',
    platformUsername: null,
    displayName: 'PostFast',
    connectionStatus: 'CONNECTED',
    disabledReason: null,
  },
  {
    id: A.instagram,
    platform: 'INSTAGRAM',
    platformUsername: 'postfast.demo',
    displayName: null,
    connectionStatus: 'CONNECTED',
    disabledReason: null,
  },
  {
    id: A.threads,
    platform: 'THREADS',
    platformUsername: 'postfast_demo',
    displayName: null,
    connectionStatus: 'DISABLED',
    disabledReason: 'TOKEN_REVOKED',
  },
  {
    id: A.pinterest,
    platform: 'PINTEREST',
    platformUsername: 'postfastdemo',
    displayName: 'PostFast Pins',
    connectionStatus: 'CONNECTED',
    disabledReason: null,
  },
  {
    id: A.gbp,
    platform: 'GOOGLE_BUSINESS_PROFILE',
    platformUsername: null,
    displayName: 'PostFast Cafe',
    connectionStatus: 'CONNECTED',
    disabledReason: null,
  },
];

const state = {
  keyValid: true,
  rateLimited: false,
  status500: false,
  calls: [],
  uploads: {},
  posts: {},
};

const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks);
  const url = new URL(req.url, 'http://localhost');
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  };
  const record = (extra = {}) =>
    state.calls.push({
      at: new Date().toISOString(),
      method: req.method,
      path: url.pathname,
      client: req.headers['x-postfast-client'] ?? null,
      ...extra,
    });

  if (url.pathname === '/__control' && req.method === 'POST') {
    Object.assign(state, JSON.parse(raw.toString() || '{}'));
    return send(200, { ok: true });
  }
  if (url.pathname === '/__state') {
    return send(200, {
      ...state,
      uploads: Object.fromEntries(
        Object.entries(state.uploads).map(([k, v]) => [
          k,
          { contentType: v.contentType, bytes: v.bytes },
        ])
      ),
    });
  }
  if (url.pathname === '/__reset' && req.method === 'POST') {
    Object.assign(state, {
      keyValid: true,
      rateLimited: false,
      status500: false,
      calls: [],
      uploads: {},
      posts: {},
    });
    return send(200, { ok: true });
  }
  if (url.pathname.startsWith('/__posts/') && req.method === 'POST') {
    const id = url.pathname.split('/')[2];
    Object.assign(state.posts[id] ?? {}, JSON.parse(raw.toString() || '{}'));
    return send(200, state.posts[id] ?? {});
  }

  if (req.method === 'PUT' && url.pathname.startsWith('/storage/')) {
    const key = decodeURIComponent(url.pathname.slice('/storage/'.length));
    record({
      key,
      bytes: raw.length,
      contentType: req.headers['content-type'],
      te: req.headers['transfer-encoding'] ?? null,
    });
    if (url.searchParams.get('sig') !== 'mock') return send(403, { error: 'bad signature' });
    state.uploads[key] = { contentType: req.headers['content-type'], bytes: raw.length };
    return send(200, {});
  }

  if (req.headers['pf-api-key'] !== KEY || !state.keyValid) {
    record({ status: 403 });
    return send(403, {
      statusCode: 403,
      message:
        'Invalid API key. The provided key does not match any workspace. Make sure you are using the key from Workspace Settings, not a placeholder or key from another service.',
      error: 'Forbidden',
    });
  }

  if (req.method === 'GET' && url.pathname === '/social-media/my-social-accounts') {
    record();
    return send(200, accounts);
  }
  if (req.method === 'GET' && /\/social-media\/[^/]+\/pinterest-boards$/.test(url.pathname)) {
    record();
    return send(200, [
      {
        id: 'b-1',
        boardId: '1084526584923411',
        name: 'Blog posts',
        description: null,
        imageUrl: null,
      },
      {
        id: 'b-2',
        boardId: '1084526584923999',
        name: 'Recipes',
        description: null,
        imageUrl: null,
      },
    ]);
  }
  if (req.method === 'GET' && /\/social-media\/[^/]+\/gbp-locations$/.test(url.pathname)) {
    record();
    return send(200, [
      {
        id: 'l-1',
        locationId: 'accounts/1090/locations/4875',
        title: 'PostFast Cafe',
        address: '1 Main St',
        mapsUri: null,
      },
    ]);
  }
  if (req.method === 'POST' && url.pathname === '/file/get-signed-upload-urls') {
    const body = JSON.parse(raw.toString());
    record({ body });
    const allowed = [
      'image/jpeg',
      'image/png',
      'image/gif',
      'image/webp',
      'video/mp4',
      'video/webm',
      'video/mov',
      'video/quicktime',
    ];
    if (!allowed.includes(body.contentType)) {
      return send(400, {
        statusCode: 400,
        message: [`contentType must be one of: ${allowed.join(', ')}`],
        error: 'Bad Request',
      });
    }
    const ext = body.contentType.split('/')[1].replace('jpeg', 'jpg');
    const key = `${body.contentType.startsWith('video/') ? 'video' : 'image'}/${randomUUID()}.${ext}`;
    return send(201, [
      { key, signedUrl: `http://127.0.0.1:${PORT}/storage/${encodeURIComponent(key)}?sig=mock` },
    ]);
  }
  if (req.method === 'POST' && url.pathname === '/social-posts') {
    const body = JSON.parse(raw.toString());
    record({ body });
    if (state.rateLimited) {
      return send(
        429,
        {
          statusCode: 429,
          message: 'Too many requests. Please try again later.',
          error: 'Too Many Requests',
        },
        { 'retry-after': '45', 'retry-after-short': '45' }
      );
    }
    if (state.status500)
      return send(500, {
        statusCode: 500,
        message: 'internalServerError',
        error: 'INTERNAL_SERVER_ERROR',
      });
    for (const post of body.posts) {
      const account = accounts.find((item) => item.id === post.socialMediaId);
      if (!account)
        return send(400, {
          statusCode: 400,
          message: 'socialMedia.notFound',
          error: 'BAD_REQUEST',
          description: 'Bad Request',
        });
      if (account.connectionStatus !== 'CONNECTED')
        return send(400, {
          statusCode: 400,
          message: 'socialMedia.disabled',
          error: 'BAD_REQUEST',
          description: 'This account is disconnected. Reconnect it in PostFast first.',
        });
      if (
        ['INSTAGRAM', 'PINTEREST', 'TIKTOK', 'YOUTUBE'].includes(account.platform) &&
        !post.mediaItems?.length
      ) {
        return send(400, {
          statusCode: 400,
          message: 'media.required',
          error: 'BAD_REQUEST',
          description: `${account.platform === 'INSTAGRAM' ? 'Instagram' : account.platform} posts need at least one image or video.`,
        });
      }
      if (account.platform === 'PINTEREST' && !body.controls?.pinterestBoardId) {
        return send(400, {
          statusCode: 400,
          message: 'pinterestBoardId.required',
          error: 'BAD_REQUEST',
          description: 'Pinterest posts need a board (controls.pinterestBoardId).',
        });
      }
      for (const item of post.mediaItems ?? []) {
        if (!state.uploads[item.key])
          return send(400, {
            statusCode: 400,
            message: 'media.invalidMedia',
            error: 'BAD_REQUEST',
            description: `Invalid media files: ${item.key} (not found)`,
          });
      }
      const when = Date.parse(post.scheduledAt);
      if (!(when > Date.now() - 60_000))
        return send(400, {
          statusCode: 400,
          message: ['Scheduled date must be in the future'],
          error: 'Bad Request',
        });
    }
    const postIds = body.posts.map((post) => {
      const id = randomUUID();
      state.posts[id] = {
        id,
        content: post.content,
        status: 'SCHEDULED',
        approvalStatus: body.approvalStatus ?? 'APPROVED',
        socialMediaId: post.socialMediaId,
        platform: accounts.find((item) => item.id === post.socialMediaId)?.platform ?? null,
        mediaItems: post.mediaItems ?? [],
        scheduledAt: post.scheduledAt,
        publishedAt: null,
        failedAt: null,
        platformPostId: null,
        lastError: null,
        controls: body.controls ?? null,
      };
      return id;
    });
    return send(201, { postIds });
  }
  if (req.method === 'GET' && url.pathname === '/social-posts') {
    record({ ids: url.searchParams.get('ids') });
    const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean);
    const data = ids.map((id) => state.posts[id]).filter(Boolean);
    return send(200, {
      data,
      totalCount: data.length || null,
      pageInfo: { page: 1, hasNextPage: false, perPage: data.length },
    });
  }
  if (req.method === 'DELETE' && url.pathname.startsWith('/social-posts/')) {
    const id = url.pathname.split('/')[2];
    record();
    const existed = Boolean(state.posts[id]);
    delete state.posts[id];
    return send(200, { deleted: existed });
  }
  record({ status: 404 });
  send(404, { statusCode: 404, message: 'notFound' });
});

server.listen(PORT, '127.0.0.1', () => console.log(`mock PostFast on http://127.0.0.1:${PORT}`));
