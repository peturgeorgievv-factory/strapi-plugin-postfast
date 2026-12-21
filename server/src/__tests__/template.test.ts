import {
  blocksToText,
  isLocalizedSchema,
  markdownToText,
  readField,
  templateFieldsOf,
  textOf,
} from '../lib/fields';
import { renderPost } from '../lib/render';
import { encodeUrlValue, placeholdersOf, renderTemplate, tidyText } from '../lib/template';

const schema = {
  attributes: {
    title: { type: 'string' },
    description: { type: 'text' },
    slug: { type: 'uid' },
    body: { type: 'blocks' },
    notes: { type: 'richtext' },
    views: { type: 'integer' },
    secret: { type: 'string', private: true },
    password: { type: 'password' },
    featured: { type: 'boolean' },
    cover: { type: 'media', multiple: false },
    seo: { type: 'component', component: 'shared.seo', repeatable: false },
    faq: { type: 'component', component: 'shared.faq', repeatable: true },
    // i18n adds this to every content type.
    locale: { type: 'string', visible: false, private: true },
    hidden: { type: 'string', visible: false },
  },
};
const components: Record<
  string,
  { attributes: Record<string, { type: string; private?: boolean }> }
> = {
  'shared.seo': {
    attributes: {
      metaTitle: { type: 'string' },
      metaDescription: { type: 'text' },
      image: { type: 'media' },
    },
  },
  'shared.faq': { attributes: { question: { type: 'string' } } },
};
const getComponent = (uid: string) => components[uid];

describe('placeholders', () => {
  it('finds fields and component fields once each', () => {
    expect(placeholdersOf('{title} {url} {seo.metaTitle} {title} {not a field} {}')).toEqual([
      'title',
      'url',
      'seo.metaTitle',
    ]);
  });

  it('leaves braces that are not placeholders as written', () => {
    expect(renderTemplate('{ok} {a b} {{x}} {1x}', () => 'V')).toBe('V {a b} {V} {1x}');
  });

  it('renders unknown values as empty text', () => {
    expect(renderTemplate('[{missing}]', () => undefined)).toBe('[]');
  });
});

describe('template fields', () => {
  it('offers text fields and single components, never private, hidden or media fields', () => {
    expect(templateFieldsOf(schema, getComponent)).toEqual([
      'title',
      'description',
      'slug',
      'body',
      'notes',
      'views',
      'seo.metaTitle',
      'seo.metaDescription',
    ]);
  });

  it('tells localized content types the way i18n does', () => {
    expect(isLocalizedSchema(schema)).toBe(false);
    expect(isLocalizedSchema({ ...schema, pluginOptions: { i18n: { localized: true } } })).toBe(
      true
    );
  });

  it('reads values as text', () => {
    const entry = {
      title: 'Hello',
      views: 42,
      secret: 'hidden',
      featured: true,
      seo: { metaTitle: 'SEO title' },
    };
    expect(readField('title', entry, schema, getComponent)).toBe('Hello');
    expect(readField('views', entry, schema, getComponent)).toBe('42');
    expect(readField('secret', entry, schema, getComponent)).toBeUndefined();
    expect(readField('featured', entry, schema, getComponent)).toBeUndefined();
    expect(readField('seo.metaTitle', entry, schema, getComponent)).toBe('SEO title');
    expect(readField('seo.missing', entry, schema, getComponent)).toBeUndefined();
    expect(
      readField('faq.question', { faq: [{ question: 'Q' }] }, schema, getComponent)
    ).toBeUndefined();
    expect(textOf({ type: 'string' }, null)).toBeUndefined();
  });

  it('turns blocks into paragraphs', () => {
    const blocks = [
      { type: 'heading', level: 2, children: [{ type: 'text', text: 'Title' }] },
      {
        type: 'paragraph',
        children: [
          { type: 'text', text: 'Read ' },
          {
            type: 'link',
            url: 'https://x.test',
            children: [{ type: 'text', text: 'the guide', bold: true }],
          },
          { type: 'text', text: '.' },
        ],
      },
      { type: 'image', image: { url: '/a.png' }, children: [{ type: 'text', text: '' }] },
      {
        type: 'list',
        format: 'ordered',
        children: [
          { type: 'list-item', children: [{ type: 'text', text: 'one' }] },
          { type: 'list-item', children: [{ type: 'text', text: 'two' }] },
        ],
      },
    ];
    expect(blocksToText(blocks)).toBe('Title\n\nRead the guide.\n\n1. one\n2. two');
    expect(blocksToText('not blocks')).toBe('');
  });

  it('strips Markdown formatting but keeps the words', () => {
    expect(
      markdownToText(
        '# Title\n\nSome **bold**, *italic* and `code`, a [link](https://x.test) and ![alt text](/a.png).\n> quote\nsnake_case_name stays'
      )
    ).toBe(
      'Title\n\nSome bold, italic and code, a link and alt text.\nquote\nsnake_case_name stays'
    );
  });
});

describe('tidyText', () => {
  it('keeps one blank line between paragraphs and trims', () => {
    expect(tidyText('  A  \r\n\r\n\r\n\nB \n')).toBe('A\n\nB');
  });
});

describe('renderPost', () => {
  const base = { schema, getComponent, locale: 'en', documentId: 'abc123' };

  it('renders the text with the URL built from the URL template', () => {
    const result = renderPost(
      {
        textTemplate: '{title}\n\n{description}\n\n\n{url}',
        urlTemplate: 'https://example.com/{locale}/blog/{slug}',
      },
      { ...base, entry: { title: 'New post', description: 'What changed', slug: 'new-post' } }
    );
    expect(result).toEqual({
      content: 'New post\n\nWhat changed\n\nhttps://example.com/en/blog/new-post',
      url: 'https://example.com/en/blog/new-post',
    });
  });

  it('encodes field values in the URL but keeps slashes', () => {
    const result = renderPost(
      { textTemplate: '{url}', urlTemplate: 'https://example.com/{slug}?ref={title}' },
      { ...base, entry: { slug: 'guides/a b', title: 'Rock & roll' } }
    );
    expect(result.url).toBe('https://example.com/guides/a%20b?ref=Rock%20%26%20roll');
    expect(encodeUrlValue('a/b c')).toBe('a/b%20c');
  });

  it('falls back to the entry url field when there is no URL template', () => {
    const withUrl = { attributes: { ...schema.attributes, url: { type: 'string' } } };
    const result = renderPost(
      { textTemplate: '{title} {url}', urlTemplate: '' },
      { ...base, schema: withUrl, entry: { title: 'T', url: 'https://own.example/x' } }
    );
    expect(result).toEqual({ content: 'T https://own.example/x', url: 'https://own.example/x' });
  });

  it('drops a URL that is not a web address', () => {
    const result = renderPost(
      { textTemplate: '{title} {url}', urlTemplate: '{slug}' },
      { ...base, entry: { title: 'T', slug: 'javascript:alert(1)' } }
    );
    expect(result).toEqual({ content: 'T', url: '' });
  });

  it('offers the locale and document id', () => {
    const result = renderPost(
      { textTemplate: '{locale} {documentId}', urlTemplate: 'https://e.test/{documentId}' },
      { ...base, entry: {} }
    );
    expect(result).toEqual({ content: 'en abc123', url: 'https://e.test/abc123' });
  });
});
