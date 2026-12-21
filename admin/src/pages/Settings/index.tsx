import { Page } from '@strapi/strapi/admin';
import { Route, Routes } from 'react-router-dom';

import { PERMISSIONS } from '../../permissions';
import { ContentTypeSettings } from './ContentTypeSettings';
import { Overview } from './Overview';

const SettingsPage = () => (
  <Page.Protect permissions={PERMISSIONS.settingsRead}>
    <Routes>
      <Route index element={<Overview />} />
      <Route path="content-types/:uid" element={<ContentTypeSettings />} />
      <Route path="*" element={<Page.Error />} />
    </Routes>
  </Page.Protect>
);

export default SettingsPage;
