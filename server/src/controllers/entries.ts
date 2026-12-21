import type { Core } from '@strapi/strapi';

import { ACTIONS, PLUGIN_ID } from '../constants';
import { isReadyToSend, withDefaults } from '../lib/config';
import { PluginError } from '../lib/errors';
import { PostFastError } from '../lib/postfast-client';
import type { ContentTypesService } from '../services/content-types';
import type { DeliveriesService, Delivery } from '../services/deliveries';
import type { PostFastService } from '../services/postfast';
import { describeError, type PublisherService } from '../services/publisher';
import type { SettingsService } from '../services/settings';
import type { Ctx } from './http';

const DOCUMENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A send still "sending" after this long was cut short (the server stopped). */
const INTERRUPTED_AFTER_MS = 10 * 60_000;

type Ability = { can: (action: string, subject?: unknown) => boolean };
type PermissionChecker = { cannot: { read: (entity?: unknown) => boolean } };

/** What the entry panel shows of a delivery. */
const toView = (delivery: Delivery) => ({
  id: delivery.id,
  source: delivery.source,
  state:
    delivery.state === 'sending' &&
    Date.now() - Date.parse(delivery.createdAt) > INTERRUPTED_AFTER_MS
      ? 'interrupted'
      : delivery.state,
  mode: delivery.mode,
  content: delivery.content,
  url: delivery.url,
  mediaName: delivery.mediaName,
  scheduledAt: delivery.scheduledAt,
  error: delivery.error,
  createdAt: delivery.createdAt,
  posts: (delivery.posts ?? []).map((post) => ({
    accountId: post.accountId,
    platform: post.platform,
    account: post.account,
    postId: post.postId ?? null,
    error: post.error ?? null,
    status: post.status ?? null,
    approvalStatus: post.approvalStatus ?? null,
    scheduledAt: post.scheduledAt ?? null,
    publishedAt: post.publishedAt ?? null,
    lastError: post.lastError ?? null,
  })),
});

/** The entry panel's routes: what was sent for an entry, and "Send to social again". */
const entriesController = ({ strapi }: { strapi: Core.Strapi }) => {
  const service = <T>(name: string) => strapi.plugin(PLUGIN_ID).service(name) as T;

  /**
   * Checks the route's input and that the user may read this entry in the Content Manager,
   * including condition-based permissions such as "only entries I created".
   */
  const resolveEntry = async (ctx: Ctx, locale: unknown) => {
    const { uid, documentId } = ctx.params;
    const info = service<ContentTypesService>('content-types').get(uid);
    if (!info || !DOCUMENT_ID.test(documentId ?? '')) {
      ctx.notFound('Entry not found.');
      return null;
    }
    const localeCode = typeof locale === 'string' && locale ? locale : '';
    if (info.localized ? !LOCALE.test(localeCode) : localeCode !== '') {
      ctx.badRequest(
        info.localized ? 'Give the locale of the entry.' : 'This content type is not localized.'
      );
      return null;
    }

    const checker = strapi
      .plugin('content-manager')
      .service('permission-checker')
      .create({ userAbility: ctx.state.userAbility, model: uid }) as PermissionChecker;
    if (checker.cannot.read()) {
      ctx.forbidden();
      return null;
    }
    const entity = await strapi.db.query(uid as never).findOne({
      where: { documentId, ...(localeCode ? { locale: localeCode } : {}) },
      populate: { createdBy: { select: ['id'] } },
    });
    if (!entity) {
      ctx.notFound('Entry not found.');
      return null;
    }
    if (checker.cannot.read(entity)) {
      ctx.forbidden();
      return null;
    }

    const stored = await service<SettingsService>('settings').getContentTypeConfig(uid);
    const config = withDefaults(stored, info.templateFields);
    const published = Boolean(
      await strapi.db.query(uid as never).findOne({
        where: {
          documentId,
          publishedAt: { $notNull: true },
          ...(localeCode ? { locale: localeCode } : {}),
        },
        select: ['id'],
      })
    );
    const ability = ctx.state.userAbility as Ability | undefined;
    const mayResend = Boolean(ability?.can(ACTIONS.send));
    return { uid, documentId, locale: localeCode, config, published, mayResend };
  };

  return {
    async find(ctx: Ctx) {
      const entry = await resolveEntry(ctx, ctx.query.locale);
      if (!entry) return;
      const deliveries = service<DeliveriesService>('deliveries');
      let list = await deliveries.listFor(entry);

      let statusError: string | null = null;
      if (list.length) {
        try {
          list = await deliveries.refreshStatuses(
            list,
            await service<PostFastService>('postfast').client()
          );
        } catch (error) {
          if (!(error instanceof PostFastError) && !(error instanceof PluginError)) throw error;
          statusError = describeError(error);
        }
      }

      const ready = isReadyToSend(entry.config);
      ctx.body = {
        configured: ready,
        autoSend: entry.config.enabled && ready,
        mode: entry.config.mode,
        trigger: entry.config.trigger,
        accounts: entry.config.accounts.length,
        published: entry.published,
        canSend: entry.mayResend && ready && entry.published,
        statusError,
        deliveries: list.map(toView),
      };
    },

    async send(ctx: Ctx) {
      const { locale, requestId } = (ctx.request.body ?? {}) as {
        locale?: unknown;
        requestId?: unknown;
      };
      if (typeof requestId !== 'string' || !UUID.test(requestId)) {
        return ctx.badRequest('Missing request id.');
      }
      const entry = await resolveEntry(ctx, locale);
      if (!entry) return;
      if (!isReadyToSend(entry.config)) {
        return ctx.badRequest(
          'Pick the accounts and how posts go out in Settings > PostFast first.'
        );
      }
      if (!entry.published)
        return ctx.badRequest('Publish the entry first: PostFast gets its published version.');

      const delivery = await service<PublisherService>('publisher').send({
        uid: entry.uid,
        documentId: entry.documentId,
        locale: entry.locale,
        claimKey: `manual:${entry.uid}:${entry.documentId}:${entry.locale}:${requestId}`,
        source: 'manual',
        config: entry.config,
        requestedById: ctx.state.user?.id ?? null,
      });
      if (!delivery) {
        ctx.status = 409;
        ctx.body = {
          data: null,
          error: {
            status: 409,
            name: 'ConflictError',
            message: 'This send was already made.',
            details: {},
          },
        };
        return;
      }
      ctx.body = { delivery: toView(delivery) };
    },
  };
};

export default entriesController;
