import * as React from 'react';

import {
  Badge,
  Box,
  Button,
  Field,
  Flex,
  LinkButton,
  Link,
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  TextInput,
  Typography,
  Loader,
} from '@strapi/design-system';
import { Layouts, Page, useFetchClient, useNotification, useRBAC } from '@strapi/strapi/admin';
import { useIntl } from 'react-intl';
import { NavLink } from 'react-router-dom';

import { PERMISSIONS } from '../../permissions';
import type {
  ApiKeyStatus,
  ConnectionCheck,
  ContentTypeSummary,
  Overview as OverviewData,
} from '../../types';
import { errorMessage, fieldErrors } from '../../utils/errors';
import { getTranslation } from '../../utils/getTranslation';

const POSTFAST_APP = 'https://app.postfa.st';

const Card = ({ children }: { children: React.ReactNode }) => (
  <Box
    background="neutral0"
    hasRadius
    shadow="filterShadow"
    paddingTop={6}
    paddingBottom={6}
    paddingLeft={7}
    paddingRight={7}
  >
    <Flex direction="column" alignItems="stretch" gap={4}>
      {children}
    </Flex>
  </Box>
);

export const Overview = () => {
  const { formatMessage } = useIntl();
  const t = (id: string, defaultMessage: string, values?: Record<string, string | number>) =>
    formatMessage({ id: getTranslation(id), defaultMessage }, values) as string;
  const { get, put, post, del } = useFetchClient();
  const { toggleNotification } = useNotification();
  const {
    allowedActions: { canUpdate },
  } = useRBAC({ update: PERMISSIONS.settingsUpdate });

  const [data, setData] = React.useState<OverviewData | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [apiKey, setApiKey] = React.useState('');
  const [keyError, setKeyError] = React.useState<string | undefined>();
  const [saving, setSaving] = React.useState(false);
  const [check, setCheck] = React.useState<ConnectionCheck | null>(null);
  const [checking, setChecking] = React.useState(false);

  const runCheck = React.useCallback(async () => {
    setChecking(true);
    try {
      const { data: result } = await post<ConnectionCheck>('/postfast/settings/check-connection');
      setCheck(result);
    } catch (error) {
      setCheck({
        ok: false,
        error: errorMessage(error, t('connection.check.failed', 'The check could not run.')),
      });
    } finally {
      setChecking(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post]);

  React.useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const { data: result } = await get<OverviewData>('/postfast/settings');
        if (!active) return;
        setData(result);
        if (result.apiKey.saved && result.apiKey.readable) await runCheck();
      } catch (error) {
        if (active)
          setLoadError(
            errorMessage(error, t('settings.loadError', 'The settings could not be loaded.'))
          );
      }
    };
    load();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [get, runCheck]);

  const setApiKeyStatus = (status: ApiKeyStatus) =>
    setData((previous) => (previous ? { ...previous, apiKey: status } : previous));

  const saveKey = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setKeyError(undefined);
    try {
      const { data: result } = await put<{ apiKey: ApiKeyStatus }>('/postfast/settings/api-key', {
        apiKey,
      });
      setApiKeyStatus(result.apiKey);
      setApiKey('');
      toggleNotification({ type: 'success', message: t('apiKey.saved', 'API key saved.') });
      await runCheck();
    } catch (error) {
      setKeyError(
        fieldErrors(error).apiKey ??
          errorMessage(error, t('apiKey.saveError', 'The key could not be saved.'))
      );
    } finally {
      setSaving(false);
    }
  };

  const removeKey = async () => {
    setSaving(true);
    try {
      const { data: result } = await del<{ apiKey: ApiKeyStatus }>('/postfast/settings/api-key');
      setApiKeyStatus(result.apiKey);
      setCheck(null);
      toggleNotification({ type: 'success', message: t('apiKey.removed', 'API key removed.') });
    } catch (error) {
      toggleNotification({
        type: 'danger',
        message: errorMessage(error, t('apiKey.removeError', 'The key could not be removed.')),
      });
    } finally {
      setSaving(false);
    }
  };

  if (loadError) return <Page.Error />;
  if (!data) return <Page.Loading />;

  const { apiKey: status, contentTypes } = data;

  return (
    <Page.Main>
      <Page.Title>{t('settings.title', 'PostFast')}</Page.Title>
      <Layouts.Header
        title={t('settings.title', 'PostFast')}
        subtitle={t(
          'settings.subtitle',
          'Send entries to your social media accounts through PostFast when you publish them.'
        )}
      />
      <Layouts.Content>
        <Flex direction="column" alignItems="stretch" gap={6}>
          <Card>
            <Typography variant="delta" tag="h2">
              {t('connection.title', 'Connection')}
            </Typography>
            <Typography textColor="neutral600">
              {t(
                'connection.prerequisite',
                'The plugin is free. It needs a PostFast account (7-day free trial, then a paid plan) and a workspace API key: in PostFast, open API in the side menu and click Generate API Key. Only workspace admins can create keys.'
              )}{' '}
              <Link href={POSTFAST_APP} isExternal>
                {t('connection.openPostFast', 'Open PostFast')}
              </Link>
            </Typography>

            <ConnectionStatus status={status} check={check} checking={checking} t={t} />

            <form onSubmit={saveKey}>
              <Flex direction="column" alignItems="stretch" gap={4}>
                {canUpdate ? (
                  <Field.Root
                    name="apiKey"
                    error={keyError}
                    hint={t(
                      'apiKey.hint',
                      'Stored on the server and never shown again after you save it.'
                    )}
                  >
                    <Field.Label>
                      {status.saved
                        ? t('apiKey.replace', 'Replace the API key')
                        : t('apiKey.label', 'API key')}
                    </Field.Label>
                    <TextInput
                      type="password"
                      autoComplete="off"
                      value={apiKey}
                      placeholder={t('apiKey.placeholder', 'Paste a PostFast workspace API key')}
                      onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                        setApiKey(event.target.value)
                      }
                    />
                    <Field.Hint />
                    <Field.Error />
                  </Field.Root>
                ) : null}
                <Flex gap={2} wrap="wrap">
                  {canUpdate ? (
                    <Button type="submit" loading={saving} disabled={!apiKey.trim()}>
                      {t('apiKey.save', 'Save key')}
                    </Button>
                  ) : null}
                  {status.saved ? (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={runCheck}
                      loading={checking}
                      disabled={!status.readable}
                    >
                      {t('connection.check', 'Check the connection')}
                    </Button>
                  ) : null}
                  {status.saved && canUpdate ? (
                    <Button
                      type="button"
                      variant="danger-light"
                      onClick={removeKey}
                      disabled={saving}
                    >
                      {t('apiKey.remove', 'Remove the key')}
                    </Button>
                  ) : null}
                </Flex>
              </Flex>
            </form>
          </Card>

          <Card>
            <Typography variant="delta" tag="h2">
              {t('contentTypes.title', 'Content types')}
            </Typography>
            <Typography textColor="neutral600">
              {t(
                'contentTypes.description',
                'Pick what PostFast gets when an entry is published: the accounts, the text and the image. Only content types with Draft & Publish can send.'
              )}
            </Typography>
            {contentTypes.length === 0 ? (
              <Typography>
                {t('contentTypes.none', 'No content type uses Draft & Publish yet.')}
              </Typography>
            ) : (
              <ContentTypesTable contentTypes={contentTypes} t={t} />
            )}
          </Card>
        </Flex>
      </Layouts.Content>
    </Page.Main>
  );
};

