import { version } from '../../package.json';

export const PLUGIN_ID = 'postfast';

/** Sent to PostFast as X-PostFast-Client. */
export const CLIENT_NAME = `strapi-plugin-postfast/${version}`;

export const DELIVERY_UID = 'plugin::postfast.delivery';

/** Admin permission actions registered by the plugin. */
export const ACTIONS = {
  settingsRead: 'plugin::postfast.settings.read',
  settingsUpdate: 'plugin::postfast.settings.update',
  send: 'plugin::postfast.send',
} as const;
