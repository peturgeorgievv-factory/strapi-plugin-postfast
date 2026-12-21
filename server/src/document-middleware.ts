import type { Core } from '@strapi/strapi';

import { DELIVERY_UID, PLUGIN_ID } from './constants';
import { isPublishAction, type PublishContext, type PublisherService } from './services/publisher';

type Next = () => Promise<unknown>;

/**
 * Document Service middleware: when an entry of a content type set up in the plugin is
 * published, queue its send to PostFast. The publish result is returned untouched, and
 * nothing here can make the publish fail.
 */
export const createPublishMiddleware =
  (strapi: Core.Strapi, afterCommit: (task: () => Promise<void>) => Promise<void>) =>
  async (
    context: PublishContext & { contentType?: { options?: { draftAndPublish?: boolean } } },
    next: Next
  ) => {
    if (
      context.uid === DELIVERY_UID ||
      context.contentType?.options?.draftAndPublish !== true ||
      !isPublishAction(context)
    ) {
      return next();
    }

    const publisher = strapi.plugin(PLUGIN_ID).service('publisher') as PublisherService;
    const plan = await publisher.preparePublish(context);
    const result = await next();
    if (plan) await publisher.afterPublish(plan, result, afterCommit);
    return result;
  };
