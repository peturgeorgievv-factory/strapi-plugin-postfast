import { validateConfig, withDefaults, defaultConfig, localeSends } from '../lib/config';
import { controlsFor, planRequests, type PlannedPost } from '../lib/requests';

const post = (accountId: string, controls?: Record<string, string>): PlannedPost => ({
  accountId,
  input: { content: 'Hello', socialMediaId: accountId, scheduledAt: '2027-01-01T10:00:00.000Z' },
  ...(controls ? { controls } : {}),
});

describe('planRequests', () => {
  it('sends posts without controls in one request', () => {
    const requests = planRequests([post('a'), post('b')], 'PENDING_APPROVAL');
    expect(requests).toEqual([
      {
        accountIds: ['a', 'b'],
        body: {
          posts: [post('a').input, post('b').input],
          status: 'SCHEDULED',
          approvalStatus: 'PENDING_APPROVAL',
        },
      },
    ]);
  });

  it('splits more than 15 posts into requests of 15', () => {
    const posts = Array.from({ length: 32 }, (_, index) => post(`account-${index}`));
    const requests = planRequests(posts, 'APPROVED');
    expect(requests.map((request) => request.body.posts.length)).toEqual([15, 15, 2]);
    expect(requests.flatMap((request) => request.accountIds)).toEqual(
      posts.map((item) => item.accountId)
    );
    expect(requests.every((request) => request.body.approvalStatus === 'APPROVED')).toBe(true);
  });

  it('keeps posts with different controls in different requests', () => {
    const requests = planRequests(
      [
        post('x'),
        post('pin-1', { pinterestBoardId: 'b1', pinterestLink: 'https://e.test' }),
        post('pin-2', { pinterestLink: 'https://e.test', pinterestBoardId: 'b1' }),
        post('pin-3', { pinterestBoardId: 'b2' }),
      ],
      'APPROVED'
    );
    expect(requests.map((request) => request.accountIds)).toEqual([
      ['x'],
      ['pin-1', 'pin-2'],
      ['pin-3'],
    ]);
    expect(requests[0].body).not.toHaveProperty('controls');
    expect(requests[1].body.controls).toEqual({
      pinterestBoardId: 'b1',
      pinterestLink: 'https://e.test',
    });
  });
});

describe('controlsFor', () => {
  it('sets the Pinterest board and links the pin to the entry', () => {
    expect(
      controlsFor('PINTEREST', { id: 'a', pinterestBoardId: '123' }, 'https://e.test/p')
    ).toEqual({
      pinterestBoardId: '123',
      pinterestLink: 'https://e.test/p',
    });
  });

  it('sets the Google Business Profile location and a Learn more button', () => {
    expect(
      controlsFor(
        'GOOGLE_BUSINESS_PROFILE',
        { id: 'a', gbpLocationId: 'accounts/1/locations/2' },
        ''
      )
    ).toEqual({
      gbpLocationId: 'accounts/1/locations/2',
    });
    expect(
      controlsFor('GOOGLE_BUSINESS_PROFILE', { id: 'a', gbpLocationId: 'l' }, 'https://e.test')
    ).toEqual({
      gbpLocationId: 'l',
      gbpCallToActionType: 'LEARN_MORE',
      gbpCallToActionUrl: 'https://e.test',
    });
  });

  it('adds nothing for other platforms or without a board', () => {
    expect(controlsFor('X', { id: 'a', pinterestBoardId: '1' }, 'https://e.test')).toBeUndefined();
    expect(controlsFor('PINTEREST', { id: 'a' }, 'https://e.test')).toBeUndefined();
  });
});

describe('validateConfig', () => {
  const context = {
    templateFields: ['title', 'slug', 'seo.metaTitle'],
    mediaFields: ['cover'],
    locales: ['en', 'bg'],
  };
  const valid = {
    enabled: true,
    accounts: [{ id: '3fa85f64-5717-4562-b3fc-2c963f66afa6' }],
    textTemplate: '{title} {seo.metaTitle}\n{url}',
    urlTemplate: 'https://example.com/{locale}/{slug}',
    mediaField: 'cover',
    mode: 'approval',
    delayMinutes: 5,
    trigger: 'first',
    locales: ['en'],
  };

  it('accepts a complete config', () => {
    expect(validateConfig(valid, context)).toEqual({ config: valid });
  });

  it('requires accounts and an explicit mode before sending is turned on', () => {
    const result = validateConfig({ ...valid, accounts: [], mode: null }, context);
    expect(result.errors).toEqual({
      accounts: 'Pick at least one account.',
      mode: 'Pick how posts go out before you turn sending on.',
    });
    expect(
      validateConfig({ ...valid, enabled: false, accounts: [], mode: null }, context).errors
    ).toBeUndefined();
  });

  it('refuses unknown fields, bad URLs, media fields and locales', () => {
    const result = validateConfig(
      {
        ...valid,
        textTemplate: '{title} {body}',
        urlTemplate: 'example.com/{slug}',
        mediaField: 'gallery',
        locales: ['fr'],
        delayMinutes: 0,
        trigger: 'sometimes',
      },
      context
    );
    expect(Object.keys(result.errors ?? {}).sort()).toEqual(
      ['delayMinutes', 'locales', 'mediaField', 'textTemplate', 'trigger', 'urlTemplate'].sort()
    );
    expect(result.errors?.textTemplate).toBe('Unknown field: {body}.');
  });

  it('refuses account ids that are not PostFast ids and drops repeats', () => {
    expect(validateConfig({ ...valid, accounts: [{ id: 'x' }] }, context).errors).toEqual({
      accounts: 'An account is not valid.',
    });
    const id = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
    const result = validateConfig(
      { ...valid, accounts: [{ id }, { id, pinterestBoardId: '1' }] },
      context
    );
    expect(result.config?.accounts).toEqual([{ id }]);
  });

  it('keeps the board and location of an account', () => {
    const id = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
    const result = validateConfig(
      { ...valid, accounts: [{ id, pinterestBoardId: '991', gbpLocationId: '' }] },
      context
    );
    expect(result.config?.accounts).toEqual([{ id, pinterestBoardId: '991' }]);
  });

  it('refuses locales on a content type that is not localized', () => {
    expect(validateConfig(valid, { ...context, locales: null }).errors).toEqual({
      locales: 'This content type is not localized.',
    });
  });

  it('fills defaults and suggests a text with the title', () => {
    expect(defaultConfig(['name']).textTemplate).toBe('{name}\n\n{url}');
    expect(defaultConfig(['slug']).textTemplate).toBe('{url}');
    expect(withDefaults({ enabled: true }, ['title'])).toMatchObject({
      enabled: true,
      delayMinutes: 5,
      trigger: 'first',
      mode: null,
    });
  });

  it('sends every locale unless locales are picked', () => {
    expect(localeSends(defaultConfig([]), 'fr')).toBe(true);
    expect(localeSends({ ...defaultConfig([]), locales: ['en'] }, 'fr')).toBe(false);
    expect(localeSends({ ...defaultConfig([]), locales: ['en'] }, 'en')).toBe(true);
  });
});
