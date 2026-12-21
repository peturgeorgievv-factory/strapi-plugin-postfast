/**
 * Which fields of a content type the plugin can read, and how a field's value becomes post text.
 * Only the schema shapes the plugin needs are typed here.
 */
export type Attribute = {
  type: string;
  private?: boolean;
  /** False for fields hidden from editors, like the `locale` field i18n adds to every type. */
  visible?: boolean;
  component?: string;
  repeatable?: boolean;
  multiple?: boolean;
  pluginOptions?: Record<string, unknown>;
};

export type SchemaLike = {
  attributes: Record<string, Attribute>;
  pluginOptions?: Record<string, unknown>;
};

/** The i18n plugin's own test. Strapi 5 gives every content type a `locale` attribute, so that tells nothing. */
export const isLocalizedSchema = (schema: SchemaLike | undefined): boolean =>
  (schema?.pluginOptions?.i18n as { localized?: unknown } | undefined)?.localized === true;

export type GetComponent = (uid: string) => SchemaLike | undefined;

/** Field types whose value reads as text in a post. */
const TEXT_TYPES = new Set([
  'string',
  'text',
  'richtext',
  'blocks',
  'email',
  'uid',
  'enumeration',
  'integer',
  'biginteger',
  'float',
  'decimal',
  'date',
]);

const isShown = (attribute: Attribute): boolean =>
  attribute.private !== true && attribute.visible !== false;

const isTextAttribute = (attribute: Attribute | undefined): boolean =>
  Boolean(attribute && TEXT_TYPES.has(attribute.type) && isShown(attribute));

const isSingleComponent = (attribute: Attribute | undefined): boolean =>
  Boolean(
    attribute &&
    attribute.type === 'component' &&
    attribute.repeatable !== true &&
    isShown(attribute) &&
    attribute.component
  );

/**
 * Fields a template can use: the text fields of the entry, and the text fields of its single
 * (non-repeatable) components as `component.field`. Private and hidden fields are left out.
 */
export const templateFieldsOf = (schema: SchemaLike, getComponent: GetComponent): string[] => {
  const fields: string[] = [];
  for (const [name, attribute] of Object.entries(schema.attributes)) {
    if (isTextAttribute(attribute)) {
      fields.push(name);
    } else if (isSingleComponent(attribute)) {
      const component = getComponent(attribute.component as string);
      for (const [childName, child] of Object.entries(component?.attributes ?? {})) {
        if (isTextAttribute(child)) {
          fields.push(`${name}.${childName}`);
        }
      }
    }
  }
  return fields;
};

/** Media fields of a content type, single or multiple. */
export const mediaFieldsOf = (schema: SchemaLike): string[] =>
  Object.entries(schema.attributes)
    .filter(([, attribute]) => attribute.type === 'media' && isShown(attribute))
    .map(([name]) => name);

/** The single components a set of template paths reads, so they can be populated. */
export const componentsUsedBy = (paths: string[], schema: SchemaLike): string[] => [
  ...new Set(
    paths
      .filter((path) => path.includes('.'))
      .map((path) => path.split('.')[0])
      .filter((name) => isSingleComponent(schema.attributes[name]))
  ),
];

type BlockNode = {
  type?: string;
  text?: string;
  format?: string;
  children?: BlockNode[];
};

const inlineText = (nodes: BlockNode[] | undefined): string =>
  (nodes ?? [])
    .map((node) => {
      if (node.type === 'text') return node.text ?? '';
      if (node.type === 'list') return blockText(node);
      return inlineText(node.children);
    })
    .join('');

const blockText = (node: BlockNode): string => {
  if (node.type === 'image') return '';
  if (node.type === 'list') {
    return (node.children ?? [])
      .map(
        (item, index) =>
          `${node.format === 'ordered' ? `${index + 1}.` : '-'} ${inlineText(item.children)}`
      )
      .join('\n');
  }
  return inlineText(node.children);
};

/** Plain text of a Strapi blocks value: one paragraph per block. */
export const blocksToText = (blocks: unknown): string =>
  Array.isArray(blocks)
    ? (blocks as BlockNode[])
        .map(blockText)
        .map((text) => text.trim())
        .filter(Boolean)
        .join('\n\n')
    : '';

/** Plain text of a Markdown value: links and images keep their text, formatting marks go. */
export const markdownToText = (markdown: string): string =>
  markdown
    .replace(/```[^\n]*\n([\s\S]*?)```/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^ {0,3}#{1,6}\s+/gm, '')
    .replace(/^ {0,3}>\s?/gm, '')
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1$2')
    .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/<\/?[A-Za-z][^>]*>/g, '');

/** A field's value as post text, or undefined when it is empty or not text. */
export const textOf = (attribute: Attribute | undefined, value: unknown): string | undefined => {
  if (!attribute || !isTextAttribute(attribute) || value === null || value === undefined)
    return undefined;
  if (attribute.type === 'blocks') return blocksToText(value) || undefined;
  if (attribute.type === 'richtext')
    return typeof value === 'string' ? markdownToText(value) : undefined;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  return undefined;
};

/** Reads `field` or `component.field` from an entry as post text. */
export const readField = (
  path: string,
  entry: Record<string, unknown>,
  schema: SchemaLike,
  getComponent: GetComponent
): string | undefined => {
  const [name, childName] = path.split('.');
  const attribute = schema.attributes[name];
  if (childName === undefined) return textOf(attribute, entry[name]);
  if (!attribute || !isSingleComponent(attribute)) return undefined;
  const component = getComponent(attribute.component as string);
  const value = entry[name];
  if (!component || !value || typeof value !== 'object') return undefined;
  return textOf(component.attributes[childName], (value as Record<string, unknown>)[childName]);
};
