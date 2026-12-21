import type { Core } from '@strapi/strapi';

import { PLUGIN_ID } from '../constants';
import { isReadyToSend, localeSends, type ContentTypeConfig } from '../lib/config';
import { PluginError, messageOf } from '../lib/errors';
import { componentsUsedBy, isLocalizedSchema, type SchemaLike } from '../lib/fields';
import {
  PostFastError,
  type MediaItem,
  type PostFastClient,
  type SocialAccount,
} from '../lib/postfast-client';
import { renderPost } from '../lib/render';
import { controlsFor, planRequests, type PlannedPost, type PlannedRequest } from '../lib/requests';
import { placeholdersOf } from '../lib/template';
import type { DeliveriesService, Delivery, DeliveryPost, DeliveryState } from './deliveries';
import { firstFile, type MediaService } from './media';
import type { PostFastService } from './postfast';
import type { SettingsService } from './settings';

type Entry = Record<string, unknown> & {
  id?: number;
  documentId?: string;
  locale?: string | null;
  publishedAt?: unknown;
};

export type PublishContext = {
  uid: string;
  action: string;
  contentType?: { attributes?: Record<string, unknown> };
  params?: Record<string, unknown>;
};

/** What a publish needs to know before Strapi writes it. */
export type PublishPlan = {
  uid: string;
  action: string;
  config: ContentTypeConfig;
  /** Locales ('' when not localized) that had a published version before this publish. */
  publishedBefore: Set<string>;
};

export type SendRequest = {
  uid: string;
  documentId: string;
  locale: string;
  claimKey: string;
  source: 'publish' | 'manual';
  config: ContentTypeConfig;
  requestedById?: number | null;
};

type Outcome = { postId: string } | { error: string };

const UNCERTAIN_NOTE =
  'PostFast may have created the post anyway, so check PostFast before you send again.';

const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** The editor-facing text of an error. */
export const describeError = (error: unknown): string => {
  if (error instanceof PostFastError)
    return error.uncertain ? `${sentence(error.message)} ${UNCERTAIN_NOTE}` : error.message;
  if (error instanceof PluginError) return error.message;
  return `Something went wrong while sending to PostFast: ${messageOf(error)}`;
};

/** Errors after which no further request can succeed: stop instead of trying the rest. */
const stopsEverything = (error: unknown): boolean =>
  error instanceof PostFastError &&
  (error.status === 0 ||
    error.status === 401 ||
    error.status === 403 ||
    error.status === 429 ||
    error.status >= 500 ||
    error.uncertain);

const accountLabel = (account: SocialAccount | undefined): string => {
  if (!account) return 'Unknown account';
  const handle = account.platformUsername ? `@${account.platformUsername.replace(/^@/, '')}` : '';
  return account.displayName || handle || account.platform;
};

/** The published entries a document action returns: `publish` gives a list, create/update one entry. */
export const publishedEntriesOf = (action: string, result: unknown): Entry[] => {
  if (!result || typeof result !== 'object') return [];
  if (action === 'publish') {
    const entries = (result as { entries?: unknown }).entries;
    return Array.isArray(entries)
      ? (entries.filter((entry) => entry && typeof entry === 'object') as Entry[])
      : [];
  }
  return [result as Entry];
};

/** True for a document action that publishes: publish, or create/update with status 'published'. */
export const isPublishAction = (context: PublishContext): boolean =>
  context.action === 'publish' ||
  ((context.action === 'create' || context.action === 'update') &&
    context.params?.status === 'published');

/**
 * Sends entries to PostFast. A publish never waits for PostFast and never fails because of it:
 * the send starts after the publish has committed, and every outcome, good or bad, is recorded
 * in a delivery that the entry's panel shows.
 */
