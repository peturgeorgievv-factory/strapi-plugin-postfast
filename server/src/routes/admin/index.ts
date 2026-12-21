import { ACTIONS } from '../../constants';

const can = (...actions: string[]) =>
  actions.length
    ? ['admin::isAuthenticatedAdmin', { name: 'admin::hasPermissions', config: { actions } }]
    : ['admin::isAuthenticatedAdmin'];

/** Admin API routes, served under /postfast. Each one needs a signed-in admin. */
export default () => ({
  type: 'admin',
  routes: [
    {
      method: 'GET',
      path: '/settings',
      handler: 'settings.getOverview',
      config: { policies: can(ACTIONS.settingsRead) },
    },
    {
      method: 'PUT',
      path: '/settings/api-key',
      handler: 'settings.saveApiKey',
      config: { policies: can(ACTIONS.settingsUpdate) },
    },
    {
      method: 'DELETE',
      path: '/settings/api-key',
      handler: 'settings.deleteApiKey',
      config: { policies: can(ACTIONS.settingsUpdate) },
    },
    {
      method: 'POST',
      path: '/settings/check-connection',
      handler: 'settings.checkConnection',
      config: { policies: can(ACTIONS.settingsRead) },
    },
    {
      method: 'GET',
      path: '/accounts',
      handler: 'settings.listAccounts',
      config: { policies: can(ACTIONS.settingsRead) },
    },
    {
      method: 'GET',
      path: '/accounts/:id/pinterest-boards',
      handler: 'settings.listPinterestBoards',
      config: { policies: can(ACTIONS.settingsRead) },
    },
    {
      method: 'GET',
      path: '/accounts/:id/gbp-locations',
      handler: 'settings.listGbpLocations',
      config: { policies: can(ACTIONS.settingsRead) },
    },
    {
      method: 'GET',
      path: '/content-types/:uid',
      handler: 'settings.getContentType',
      config: { policies: can(ACTIONS.settingsRead) },
    },
    {
      method: 'PUT',
      path: '/content-types/:uid',
      handler: 'settings.saveContentType',
      config: { policies: can(ACTIONS.settingsUpdate) },
    },
    // The entry routes also check read access to the entry in the Content Manager.
    {
      method: 'GET',
      path: '/entries/:uid/:documentId',
      handler: 'entries.find',
      config: { policies: can() },
    },
    {
      method: 'POST',
      path: '/entries/:uid/:documentId/send',
      handler: 'entries.send',
      config: { policies: can(ACTIONS.send) },
    },
  ],
});
