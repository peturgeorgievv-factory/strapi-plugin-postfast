import type { Core } from '@strapi/strapi';

import { PLUGIN_ID } from './constants';
import { messageOf } from './lib/errors';
import type { SettingsService } from './services/settings';

const actions = [
  {
    section: 'settings',
    category: 'PostFast',
    displayName: 'Read',
    uid: 'settings.read',
    pluginName: PLUGIN_ID,
  },
  {
    section: 'settings',
    category: 'PostFast',
    displayName: 'Edit',
    uid: 'settings.update',
    pluginName: PLUGIN_ID,
  },
  {
    section: 'plugins',
    displayName: 'Send entries to social media again',
    uid: 'send',
    pluginName: PLUGIN_ID,
  },
];

const bootstrap = async ({ strapi }: { strapi: Core.Strapi }) => {
  await strapi.service('admin::permission').actionProvider.registerMany(actions);

  try {
    const settings = strapi.plugin(PLUGIN_ID).service('settings') as SettingsService;
    if (await settings.encryptStoredKey()) {
      strapi.log.info('[postfast] The saved PostFast API key is now encrypted.');
    }
  } catch (error) {
    // The key still works unencrypted; the next save encrypts it.
    strapi.log.warn(`[postfast] Could not encrypt the saved API key: ${messageOf(error)}`);
  }
};

export default bootstrap;
