import type { Core } from '@strapi/strapi';

import { DELIVERY_UID } from '../constants';
import { isUniqueViolation } from '../lib/errors';
import type { PostFastClient, RemotePost } from '../lib/postfast-client';

/** One account of a send: the post PostFast created for it, or why none was created. */
export type DeliveryPost = {
  accountId: string;
  platform: string | null;
  account: string;
  postId?: string;
  error?: string;
  /** PostFast's latest view of the post, read when someone opens the entry. */
  status?: string;
  approvalStatus?: string | null;
  scheduledAt?: string | null;
  publishedAt?: string | null;
  lastError?: string | null;
};

export type DeliveryState = 'sending' | 'sent' | 'partial' | 'failed';

export type Delivery = {
  id: number;
  claimKey: string;
  targetUid: string;
  targetDocumentId: string;
  targetLocale: string | null;
  source: 'publish' | 'manual';
  state: DeliveryState;
  mode: 'approval' | 'auto' | null;
  content: string | null;
  url: string | null;
  mediaName: string | null;
  scheduledAt: string | null;
  posts: DeliveryPost[] | null;
  error: string | null;
  statusCheckedAt: string | null;
  requestedById: number | null;
  createdAt: string;
  updatedAt: string;
};

export type EntryRef = { uid: string; documentId: string; locale: string };

/** How long a refreshed status is reused before PostFast is asked again. */
const STATUS_TTL_MS = 30_000;
/** Posts in these states don't change any more. */
const SETTLED = new Set(['PUBLISHED', 'NOT_FOUND']);
const MAX_IDS_PER_READ = 100;

const remoteState = (post: DeliveryPost, remote: RemotePost | undefined): DeliveryPost =>
  remote
    ? {
        ...post,
        status: remote.status,
        approvalStatus: remote.approvalStatus,
        scheduledAt: remote.scheduledAt,
        publishedAt: remote.publishedAt,
        lastError: remote.lastError?.message ?? null,
      }
    : { ...post, status: 'NOT_FOUND' };

/** The plugin's record of each send, in its own content type (Query Engine, any database). */
const deliveries = ({ strapi }: { strapi: Core.Strapi }) => {
  const query = () => strapi.db.query(DELIVERY_UID as never);

  const where = ({ uid, documentId, locale }: EntryRef) => ({
    targetUid: uid,
    targetDocumentId: documentId,
    targetLocale: locale,
  });

  return {
    /**
     * Records a send under `claimKey` and returns it, or returns null when that claim already
     * exists. The unique index makes this hold across servers and concurrent publishes.
     */
    async claim(
      data: Pick<
        Delivery,
        'claimKey' | 'targetUid' | 'targetDocumentId' | 'targetLocale' | 'source' | 'mode'
      > & {
        requestedById?: number | null;
      }
    ): Promise<Delivery | null> {
      const existing = await query().findOne({
        where: { claimKey: data.claimKey },
        select: ['id'],
      });
      if (existing) return null;
      try {
        return (await query().create({
          data: { ...data, state: 'sending', posts: [] },
        })) as Delivery;
      } catch (error) {
        if (isUniqueViolation(error)) return null;
        throw error;
      }
    },

    async update(id: number, data: Partial<Omit<Delivery, 'id'>>): Promise<Delivery> {
      return (await query().update({ where: { id }, data })) as Delivery;
    },

    /** True when anything was ever sent, or tried, for this entry and locale. */
    async exists(entry: EntryRef): Promise<boolean> {
      return (await query().count({ where: where(entry) })) > 0;
    },

    async listFor(entry: EntryRef, limit = 20): Promise<Delivery[]> {
      return (await query().findMany({
        where: where(entry),
        orderBy: { createdAt: 'desc' },
        limit,
      })) as Delivery[];
    },

    /**
     * Reads the current state of the posts from PostFast (GET /social-posts?ids=...) and saves
     * it, for deliveries not checked in the last 30 seconds. Returns the updated deliveries.
     */
    async refreshStatuses(list: Delivery[], client: PostFastClient): Promise<Delivery[]> {
      const now = Date.now();
      const stale = list.filter(
        (delivery) =>
          (!delivery.statusCheckedAt ||
            now - Date.parse(delivery.statusCheckedAt) > STATUS_TTL_MS) &&
          (delivery.posts ?? []).some((post) => post.postId && !SETTLED.has(post.status ?? ''))
      );
      const ids = [
        ...new Set(
          stale
            .flatMap((delivery) => (delivery.posts ?? []).map((post) => post.postId))
            .filter(Boolean)
        ),
      ] as string[];
      if (ids.length === 0) return list;

      const remote = new Map<string, RemotePost>();
      for (let start = 0; start < ids.length; start += MAX_IDS_PER_READ) {
        for (const post of await client.getPosts(ids.slice(start, start + MAX_IDS_PER_READ))) {
          remote.set(post.id, post);
        }
      }

      const checkedAt = new Date().toISOString();
      const updated = new Map<number, Delivery>();
      for (const delivery of stale) {
        const posts = (delivery.posts ?? []).map((post) =>
          post.postId && !SETTLED.has(post.status ?? '')
            ? remoteState(post, remote.get(post.postId))
            : post
        );
        updated.set(
          delivery.id,
          await this.update(delivery.id, { posts, statusCheckedAt: checkedAt })
        );
      }
      return list.map((delivery) => updated.get(delivery.id) ?? delivery);
    },
  };
};

export default deliveries;
export type DeliveriesService = ReturnType<typeof deliveries>;
