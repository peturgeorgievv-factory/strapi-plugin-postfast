import type { Core } from '@strapi/strapi';

import { PLUGIN_ID } from '../constants';
import { isReadyToSend, validateConfig, withDefaults } from '../lib/config';
import { PluginError } from '../lib/errors';
import { PostFastError, type SocialAccount } from '../lib/postfast-client';
import { describeError } from '../services/publisher';
import type { ContentTypesService } from '../services/content-types';
import type { PostFastService } from '../services/postfast';
import type { SettingsService } from '../services/settings';
import { sendUpstreamError, type Ctx } from './http';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_API_KEY_LENGTH = 512;

/** Only what the settings page shows about an account. */
const toAccount = (account: SocialAccount) => ({
  id: account.id,
  platform: account.platform,
  platformUsername: account.platformUsername ?? null,
  displayName: account.displayName ?? null,
  connectionStatus: account.connectionStatus,
  disabledReason: account.disabledReason ?? null,
});

const settingsController = ({ strapi }: { strapi: Core.Strapi }) => {
  const service = <T>(name: string) => strapi.plugin(PLUGIN_ID).service(name) as T;
  const settings = () => service<SettingsService>('settings');
  const catalog = () => service<ContentTypesService>('content-types');
  const postfast = () => service<PostFastService>('postfast');

  /** Runs a PostFast call for the settings page; a failure answers 502 with PostFast's words. */
  const upstream = async (ctx: Ctx, run: () => Promise<unknown>) => {
    try {
      ctx.body = await run();
    } catch (error) {
      if (error instanceof PostFastError || error instanceof PluginError) {
        sendUpstreamError(ctx, describeError(error));
        return;
      }
      throw error;
    }
  };

  return {
    async getOverview(ctx: Ctx) {
      const contentTypes = await Promise.all(
        catalog()
          .list()
          .map(async (info) => {
            const config = withDefaults(
              await settings().getContentTypeConfig(info.uid),
              info.templateFields
            );
            return {
              uid: info.uid,
              displayName: info.displayName,
              kind: info.kind,
              localized: info.localized,
              enabled: config.enabled,
              ready: isReadyToSend(config),
              accounts: config.accounts.length,
              mode: config.mode,
              trigger: config.trigger,
            };
          })
      );
      ctx.body = { apiKey: await settings().getApiKeyStatus(), contentTypes };
    },

    async saveApiKey(ctx: Ctx) {
      const { apiKey } = (ctx.request.body ?? {}) as { apiKey?: unknown };
      const value = typeof apiKey === 'string' ? apiKey.trim() : '';
      if (!value || value.length > MAX_API_KEY_LENGTH || /\s/.test(value)) {
        return ctx.badRequest('Paste the API key from PostFast: one line, without spaces.', {
          errors: { apiKey: 'Paste the API key from PostFast: one line, without spaces.' },
        });
      }
      await settings().setApiKey(value);
      ctx.body = { apiKey: await settings().getApiKeyStatus() };
    },

    async deleteApiKey(ctx: Ctx) {
      await settings().deleteApiKey();
      ctx.body = { apiKey: await settings().getApiKeyStatus() };
    },

    /** GET /social-media/my-social-accounts with the saved key: "Connected, N accounts". */
    async checkConnection(ctx: Ctx) {
      try {
        const accounts = await (await postfast().client()).listAccounts();
        ctx.body = {
          ok: true,
          accounts: accounts.length,
          connected: accounts.filter((account) => account.connectionStatus === 'CONNECTED').length,
        };
      } catch (error) {
        if (error instanceof PostFastError || error instanceof PluginError) {
          ctx.body = { ok: false, error: describeError(error) };
          return;
        }
        throw error;
      }
    },

    async listAccounts(ctx: Ctx) {
      await upstream(ctx, async () => {
        const accounts = await (await postfast().client()).listAccounts();
        return { accounts: accounts.map(toAccount) };
      });
    },

    async listPinterestBoards(ctx: Ctx) {
      const { id } = ctx.params;
      if (!UUID.test(id)) return ctx.badRequest('Not a PostFast account id.');
      await upstream(ctx, async () => {
        const boards = await (await postfast().client()).listPinterestBoards(id);
        return { boards: boards.map(({ boardId, name }) => ({ boardId, name })) };
      });
    },

    async listGbpLocations(ctx: Ctx) {
      const { id } = ctx.params;
      if (!UUID.test(id)) return ctx.badRequest('Not a PostFast account id.');
      await upstream(ctx, async () => {
        const locations = await (await postfast().client()).listGbpLocations(id);
        return {
          locations: locations.map(({ locationId, title, address }) => ({
            locationId,
            title,
            address: address ?? null,
          })),
        };
      });
    },

    async getContentType(ctx: Ctx) {
      const info = catalog().get(ctx.params.uid);
      if (!info)
        return ctx.notFound(
          'This content type does not use Draft & Publish, so the plugin cannot send it.'
        );
      const stored = await settings().getContentTypeConfig(info.uid);
      ctx.body = {
        contentType: info,
        locales: info.localized ? await catalog().locales() : null,
        config: withDefaults(stored, info.templateFields),
        saved: Boolean(stored),
      };
    },

    async saveContentType(ctx: Ctx) {
      const info = catalog().get(ctx.params.uid);
      if (!info)
        return ctx.notFound(
          'This content type does not use Draft & Publish, so the plugin cannot send it.'
        );
      const { config: input } = (ctx.request.body ?? {}) as { config?: unknown };
      const locales = info.localized
        ? (await catalog().locales()).map((locale) => locale.code)
        : null;
      const result = validateConfig(input, {
        templateFields: info.templateFields,
        mediaFields: info.mediaFields,
        locales,
      });
      if (result.errors)
        return ctx.badRequest('Some settings are not valid.', { errors: result.errors });
      await settings().setContentTypeConfig(info.uid, result.config);
      ctx.body = { config: result.config, saved: true };
    },
  };
};

export default settingsController;
