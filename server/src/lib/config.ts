import type { AccountTarget } from './requests';
import { BUILT_IN_PLACEHOLDERS, isHttpUrl, placeholdersOf } from './template';

/** How the plugin sends one content type. */
export type ContentTypeConfig = {
  /** Send when an entry is published. */
  enabled: boolean;
  accounts: AccountTarget[];
  textTemplate: string;
  urlTemplate: string;
  mediaField: string | null;
  /** `approval`: held for approval in PostFast. `auto`: approved, publishes on its own. */
  mode: 'approval' | 'auto' | null;
  /** Minutes between the Strapi publish and the post's scheduled time. */
  delayMinutes: number;
  /** `first`: only an entry's first publish. `every`: each publish. */
  trigger: 'first' | 'every';
  /** Locales that send; empty for all of them. */
  locales: string[];
};

export const DEFAULT_DELAY_MINUTES = 5;
export const MAX_DELAY_MINUTES = 7 * 24 * 60;
const MAX_ACCOUNTS = 100;
const MAX_TEXT_TEMPLATE = 5000;
const MAX_URL_TEMPLATE = 2000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

export const defaultConfig = (templateFields: string[]): ContentTypeConfig => {
  const title = ['title', 'name', 'headline'].find((field) => templateFields.includes(field));
  return {
    enabled: false,
    accounts: [],
    textTemplate: title ? `{${title}}\n\n{url}` : '{url}',
    urlTemplate: '',
    mediaField: null,
    mode: null,
    delayMinutes: DEFAULT_DELAY_MINUTES,
    trigger: 'first',
    locales: [],
  };
};

/** A saved config, filled with defaults for anything it lacks. */
export const withDefaults = (
  stored: Partial<ContentTypeConfig> | null | undefined,
  templateFields: string[]
): ContentTypeConfig => ({ ...defaultConfig(templateFields), ...(stored ?? {}) });

export type ConfigContext = {
  templateFields: string[];
  mediaFields: string[];
  /** Locales the app has, or null when the content type is not localized. */
  locales: string[] | null;
};

type Errors = Record<string, string>;

const unknownPlaceholders = (template: string, allowed: Set<string>): string[] =>
  placeholdersOf(template).filter((name) => !allowed.has(name));

const optionalId = (value: unknown, max: number): string | undefined | null => {
  if (value === undefined || value === null || value === '') return undefined;
  return typeof value === 'string' && value.length <= max && !/[\s]/.test(value) ? value : null;
};

/**
 * Checks a config sent by the admin. Returns the clean config, or the errors by field.
 * Account ids are checked for shape only: PostFast decides whether it can post to them.
 */
