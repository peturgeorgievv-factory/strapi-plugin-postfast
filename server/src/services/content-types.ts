import type { Core } from '@strapi/strapi';

import { isLocalizedSchema, templateFieldsOf, mediaFieldsOf, type SchemaLike } from '../lib/fields';

type ContentTypeSchema = SchemaLike & {
  uid: string;
  kind?: string;
  info?: { displayName?: string };
  options?: { draftAndPublish?: boolean };
};

export type ContentTypeInfo = {
  uid: string;
  displayName: string;
  kind: 'collectionType' | 'singleType';
  localized: boolean;
  templateFields: string[];
  mediaFields: string[];
};

export type LocaleInfo = { code: string; name: string };

/** The content types the plugin can send: Draft & Publish on, shown in the Content Manager. */
const contentTypes = ({ strapi }: { strapi: Core.Strapi }) => {
  const getComponent = (uid: string) =>
    strapi.components[uid as keyof typeof strapi.components] as unknown as SchemaLike | undefined;

  const isSendable = (schema: ContentTypeSchema | undefined): schema is ContentTypeSchema =>
    Boolean(
      schema &&
      schema.options?.draftAndPublish === true &&
      (schema.pluginOptions?.['content-manager'] as { visible?: boolean } | undefined)?.visible !==
        false
    );

  const describe = (schema: ContentTypeSchema): ContentTypeInfo => ({
    uid: schema.uid,
    displayName: schema.info?.displayName || schema.uid,
    kind: schema.kind === 'singleType' ? 'singleType' : 'collectionType',
    localized: isLocalizedSchema(schema),
    templateFields: templateFieldsOf(schema, getComponent),
    mediaFields: mediaFieldsOf(schema),
  });

  return {
    list(): ContentTypeInfo[] {
      return Object.values(strapi.contentTypes as unknown as Record<string, ContentTypeSchema>)
        .filter(isSendable)
        .map(describe)
        .sort((a, b) => a.displayName.localeCompare(b.displayName));
    },

    /** The content type, or null when the plugin can't send it. */
    get(uid: string): ContentTypeInfo | null {
      const schema = (
        strapi.contentTypes as unknown as Record<string, ContentTypeSchema | undefined>
      )[uid];
      return isSendable(schema) ? describe(schema) : null;
    },

    /** The app's locales, or an empty list without the i18n plugin. */
    async locales(): Promise<LocaleInfo[]> {
      const service = strapi.plugin('i18n')?.service('locales') as
        { find?: () => Promise<LocaleInfo[]> } | undefined;
      if (typeof service?.find !== 'function') return [];
      const locales = await service.find();
      return locales.map(({ code, name }) => ({ code, name }));
    },
  };
};

export default contentTypes;
export type ContentTypesService = ReturnType<typeof contentTypes>;
