import type { Core } from '@strapi/strapi';

import { PLUGIN_ID } from '../constants';
import type { ContentTypeConfig } from '../lib/config';
import { PluginError } from '../lib/errors';

type StoredApiKey = { value: string; encrypted: boolean; savedAt: string };

type Encryption = {
  encrypt: (value: string) => string | null;
  decrypt: (value: string) => string | null;
};

const KEYS = {
  apiKey: 'api-key',
  rateLimits: 'rate-limits',
  contentType: (uid: string) => `content-type:${uid}`,
};

export type ApiKeyStatus = {
  saved: boolean;
  encrypted: boolean;
  /** False when a saved encrypted key can no longer be decrypted. */
  readable: boolean;
  /** True when Strapi can encrypt the key (admin.secrets.encryptionKey is set). */
  canEncrypt: boolean;
  savedAt: string | null;
};

/**
 * The plugin's settings, kept in Strapi's plugin store (the database). The PostFast API key is
 * encrypted with Strapi's own encryption service when the app has an encryption key, and it
 * never leaves the server.
 */
const settings = ({ strapi }: { strapi: Core.Strapi }) => {
  const store = () => strapi.store({ type: 'plugin', name: PLUGIN_ID });

  // Strapi encrypts API tokens with admin.secrets.encryptionKey (5.x); older apps have no key.
  const encryption = (): Encryption | null => {
    if (!strapi.config.get('admin.secrets.encryptionKey')) return null;
    try {
      const service = strapi.service('admin::encryption') as Partial<Encryption> | undefined;
      return typeof service?.encrypt === 'function' && typeof service?.decrypt === 'function'
        ? (service as Encryption)
        : null;
    } catch {
      return null;
    }
  };

  const readStoredKey = async (): Promise<StoredApiKey | null> => {
    const stored = (await store().get({ key: KEYS.apiKey })) as StoredApiKey | null;
    return stored && typeof stored.value === 'string' && stored.value ? stored : null;
  };

  const decrypt = (stored: StoredApiKey): string | null =>
    stored.encrypted ? (encryption()?.decrypt(stored.value) ?? null) : stored.value;

  return {
    async getApiKeyStatus(): Promise<ApiKeyStatus> {
      const stored = await readStoredKey();
      return {
        saved: Boolean(stored),
        encrypted: Boolean(stored?.encrypted),
        readable: stored ? decrypt(stored) !== null : false,
        canEncrypt: encryption() !== null,
        savedAt: stored?.savedAt ?? null,
      };
    },

    /** The saved key, or null when there is none. Throws when it can't be decrypted. */
    async getApiKey(): Promise<string | null> {
      const stored = await readStoredKey();
      if (!stored) return null;
      const value = decrypt(stored);
      if (!value) {
        throw new PluginError(
          'api-key-unreadable',
          "The saved PostFast API key can't be read because Strapi's encryption key changed. Enter the key again in Settings > PostFast."
        );
      }
      return value;
    },

    async setApiKey(apiKey: string): Promise<void> {
      const encrypted = encryption()?.encrypt(apiKey) ?? null;
      const value: StoredApiKey = encrypted
        ? { value: encrypted, encrypted: true, savedAt: new Date().toISOString() }
        : { value: apiKey, encrypted: false, savedAt: new Date().toISOString() };
      await store().set({ key: KEYS.apiKey, value });
    },

    async deleteApiKey(): Promise<void> {
      await store().delete({ key: KEYS.apiKey });
    },

    /** Encrypts a key saved before the app had an encryption key. Returns true when it did. */
    async encryptStoredKey(): Promise<boolean> {
      const stored = await readStoredKey();
      const cipher = encryption();
      if (!stored || stored.encrypted || !cipher) return false;
      const encrypted = cipher.encrypt(stored.value);
      if (!encrypted) return false;
      await store().set({
        key: KEYS.apiKey,
        value: { ...stored, value: encrypted, encrypted: true },
      });
      return true;
    },

    async getContentTypeConfig(uid: string): Promise<Partial<ContentTypeConfig> | null> {
      const stored = await store().get({ key: KEYS.contentType(uid) });
      return stored && typeof stored === 'object' ? (stored as Partial<ContentTypeConfig>) : null;
    },

    async setContentTypeConfig(uid: string, config: ContentTypeConfig): Promise<void> {
      await store().set({ key: KEYS.contentType(uid), value: config });
    },

    /** Endpoints PostFast rate-limited, with the time each one opens again. */
    async getRateLimits(): Promise<Record<string, string>> {
      const stored = await store().get({ key: KEYS.rateLimits });
      return stored && typeof stored === 'object' ? (stored as Record<string, string>) : {};
    },

    async setRateLimit(endpoint: string, until: Date): Promise<void> {
      const limits = await this.getRateLimits();
      const now = Date.now();
      const open = Object.fromEntries(
        Object.entries(limits).filter(([, time]) => Date.parse(time) > now)
      );
      await store().set({
        key: KEYS.rateLimits,
        value: { ...open, [endpoint]: until.toISOString() },
      });
    },
  };
};

export default settings;
export type SettingsService = ReturnType<typeof settings>;
