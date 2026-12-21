import type { Core } from '@strapi/strapi';

import { CLIENT_NAME, PLUGIN_ID } from '../constants';
import { PluginError } from '../lib/errors';
import {
  createPostFastClient,
  DEFAULT_API_URL,
  PostFastError,
  type CreatePostsBody,
  type PostFastClient,
} from '../lib/postfast-client';
import type { SettingsService } from './settings';

/** Endpoints with a rate-limit gate, named after what they do. */
export type Endpoint = 'accounts' | 'boards' | 'locations' | 'upload' | 'create' | 'posts';

/** A client that also tells whether an endpoint is still waiting out a 429. */
export type GatedClient = PostFastClient & { assertOpen: (endpoint: Endpoint) => Promise<void> };

const formatWait = (until: Date): string => {
  const seconds = Math.max(1, Math.ceil((until.getTime() - Date.now()) / 1000));
  if (seconds < 120) return `${seconds} seconds`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 120) return `${minutes} minutes`;
  return `${Math.ceil(minutes / 60)} hours`;
};

/**
 * Hands out PostFast clients built from the saved key. After a 429, the endpoint stays closed
 * until its Retry-After has passed, for every server of the app (the time is in the database),
 * because calls made while PostFast blocks an endpoint still count toward its limit.
 */
const postfast = ({ strapi }: { strapi: Core.Strapi }) => {
  const settings = () => strapi.plugin(PLUGIN_ID).service('settings') as SettingsService;
  const baseUrl = () => strapi.plugin(PLUGIN_ID).config<string>('apiUrl') || DEFAULT_API_URL;

  const gated = (client: PostFastClient): GatedClient => {
    let limits: Promise<Record<string, string>> | undefined;

    const assertOpen = async (endpoint: Endpoint): Promise<void> => {
      limits ??= settings().getRateLimits();
      const until = (await limits)[endpoint];
      if (until && Date.parse(until) > Date.now()) {
        const wait = new Date(until);
        throw new PostFastError(
          `PostFast's rate limit for this action is reached. Try again in ${formatWait(wait)}.`,
          {
            status: 429,
            retryAfterSeconds: Math.ceil((wait.getTime() - Date.now()) / 1000),
          }
        );
      }
    };

    const call = async <T>(endpoint: Endpoint, run: () => Promise<T>): Promise<T> => {
      await assertOpen(endpoint);
      try {
        return await run();
      } catch (error) {
        if (error instanceof PostFastError && error.status === 429) {
          const wait = new Date(Date.now() + (error.retryAfterSeconds ?? 60) * 1000);
          try {
            await settings().setRateLimit(endpoint, wait);
          } catch (storeError) {
            // The 429 itself is what the caller needs; the gate is only a courtesy.
            strapi.log.warn(
              `[postfast] Could not save the rate-limit wait: ${(storeError as Error).message}`
            );
          }
          throw new PostFastError(
            `PostFast's rate limit for this action is reached. Try again in ${formatWait(wait)}.`,
            {
              status: 429,
              retryAfterSeconds: error.retryAfterSeconds,
            }
          );
        }
        throw error;
      }
    };

    return {
      assertOpen,
      listAccounts: () => call('accounts', () => client.listAccounts()),
      listPinterestBoards: (id: string) => call('boards', () => client.listPinterestBoards(id)),
      listGbpLocations: (id: string) => call('locations', () => client.listGbpLocations(id)),
      getSignedUpload: (contentType: string) =>
        call('upload', () => client.getSignedUpload(contentType)),
      uploadToSignedUrl: client.uploadToSignedUrl,
      createPosts: (body: CreatePostsBody) => call('create', () => client.createPosts(body)),
      getPosts: (ids: string[]) => call('posts', () => client.getPosts(ids)),
    };
  };

  return {
    /** A client for the saved key. Throws a PluginError when no usable key is saved. */
    async client(): Promise<GatedClient> {
      const apiKey = await settings().getApiKey();
      if (!apiKey) {
        throw new PluginError(
          'no-api-key',
          'No PostFast API key is saved. Add one in Settings > PostFast.'
        );
      }
      return gated(createPostFastClient({ apiKey, baseUrl: baseUrl(), clientName: CLIENT_NAME }));
    },
  };
};

export default postfast;
export type PostFastService = ReturnType<typeof postfast>;