export const validateConfig = (
  input: unknown,
  context: ConfigContext
): { config: ContentTypeConfig; errors?: undefined } | { config?: undefined; errors: Errors } => {
  const errors: Errors = {};
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;

  const enabled = body.enabled === true;
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean')
    errors.enabled = 'Must be true or false.';

  const accounts: AccountTarget[] = [];
  if (!Array.isArray(body.accounts)) {
    errors.accounts = 'Must be a list of accounts.';
  } else if (body.accounts.length > MAX_ACCOUNTS) {
    errors.accounts = `Pick at most ${MAX_ACCOUNTS} accounts.`;
  } else {
    const seen = new Set<string>();
    for (const item of body.accounts) {
      const { id, pinterestBoardId, gbpLocationId } = (item ?? {}) as Record<string, unknown>;
      const board = optionalId(pinterestBoardId, 100);
      const location = optionalId(gbpLocationId, 300);
      if (typeof id !== 'string' || !UUID.test(id) || board === null || location === null) {
        errors.accounts = 'An account is not valid.';
        break;
      }
      if (seen.has(id)) continue;
      seen.add(id);
      accounts.push({
        id,
        ...(board ? { pinterestBoardId: board } : {}),
        ...(location ? { gbpLocationId: location } : {}),
      });
    }
  }

  const textTemplate = typeof body.textTemplate === 'string' ? body.textTemplate : null;
  if (textTemplate === null) {
    errors.textTemplate = 'Must be text.';
  } else if (textTemplate.length > MAX_TEXT_TEMPLATE) {
    errors.textTemplate = `Keep it under ${MAX_TEXT_TEMPLATE} characters.`;
  } else {
    const unknown = unknownPlaceholders(
      textTemplate,
      new Set([...context.templateFields, ...BUILT_IN_PLACEHOLDERS])
    );
    if (unknown.length)
      errors.textTemplate = `Unknown field: ${unknown.map((name) => `{${name}}`).join(', ')}.`;
  }

  const urlTemplate = typeof body.urlTemplate === 'string' ? body.urlTemplate.trim() : null;
  if (urlTemplate === null) {
    errors.urlTemplate = 'Must be text.';
  } else if (urlTemplate.length > MAX_URL_TEMPLATE) {
    errors.urlTemplate = `Keep it under ${MAX_URL_TEMPLATE} characters.`;
  } else if (urlTemplate) {
    const allowed = new Set([...context.templateFields, 'locale', 'documentId']);
    const unknown = unknownPlaceholders(urlTemplate, allowed);
    // Fill the fields with a sample value to check that the template makes a web address.
    const sample = urlTemplate.replace(/\{[^}]*\}/g, 'x');
    if (unknown.length)
      errors.urlTemplate = `Unknown field: ${unknown.map((name) => `{${name}}`).join(', ')}.`;
    else if (!/^https?:\/\//i.test(urlTemplate) || !isHttpUrl(sample)) {
      errors.urlTemplate =
        'Start with https:// (or http://), for example https://example.com/blog/{slug}.';
    }
  }

  const mediaField =
    body.mediaField === null || body.mediaField === undefined || body.mediaField === ''
      ? null
      : body.mediaField;
  if (
    mediaField !== null &&
    (typeof mediaField !== 'string' || !context.mediaFields.includes(mediaField))
  ) {
    errors.mediaField = 'Pick one of the media fields of this content type.';
  }

  const mode = body.mode === null || body.mode === undefined ? null : body.mode;
  if (mode !== null && mode !== 'approval' && mode !== 'auto')
    errors.mode = 'Pick how posts go out.';

  const delayMinutes = body.delayMinutes === undefined ? DEFAULT_DELAY_MINUTES : body.delayMinutes;
  if (
    typeof delayMinutes !== 'number' ||
    !Number.isInteger(delayMinutes) ||
    delayMinutes < 1 ||
    delayMinutes > MAX_DELAY_MINUTES
  ) {
    errors.delayMinutes = `Use a whole number of minutes from 1 to ${MAX_DELAY_MINUTES}.`;
  }

  const trigger = body.trigger === undefined ? 'first' : body.trigger;
  if (trigger !== 'first' && trigger !== 'every') errors.trigger = 'Pick when to send.';

  const locales: string[] = [];
  if (body.locales !== undefined && !Array.isArray(body.locales)) {
    errors.locales = 'Must be a list of locales.';
  } else {
    for (const locale of (body.locales as unknown[] | undefined) ?? []) {
      if (
        typeof locale !== 'string' ||
        !LOCALE.test(locale) ||
        (context.locales && !context.locales.includes(locale))
      ) {
        errors.locales = "A locale is not one of this app's locales.";
        break;
      }
      if (!locales.includes(locale)) locales.push(locale);
    }
    if (context.locales === null && locales.length)
      errors.locales = 'This content type is not localized.';
  }

  if (enabled && !errors.accounts && accounts.length === 0)
    errors.accounts = 'Pick at least one account.';
  if (enabled && !errors.mode && mode === null)
    errors.mode = 'Pick how posts go out before you turn sending on.';

  if (Object.keys(errors).length) return { errors };
  return {
    config: {
      enabled,
      accounts,
      textTemplate: textTemplate as string,
      urlTemplate: urlTemplate as string,
      mediaField: mediaField as string | null,
      mode: mode as ContentTypeConfig['mode'],
      delayMinutes: delayMinutes as number,
      trigger: trigger as ContentTypeConfig['trigger'],
      locales,
    },
  };
};

/** True when a config has what a send needs. */
export const isReadyToSend = (config: ContentTypeConfig): boolean =>
  config.accounts.length > 0 && config.mode !== null;

/** True when a publish in this locale sends. */
export const localeSends = (
  config: ContentTypeConfig,
  locale: string | null | undefined
): boolean =>
  config.locales.length === 0 || (typeof locale === 'string' && config.locales.includes(locale));
