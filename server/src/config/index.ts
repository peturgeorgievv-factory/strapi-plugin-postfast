import { DEFAULT_API_URL } from '../lib/postfast-client';

export type PluginConfig = {
  /** PostFast's API. Change it only to test against a mock server. */
  apiUrl: string;
};

export default {
  default: { apiUrl: DEFAULT_API_URL } satisfies PluginConfig,
  validator(config: Partial<PluginConfig>) {
    if (config.apiUrl === undefined) return;
    let url: URL;
    try {
      url = new URL(config.apiUrl);
    } catch {
      throw new Error('postfast: apiUrl must be a web address, e.g. https://api.postfa.st');
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new Error(
        'postfast: apiUrl must start with https:// (or http:// for a local mock server)'
      );
    }
  },
};
