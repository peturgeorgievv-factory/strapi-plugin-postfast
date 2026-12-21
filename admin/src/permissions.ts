const permission = (action: string) => [{ action, subject: null }];

export const PERMISSIONS = {
  settingsRead: permission('plugin::postfast.settings.read'),
  settingsUpdate: permission('plugin::postfast.settings.update'),
  send: permission('plugin::postfast.send'),
};
