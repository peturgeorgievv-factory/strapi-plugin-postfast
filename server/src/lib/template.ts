/**
 * Post text and URL templates: `{field}` or `{component.field}` is replaced with the entry's
 * value. Anything else in braces is left as written.
 */
const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)\}/g;

/** Names the templates provide on top of the entry's own fields. */
export const BUILT_IN_PLACEHOLDERS = ['url', 'locale', 'documentId'] as const;

export const placeholdersOf = (template: string): string[] => [
  ...new Set(Array.from(template.matchAll(PLACEHOLDER), (match) => match[1])),
];

export const renderTemplate = (
  template: string,
  valueOf: (path: string) => string | undefined
): string => template.replace(PLACEHOLDER, (_match, path: string) => valueOf(path) ?? '');

/** Keeps at most one blank line between paragraphs and trims the ends. */
export const tidyText = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** Encodes a value for a URL path or query, keeping slashes so a stored path still works. */
export const encodeUrlValue = (value: string): string =>
  encodeURIComponent(value).replace(/%2F/gi, '/');

export const isHttpUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
};
