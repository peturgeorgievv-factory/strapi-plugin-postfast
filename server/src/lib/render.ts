import { readField, type GetComponent, type SchemaLike } from './fields';
import { encodeUrlValue, isHttpUrl, renderTemplate, tidyText } from './template';

export type RenderContext = {
  entry: Record<string, unknown>;
  schema: SchemaLike;
  getComponent: GetComponent;
  locale: string;
  documentId: string;
};

/**
 * The post text and the entry's public URL. `{url}` is the URL template's result; with no URL
 * template it is the entry's own `url` field, when it has one holding a web address.
 */
export const renderPost = (
  templates: { textTemplate: string; urlTemplate: string },
  { entry, schema, getComponent, locale, documentId }: RenderContext
): { content: string; url: string } => {
  const field = (path: string) => readField(path, entry, schema, getComponent);
  const builtIn = (path: string) =>
    path === 'locale' ? locale : path === 'documentId' ? documentId : undefined;

  let url = '';
  if (templates.urlTemplate) {
    const rendered = renderTemplate(templates.urlTemplate, (path) => {
      const value = builtIn(path) ?? field(path);
      return value === undefined ? '' : encodeUrlValue(value.trim());
    });
    url = isHttpUrl(rendered) ? rendered : '';
  } else {
    const own = field('url')?.trim();
    url = own && isHttpUrl(own) ? own : '';
  }

  const content = tidyText(
    renderTemplate(templates.textTemplate, (path) =>
      path === 'url' ? url : (builtIn(path) ?? field(path))
    )
  );
  return { content, url };
};