const publisher = ({ strapi }: { strapi: Core.Strapi }) => {
  const service = <T>(name: string) => strapi.plugin(PLUGIN_ID).service(name) as T;
  const settings = () => service<SettingsService>('settings');
  const deliveries = () => service<DeliveriesService>('deliveries');
  const postfast = () => service<PostFastService>('postfast');
  const media = () => service<MediaService>('media');

  const schemaOf = (uid: string) =>
    strapi.getModel(uid as never) as unknown as SchemaLike & { uid: string };
  const getComponent = (uid: string) =>
    strapi.getModel(uid as never) as unknown as SchemaLike | undefined;
  const isLocalized = (uid: string) => isLocalizedSchema(schemaOf(uid));

  const loadPublishedEntry = async (
    uid: string,
    documentId: string,
    locale: string,
    config: ContentTypeConfig
  ) => {
    const schema = schemaOf(uid);
    const paths = placeholdersOf(`${config.textTemplate}\n${config.urlTemplate}`);
    const populate = [
      ...(config.mediaField && schema.attributes[config.mediaField] ? [config.mediaField] : []),
      ...componentsUsedBy(paths, schema),
    ];
    const entry = (await strapi.documents(uid as never).findOne({
      documentId,
      ...(locale ? { locale } : {}),
      status: 'published',
      ...(populate.length ? { populate } : {}),
    } as never)) as Entry | null;
    if (!entry) {
      throw new PluginError('not-published', 'This entry has no published version to send.');
    }
    return { entry, schema };
  };

  /** Creates the posts, request by request. A 400 on a request of several posts is retried post by post. */
  const createPosts = async (
    client: PostFastClient,
    requests: PlannedRequest[]
  ): Promise<Map<string, Outcome>> => {
    const outcomes = new Map<string, Outcome>();
    let stop: string | null = null;

    for (const request of requests) {
      if (stop) {
        for (const accountId of request.accountIds) outcomes.set(accountId, { error: stop });
        continue;
      }
      try {
        const ids = await client.createPosts(request.body);
        request.accountIds.forEach((accountId, index) =>
          outcomes.set(accountId, { postId: ids[index] })
        );
        continue;
      } catch (error) {
        const retryOneByOne =
          error instanceof PostFastError && error.status === 400 && request.body.posts.length > 1;
        if (!retryOneByOne) {
          const text = describeError(error);
          for (const accountId of request.accountIds) outcomes.set(accountId, { error: text });
          if (stopsEverything(error)) stop = text;
          continue;
        }
      }
      // PostFast refuses a whole request when one post is refused: send each alone so the others go out.
      for (const [index, accountId] of request.accountIds.entries()) {
        if (stop) {
          outcomes.set(accountId, { error: stop });
          continue;
        }
        try {
          const [postId] = await client.createPosts({
            ...request.body,
            posts: [request.body.posts[index]],
          });
          outcomes.set(accountId, { postId });
        } catch (error) {
          const text = describeError(error);
          outcomes.set(accountId, { error: text });
          if (stopsEverything(error)) stop = text;
        }
      }
    }
    return outcomes;
  };

  const stateOf = (posts: DeliveryPost[]): DeliveryState => {
    const created = posts.filter((post) => post.postId).length;
    if (created === 0) return 'failed';
    return created === posts.length ? 'sent' : 'partial';
  };

  /**
   * Sends one entry (its published version) to every account of the content type's config,
   * and records the outcome. Returns the delivery, or null when this claim was already sent.
   */
  const send = async (request: SendRequest): Promise<Delivery | null> => {
    const { uid, documentId, locale, config } = request;
    const delivery = await deliveries().claim({
      claimKey: request.claimKey,
      targetUid: uid,
      targetDocumentId: documentId,
      targetLocale: locale,
      source: request.source,
      mode: config.mode,
      requestedById: request.requestedById ?? null,
    });
    if (!delivery) return null;

    let content: string | null = null;
    let url: string | null = null;
    try {
      const client = await postfast().client();
      const { entry, schema } = await loadPublishedEntry(uid, documentId, locale, config);
      ({ content, url } = renderPost(config, {
        entry,
        schema,
        getComponent,
        locale,
        documentId,
      }));

      const accounts = await client.listAccounts();
      const byId = new Map(accounts.map((account) => [account.id, account]));
      const posts: DeliveryPost[] = config.accounts.map((target) => {
        const account = byId.get(target.id);
        const post: DeliveryPost = {
          accountId: target.id,
          platform: account?.platform ?? null,
          account: accountLabel(account),
        };
        if (!account) {
          return {
            ...post,
            error:
              'This account is no longer in your PostFast workspace. Update the accounts in Settings > PostFast.',
          };
        }
        if (account.connectionStatus !== 'CONNECTED') {
          const reason = account.disabledReason ? ` (${account.disabledReason})` : '';
          return {
            ...post,
            error: `This account is disconnected in PostFast${reason}. Reconnect it in PostFast, then send again.`,
          };
        }
        return post;
      });

      const sendable = posts.filter((post) => !post.error);
      // Don't upload the media while creating posts is still waiting out a 429.
      if (sendable.length) await client.assertOpen('create');
      let mediaItems: MediaItem[] | undefined;
      let mediaName: string | null = null;
      const file = config.mediaField ? firstFile(entry[config.mediaField]) : null;
      if (sendable.length && file) {
        mediaItems = [await media().upload(file, client)];
        mediaName = file.name ?? null;
      }

      const scheduledAt = new Date(Date.now() + config.delayMinutes * 60_000).toISOString();
      const targets = new Map(config.accounts.map((target) => [target.id, target]));
      const planned: PlannedPost[] = sendable.map((post) => ({
        accountId: post.accountId,
        input: {
          content: content ?? '',
          socialMediaId: post.accountId,
          scheduledAt,
          ...(mediaItems ? { mediaItems } : {}),
        },
        controls: controlsFor(
          post.platform ?? '',
          targets.get(post.accountId) ?? { id: post.accountId },
          url ?? ''
        ),
      }));
      const approvalStatus = config.mode === 'auto' ? 'APPROVED' : 'PENDING_APPROVAL';
      const outcomes = await createPosts(client, planRequests(planned, approvalStatus));

      const finalPosts = posts.map((post) => {
        const outcome = outcomes.get(post.accountId);
        if (!outcome) return post;
        return 'postId' in outcome
          ? { ...post, postId: outcome.postId, status: 'SCHEDULED', approvalStatus, scheduledAt }
          : { ...post, error: outcome.error };
      });
      return await deliveries().update(delivery.id, {
        state: stateOf(finalPosts),
        posts: finalPosts,
        content,
        url: url || null,
        mediaName,
        scheduledAt,
        error: null,
        statusCheckedAt: null,
      });
    } catch (error) {
      if (!(error instanceof PluginError) && !(error instanceof PostFastError)) {
        strapi.log.error(
          `[postfast] Unexpected error sending ${uid} ${documentId}: ${messageOf(error)}`
        );
      }
      return await deliveries().update(delivery.id, {
        state: 'failed',
        content,
        url: url || null,
        error: describeError(error),
      });
    }
  };

  return {
    /**
     * Runs before a publish is written. Returns null when the content type doesn't send.
     * Never throws: a problem here must not stop the publish.
     */
    async preparePublish(context: PublishContext): Promise<PublishPlan | null> {
      try {
        const stored = await settings().getContentTypeConfig(context.uid);
        if (!stored?.enabled) return null;
        const config = stored as ContentTypeConfig;
        if (!isReadyToSend(config)) return null;

        const publishedBefore = new Set<string>();
        const documentId = context.params?.documentId;
        if (
          config.trigger === 'first' &&
          context.action !== 'create' &&
          typeof documentId === 'string'
        ) {
          const localized = isLocalized(context.uid);
          const rows = (await strapi.db.query(context.uid as never).findMany({
            where: { documentId, publishedAt: { $notNull: true } },
            select: localized ? ['id', 'locale'] : ['id'],
          })) as Array<{ locale?: string | null }>;
          for (const row of rows) publishedBefore.add(localized ? (row.locale ?? '') : '');
        }
        return { uid: context.uid, action: context.action, config, publishedBefore };
      } catch (error) {
        strapi.log.error(
          `[postfast] Could not check ${context.uid} before publishing: ${messageOf(error)}`
        );
        return null;
      }
    },

    /**
     * Runs after the publish returned: queues one send per published locale, to start once the
     * publish has committed. Never throws.
     */
    async afterPublish(
      plan: PublishPlan,
      result: unknown,
      afterCommit: (task: () => Promise<void>) => Promise<void>
    ): Promise<void> {
      try {
        const { uid, config } = plan;
        const jobs: SendRequest[] = [];
        for (const entry of publishedEntriesOf(plan.action, result)) {
          if (typeof entry.documentId !== 'string') continue;
          const locale = isLocalized(uid) && typeof entry.locale === 'string' ? entry.locale : '';
          if (!localeSends(config, locale)) continue;
          if (config.trigger === 'first' && plan.publishedBefore.has(locale)) continue;
          const publishedAt =
            entry.publishedAt instanceof Date
              ? entry.publishedAt.toISOString()
              : String(entry.publishedAt ?? '');
          jobs.push({
            uid,
            documentId: entry.documentId,
            locale,
            claimKey:
              config.trigger === 'first'
                ? `first:${uid}:${entry.documentId}:${locale}`
                : `publish:${uid}:${entry.documentId}:${locale}:${entry.id}:${publishedAt}`,
            source: 'publish',
            config,
          });
        }
        if (jobs.length === 0) return;

        await afterCommit(async () => {
          for (const job of jobs) {
            try {
              // "First publish only" also skips entries sent before, e.g. under "every publish".
              if (job.config.trigger === 'first' && (await deliveries().exists(job))) continue;
              await send(job);
            } catch (error) {
              strapi.log.error(
                `[postfast] Sending ${job.uid} ${job.documentId} failed: ${messageOf(error)}`
              );
            }
          }
        });
      } catch (error) {
        strapi.log.error(
          `[postfast] Could not queue the send for ${plan.uid}: ${messageOf(error)}`
        );
      }
    },

    send,
  };
};

export default publisher;
export type PublisherService = ReturnType<typeof publisher>;
