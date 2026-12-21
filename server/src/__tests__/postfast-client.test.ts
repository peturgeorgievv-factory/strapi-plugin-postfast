import { createPostFastClient, describeErrorBody, PostFastError } from '../lib/postfast-client';

type Call = { url: string; init: RequestInit & { headers: Record<string, string> } };

const respond = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const clientWith = (...responses: Array<Response | Error>) => {
  const calls: Call[] = [];
  const fetch = jest.fn(async (url: URL | string, init: RequestInit) => {
    calls.push({ url: String(url), init: init as Call['init'] });
    const next = responses.shift();
    if (!next) throw new Error('No response queued');
    if (next instanceof Error) throw next;
    return next;
  });
  const client = createPostFastClient({
    apiKey: 'pf_test_key',
    baseUrl: 'https://api.example.test/',
    clientName: 'strapi-plugin-postfast/1.0.0',
    fetch: fetch as unknown as typeof globalThis.fetch,
  });
  return { client, calls };
};

describe('PostFast client', () => {
  it('sends the key, the client name and JSON, and refuses redirects', async () => {
    const { client, calls } = clientWith(respond(201, { postIds: ['p1'] }));
    const ids = await client.createPosts({
      posts: [{ content: 'Hi', socialMediaId: 'a', scheduledAt: '2027-01-01T00:00:00.000Z' }],
      status: 'SCHEDULED',
      approvalStatus: 'PENDING_APPROVAL',
    });
    expect(ids).toEqual(['p1']);
    expect(calls[0].url).toBe('https://api.example.test/social-posts');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.redirect).toBe('error');
    expect(calls[0].init.headers).toMatchObject({
      'pf-api-key': 'pf_test_key',
      'x-postfast-client': 'strapi-plugin-postfast/1.0.0',
      'content-type': 'application/json',
    });
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      posts: [{ content: 'Hi', socialMediaId: 'a', scheduledAt: '2027-01-01T00:00:00.000Z' }],
      status: 'SCHEDULED',
      approvalStatus: 'PENDING_APPROVAL',
    });
  });

  it('reads posts by id', async () => {
    const { client, calls } = clientWith(
      respond(200, { data: [{ id: 'p1', status: 'SCHEDULED' }], totalCount: 1 })
    );
    expect(await client.getPosts(['p1', 'p2'])).toEqual([{ id: 'p1', status: 'SCHEDULED' }]);
    expect(calls[0].url).toBe('https://api.example.test/social-posts?ids=p1%2Cp2');
    expect(await client.getPosts([])).toEqual([]);
  });

  it('asks for one upload URL', async () => {
    const { client, calls } = clientWith(
      respond(201, [{ key: 'image/k.png', signedUrl: 'https://r2.test/put?sig=1' }])
    );
    expect(await client.getSignedUpload('image/png')).toEqual({
      key: 'image/k.png',
      signedUrl: 'https://r2.test/put?sig=1',
    });
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ contentType: 'image/png', count: 1 });
  });

  it("reports PostFast's own description of an error", async () => {
    const { client } = clientWith(
      respond(403, {
        statusCode: 403,
        message: 'subscription.required',
        error: 'FORBIDDEN',
        description: "Your PostFast plan isn't active, so API access is paused.",
      })
    );
    await expect(client.listAccounts()).rejects.toMatchObject({
      status: 403,
      code: 'subscription.required',
      message: "Your PostFast plan isn't active, so API access is paused.",
    });
  });

  it('reads the wait from a 429', async () => {
    const { client } = clientWith(
      respond(
        429,
        {
          statusCode: 429,
          message: 'Too many requests. Please try again later.',
          error: 'Too Many Requests',
        },
        { 'retry-after': '42' }
      )
    );
    const error = (await client.listAccounts().catch((caught) => caught)) as PostFastError;
    expect(error).toBeInstanceOf(PostFastError);
    expect(error.status).toBe(429);
    expect(error.retryAfterSeconds).toBe(42);
  });

  it('marks a POST without an answer or with a 5xx as uncertain, and a GET as not', async () => {
    const { client } = clientWith(
      Object.assign(new Error('The operation was aborted due to timeout'), {
        name: 'TimeoutError',
      }),
      respond(502, 'Bad gateway'),
      new TypeError('fetch failed')
    );
    const body = { posts: [], status: 'SCHEDULED' as const, approvalStatus: 'APPROVED' as const };
    await expect(client.createPosts(body)).rejects.toMatchObject({
      status: 0,
      uncertain: true,
      message: 'PostFast did not answer in time.',
    });
    await expect(client.createPosts(body)).rejects.toMatchObject({
      status: 502,
      uncertain: true,
      message: 'PostFast had a problem (HTTP 502). Try again later.',
    });
    await expect(client.listAccounts()).rejects.toMatchObject({
      status: 0,
      uncertain: false,
      message: 'PostFast could not be reached (fetch failed).',
    });
  });

  it('never puts the key in an error', async () => {
    const { client } = clientWith(
      respond(403, { statusCode: 403, message: 'Invalid API key.', error: 'Forbidden' })
    );
    const error = (await client.listAccounts().catch((caught) => caught)) as Error;
    expect(JSON.stringify({ ...error, text: error.message })).not.toContain('pf_test_key');
  });

  it('refuses an answer without one id per post', async () => {
    const { client } = clientWith(respond(201, { postIds: ['only-one'] }));
    await expect(
      client.createPosts({
        posts: [
          { content: 'a', socialMediaId: 'a', scheduledAt: 'x' },
          { content: 'b', socialMediaId: 'b', scheduledAt: 'x' },
        ],
        status: 'SCHEDULED',
        approvalStatus: 'APPROVED',
      })
    ).rejects.toMatchObject({ uncertain: true });
  });
});

describe('describeErrorBody', () => {
  it('prefers a description sentence, then the message, then the status', () => {
    expect(
      describeErrorBody(400, {
        message: 'duplicateContent.x',
        description: 'Duplicate content is not allowed for X posts',
      })
    ).toEqual({
      text: 'Duplicate content is not allowed for X posts',
      code: 'duplicateContent.x',
    });
    expect(
      describeErrorBody(400, {
        message: 'webhook.limitReached',
        error: 'BAD_REQUEST',
        description: 'Bad Request',
      })
    ).toEqual({
      text: 'webhook.limitReached',
      code: 'webhook.limitReached',
    });
    expect(
      describeErrorBody(400, {
        message: ['posts.0.content must be a string', 'posts.0.socialMediaId must be a UUID'],
      })
    ).toEqual({
      text: 'posts.0.content must be a string; posts.0.socialMediaId must be a UUID',
      code: null,
    });
    expect(describeErrorBody(500, 'not json')).toEqual({
      text: 'HTTP 500 Internal Server Error',
      code: null,
    });
  });
});