type T = (id: string, defaultMessage: string, values?: Record<string, string | number>) => string;

const ConnectionStatus = ({
  status,
  check,
  checking,
  t,
}: {
  status: ApiKeyStatus;
  check: ConnectionCheck | null;
  checking: boolean;
  t: T;
}) => {
  if (!status.saved) {
    return (
      <Typography fontWeight="bold">{t('connection.noKey', 'No API key saved yet.')}</Typography>
    );
  }
  if (!status.readable) {
    return (
      <Typography textColor="danger600" fontWeight="bold">
        {t(
          'connection.unreadable',
          "The saved key can't be read because Strapi's encryption key changed. Enter the key again."
        )}
      </Typography>
    );
  }
  return (
    <Flex direction="column" alignItems="flex-start" gap={2}>
      <Flex gap={2} alignItems="center">
        {checking ? (
          <Loader small>{t('connection.checking', 'Checking the connection')}</Loader>
        ) : check?.ok ? (
          <Badge variant="success">
            {t(
              'connection.connected',
              'Connected, {count, plural, one {# account} other {# accounts}}',
              { count: check.accounts }
            )}
          </Badge>
        ) : check ? (
          <Badge variant="danger">{t('connection.notConnected', 'Not connected')}</Badge>
        ) : null}
        <Typography variant="pi" textColor="neutral600">
          {status.encrypted
            ? t('apiKey.encrypted', 'The key is saved, encrypted.')
            : t('apiKey.plain', 'The key is saved.')}
        </Typography>
      </Flex>
      {check && !check.ok ? <Typography textColor="danger600">{check.error}</Typography> : null}
      {check?.ok && check.connected < check.accounts ? (
        <Typography variant="pi" textColor="neutral600">
          {t(
            'connection.disconnected',
            '{count, plural, one {# account is} other {# accounts are}} disconnected in PostFast: reconnect {count, plural, one {it} other {them}} there to post to {count, plural, one {it} other {them}}.',
            {
              count: check.accounts - check.connected,
            }
          )}
        </Typography>
      ) : null}
      {!status.encrypted ? (
        <Typography variant="pi" textColor="warning600">
          {status.canEncrypt
            ? t('apiKey.encryptOnSave', 'Save the key again to store it encrypted.')
            : t(
                'apiKey.noEncryptionKey',
                'Set an encryption key for Strapi (admin.secrets.encryptionKey, usually the ENCRYPTION_KEY variable) to store the key encrypted.'
              )}
        </Typography>
      ) : null}
    </Flex>
  );
};

