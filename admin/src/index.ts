import type { StrapiApp } from '@strapi/strapi/admin';

import { EntryPanel } from './components/EntryPanel';
import { Initializer } from './components/Initializer';
import { PERMISSIONS } from './permissions';
import { PLUGIN_ID } from './pluginId';
import { getTranslation } from './utils/getTranslation';

type ContentManagerApis = {
  addEditViewSidePanel: (panels: unknown[]) => void;
};

export default {
  register(app: StrapiApp) {
    app.registerPlugin({
      id: PLUGIN_ID,
      initializer: Initializer,
      isReady: false,
      name: 'PostFast',
    });
  },

  bootstrap(app: StrapiApp) {
    app.addSettingsLink('global', {
      id: PLUGIN_ID,
      intlLabel: { id: getTranslation('settings.link'), defaultMessage: 'PostFast' },
      to: PLUGIN_ID,
      Component: () => import('./pages/Settings'),
      permissions: PERMISSIONS.settingsRead,
    });

    const contentManager = app.getPlugin('content-manager') as unknown as {
      apis?: ContentManagerApis;
    };
    contentManager.apis?.addEditViewSidePanel([EntryPanel]);
  },

  async registerTrads({ locales }: { locales: string[] }) {
    return Promise.all(
      locales.map(async (locale) => {
        try {
          const { default: data } = (await import(`./translations/${locale}.json`)) as {
            default: Record<string, string>;
          };
          return {
            data: Object.fromEntries(
              Object.entries(data).map(([key, value]) => [getTranslation(key), value])
            ),
            locale,
          };
        } catch {
          return { data: {}, locale };
        }
      })
    );
  },
};