const ContentTypesTable = ({ contentTypes, t }: { contentTypes: ContentTypeSummary[]; t: T }) => (
  <Table colCount={4} rowCount={contentTypes.length + 1}>
    <Thead>
      <Tr>
        <Th>
          <Typography variant="sigma">{t('contentTypes.name', 'Name')}</Typography>
        </Th>
        <Th>
          <Typography variant="sigma">{t('contentTypes.status', 'On publish')}</Typography>
        </Th>
        <Th>
          <Typography variant="sigma">{t('contentTypes.accounts', 'Accounts')}</Typography>
        </Th>
        <Th>
          <Typography variant="sigma">{t('contentTypes.action', 'Settings')}</Typography>
        </Th>
      </Tr>
    </Thead>
    <Tbody>
      {contentTypes.map((contentType) => (
        <Tr key={contentType.uid}>
          <Td>
            <Typography fontWeight="bold">{contentType.displayName}</Typography>
          </Td>
          <Td>
            {contentType.enabled && contentType.ready ? (
              <Badge variant="success">
                {contentType.mode === 'auto'
                  ? t('contentTypes.status.auto', 'Publishes automatically')
                  : t('contentTypes.status.approval', 'Held for approval')}
              </Badge>
            ) : (
              <Badge>{t('contentTypes.status.off', 'Off')}</Badge>
            )}
          </Td>
          <Td>
            <Typography>{contentType.accounts}</Typography>
          </Td>
          <Td>
            <LinkButton
              tag={NavLink}
              to={`content-types/${encodeURIComponent(contentType.uid)}`}
              variant="tertiary"
              size="S"
            >
              {contentType.ready
                ? t('contentTypes.edit', 'Edit')
                : t('contentTypes.setUp', 'Set up')}
            </LinkButton>
          </Td>
        </Tr>
      ))}
    </Tbody>
  </Table>
);
