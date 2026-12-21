import * as React from 'react';

import {
  Badge,
  Box,
  Button,
  Checkbox,
  Field,
  Flex,
  Grid,
  Link,
  Loader,
  MultiSelect,
  MultiSelectOption,
  NumberInput,
  Radio,
  SingleSelect,
  SingleSelectOption,
  Textarea,
  TextInput,
  Toggle,
  Typography,
} from '@strapi/design-system';
import { ArrowLeft } from '@strapi/icons';
import { Layouts, Page, useFetchClient, useNotification, useRBAC } from '@strapi/strapi/admin';
import { useIntl } from 'react-intl';
import { NavLink, useParams } from 'react-router-dom';

import { PERMISSIONS } from '../../permissions';
import type { Account, AccountTarget, ContentTypeConfig, ContentTypeDetails } from '../../types';
import { errorMessage, fieldErrors } from '../../utils/errors';
import { getTranslation } from '../../utils/getTranslation';
import { accountName, platformName } from '../../utils/platforms';

type Option = { value: string; label: string };
type Choices = Option[] | 'loading' | { error: string };

const NEEDS_CHOICE: Record<string, 'boards' | 'locations'> = {
  PINTEREST: 'boards',
  GOOGLE_BUSINESS_PROFILE: 'locations',
};

const Section = ({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) => (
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
      <Flex direction="column" alignItems="stretch" gap={1}>
        <Typography variant="delta" tag="h2">
          {title}
        </Typography>
        {description ? <Typography textColor="neutral600">{description}</Typography> : null}
      </Flex>
      {children}
    </Flex>
  </Box>
);

export const ContentTypeSettings = () => {
  const { uid = '' } = useParams<{ uid: string }>();
  const { formatMessage } = useIntl();
  const t = (id: string, defaultMessage: string, values?: Record<string, string | number>) =>
    formatMessage({ id: getTranslation(id), defaultMessage }, values) as string;
  const { get, put } = useFetchClient();
  const { toggleNotification } = useNotification();
  const {
    allowedActions: { canUpdate },
  } = useRBAC({ update: PERMISSIONS.settingsUpdate });

  const [details, setDetails] = React.useState<ContentTypeDetails | null>(null);
  const [config, setConfig] = React.useState<ContentTypeConfig | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [accounts, setAccounts] = React.useState<Account[] | null>(null);
  const [accountsError, setAccountsError] = React.useState<string | null>(null);
  const [choices, setChoices] = React.useState<Record<string, Choices>>({});
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const { data } = await get<ContentTypeDetails>(
          `/postfast/content-types/${encodeURIComponent(uid)}`
        );
        if (!active) return;
        setDetails(data);
        setConfig(data.config);
      } catch (error) {
        if (active)
          setLoadError(
            errorMessage(
              error,
              t('contentType.loadError', 'This content type could not be loaded.')
            )
          );
      }
      try {
        const { data } = await get<{ accounts: Account[] }>('/postfast/accounts');
        if (active) setAccounts(data.accounts);
      } catch (error) {
        if (active)
          setAccountsError(
            errorMessage(
              error,
              t('accounts.loadError', 'The accounts could not be loaded from PostFast.')
            )
          );
      }
    };
    load();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [get, uid]);

  const loadChoices = React.useCallback(
    async (account: Account) => {
      const kind = NEEDS_CHOICE[account.platform];
      if (!kind) return;
      setChoices((previous) => ({ ...previous, [account.id]: 'loading' }));
      try {
        if (kind === 'boards') {
          const { data } = await get<{ boards: Array<{ boardId: string; name: string }> }>(
            `/postfast/accounts/${account.id}/pinterest-boards`
          );
          setChoices((previous) => ({
            ...previous,
            [account.id]: data.boards.map((board) => ({ value: board.boardId, label: board.name })),
          }));
        } else {
          const { data } = await get<{
            locations: Array<{ locationId: string; title: string; address: string | null }>;
          }>(`/postfast/accounts/${account.id}/gbp-locations`);
          setChoices((previous) => ({
            ...previous,
            [account.id]: data.locations.map((location) => ({
              value: location.locationId,
              label: location.address ? `${location.title} (${location.address})` : location.title,
            })),
          }));
        }
      } catch (error) {
        setChoices((previous) => ({
          ...previous,
          [account.id]: {
            error: errorMessage(
              error,
              t('accounts.choicesError', 'Could not load the choices from PostFast.')
            ),
          },
        }));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [get]
  );

  // Load the boards and locations of accounts that are already selected.
  React.useEffect(() => {
    if (!accounts || !config) return;
    for (const target of config.accounts) {
      const account = accounts.find((item) => item.id === target.id);
      if (account && NEEDS_CHOICE[account.platform] && choices[account.id] === undefined)
        loadChoices(account);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts, config?.accounts, loadChoices]);

  if (loadError) {
    return (
      <Page.Main>
        <Layouts.Header
          title={t('contentType.title', 'Content type')}
          navigationAction={<BackLink t={t} />}
        />
        <Layouts.Content>
          <Typography textColor="danger600">{loadError}</Typography>
        </Layouts.Content>
      </Page.Main>
    );
  }
  if (!details || !config) return <Page.Loading />;

  const update = (patch: Partial<ContentTypeConfig>) =>
    setConfig((previous) => (previous ? { ...previous, ...patch } : previous));
  const isSelected = (id: string) => config.accounts.some((target) => target.id === id);
  const toggleAccount = (account: Account, selected: boolean) => {
    if (selected) {
      update({ accounts: [...config.accounts, { id: account.id }] });
      if (NEEDS_CHOICE[account.platform] && choices[account.id] === undefined) loadChoices(account);
    } else {
      update({ accounts: config.accounts.filter((target) => target.id !== account.id) });
    }
  };
  const setTarget = (id: string, patch: Partial<AccountTarget>) =>
    update({
      accounts: config.accounts.map((target) =>
        target.id === id ? { ...target, ...patch } : target
      ),
    });

  const save = async () => {
    setSaving(true);
    setErrors({});
    try {
      const { data } = await put<{ config: ContentTypeConfig }>(
        `/postfast/content-types/${encodeURIComponent(uid)}`,
        { config }
      );
      setConfig(data.config);
      toggleNotification({ type: 'success', message: t('contentType.saved', 'Saved.') });
    } catch (error) {
      setErrors(fieldErrors(error));
      toggleNotification({
        type: 'danger',
        message: errorMessage(
          error,
          t('contentType.saveError', 'The settings could not be saved.')
        ),
      });
    } finally {
      setSaving(false);
    }
  };

  const { contentType, locales } = details;
  const unknownTargets = accounts
    ? config.accounts.filter((target) => !accounts.some((account) => account.id === target.id))
    : [];
  const fieldList = [...contentType.templateFields, 'url', 'locale', 'documentId']
    .map((field) => `{${field}}`)
    .join(', ');

  return (
    <Page.Main>
      <Page.Title>{`${contentType.displayName} · PostFast`}</Page.Title>
      <Layouts.Header
        navigationAction={<BackLink t={t} />}
        title={contentType.displayName}
        subtitle={t(
          'contentType.subtitle',
          'What PostFast gets when an entry of this content type is published.'
        )}
        primaryAction={
          canUpdate ? (
            <Button onClick={save} loading={saving}>
              {t('contentType.save', 'Save')}
            </Button>
          ) : undefined
        }
      />
      <Layouts.Content>
        <Flex direction="column" alignItems="stretch" gap={6}>
          <Section title={t('send.title', 'Sending')}>
            <Grid.Root gap={4}>
              <Grid.Item col={6} s={12} direction="column" alignItems="stretch">
                <Field.Root
                  name="enabled"
                  error={errors.enabled}
                  hint={t(
                    'send.hint',
                    'When on, publishing an entry creates its posts in PostFast. Publishing never waits for PostFast or fails because of it.'
                  )}
                >
                  <Field.Label>
                    {t('send.label', 'Send to PostFast when an entry is published')}
                  </Field.Label>
                  <Toggle
                    onLabel={t('toggle.on', 'On')}
                    offLabel={t('toggle.off', 'Off')}
                    checked={config.enabled}
                    disabled={!canUpdate}
                    onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                      update({ enabled: event.target.checked })
                    }
                  />
                  <Field.Hint />
                  <Field.Error />
                </Field.Root>
              </Grid.Item>
              <Grid.Item col={6} s={12} direction="column" alignItems="stretch">
                <Field.Root
                  name="delayMinutes"
                  error={errors.delayMinutes}
                  hint={t(
                    'delay.hint',
                    'PostFast has no instant publish: posts are scheduled this many minutes after the entry is published.'
                  )}
                >
                  <Field.Label>{t('delay.label', 'Minutes after publishing')}</Field.Label>
                  <NumberInput
                    value={config.delayMinutes}
                    disabled={!canUpdate}
                    onValueChange={(value: number | undefined) =>
                      update({ delayMinutes: value ?? 0 })
                    }
                  />
                  <Field.Hint />
                  <Field.Error />
                </Field.Root>
              </Grid.Item>
            </Grid.Root>

            <Field.Root name="mode" error={errors.mode} required>
              <Field.Label>{t('mode.label', 'How posts go out')}</Field.Label>
              <Radio.Group
                value={config.mode ?? ''}
                onValueChange={(value: string) =>
                  update({ mode: value as ContentTypeConfig['mode'] })
                }
                disabled={!canUpdate}
                aria-label={t('mode.label', 'How posts go out')}
              >
                <Radio.Item value="approval">
                  {t(
                    'mode.approval',
                    'Hold for approval in PostFast: nothing goes out until someone approves the posts in PostFast.'
                  )}
                </Radio.Item>
                <Radio.Item value="auto">
                  {t(
                    'mode.auto',
                    'Publish automatically: the posts are approved and go out on their own at the scheduled time.'
                  )}
                </Radio.Item>
              </Radio.Group>
              <Field.Error />
            </Field.Root>

            <Field.Root name="trigger" error={errors.trigger}>
              <Field.Label>{t('trigger.label', 'Which publishes send')}</Field.Label>
              <Radio.Group
                value={config.trigger}
                onValueChange={(value: string) =>
                  update({ trigger: value as ContentTypeConfig['trigger'] })
                }
                disabled={!canUpdate}
                aria-label={t('trigger.label', 'Which publishes send')}
              >
                <Radio.Item value="first">
                  {t('trigger.first', 'Only the first publish of an entry')}
                </Radio.Item>
                <Radio.Item value="every">
                  {t('trigger.every', 'Every publish, including updates')}
                </Radio.Item>
              </Radio.Group>
              <Field.Error />
            </Field.Root>

            {locales ? (
              <Field.Root
                name="locales"
                error={errors.locales}
                hint={t('locales.hint', 'Leave empty to send every locale.')}
              >
                <Field.Label>{t('locales.label', 'Locales that send')}</Field.Label>
                <MultiSelect
                  value={config.locales}
                  withTags
                  disabled={!canUpdate}
                  placeholder={t('locales.all', 'All locales')}
                  onChange={(value: string[]) => update({ locales: value })}
                >
                  {locales.map((locale) => (
                    <MultiSelectOption key={locale.code} value={locale.code}>
                      {`${locale.name} (${locale.code})`}
                    </MultiSelectOption>
                  ))}
                </MultiSelect>
                <Field.Hint />
                <Field.Error />
              </Field.Root>
            ) : null}
          </Section>

          <Section
            title={t('accounts.title', 'Accounts')}
            description={t(
              'accounts.description',
              'Each published entry becomes one post per account. Only connected accounts can be picked.'
            )}
          >
            {errors.accounts ? (
              <Typography textColor="danger600">{errors.accounts}</Typography>
            ) : null}
            {accountsError ? (
              <Typography textColor="danger600">{accountsError}</Typography>
            ) : !accounts ? (
              <Loader small>{t('accounts.loading', 'Loading the accounts')}</Loader>
            ) : accounts.length === 0 ? (
              <Typography>
                {t('accounts.none', 'This PostFast workspace has no connected accounts yet.')}{' '}
                <Link href="https://app.postfa.st" isExternal>
                  {t('connection.openPostFast', 'Open PostFast')}
                </Link>
              </Typography>
            ) : (
              <Flex direction="column" alignItems="stretch" gap={3}>
                {accounts.map((account) => {
                  const connected = account.connectionStatus === 'CONNECTED';
                  const selected = isSelected(account.id);
                  const target = config.accounts.find((item) => item.id === account.id);
                  const kind = NEEDS_CHOICE[account.platform];
                  return (
                    <Flex key={account.id} direction="column" alignItems="stretch" gap={2}>
                      <Flex gap={2} alignItems="center">
                        <Checkbox
                          checked={selected}
                          disabled={!canUpdate || (!connected && !selected)}
                          onCheckedChange={(checked: boolean | 'indeterminate') =>
                            toggleAccount(account, checked === true)
                          }
                        >
                          {`${accountName(account)} · ${platformName(account.platform)}`}
                        </Checkbox>
                        {!connected ? (
                          <Badge variant="danger">
                            {account.disabledReason
                              ? t('accounts.disconnectedReason', 'Disconnected: {reason}', {
                                  reason: account.disabledReason,
                                })
                              : t('accounts.disconnected', 'Disconnected')}
                          </Badge>
                        ) : null}
                      </Flex>
                      {selected && kind ? (
                        <Box paddingLeft={6}>
                          <ChoiceSelect
                            label={
                              kind === 'boards'
                                ? t('accounts.board', 'Pinterest board')
                                : t('accounts.location', 'Business location')
                            }
                            choices={choices[account.id]}
                            value={
                              (kind === 'boards'
                                ? target?.pinterestBoardId
                                : target?.gbpLocationId) ?? ''
                            }
                            disabled={!canUpdate}
                            onChange={(value) =>
                              setTarget(
                                account.id,
                                kind === 'boards'
                                  ? { pinterestBoardId: value }
                                  : { gbpLocationId: value }
                              )
                            }
                            t={t}
                          />
                        </Box>
                      ) : null}
                    </Flex>
                  );
                })}
                {unknownTargets.map((target) => (
                  <Flex key={target.id} gap={2} alignItems="center">
                    <Checkbox
                      checked
                      disabled={!canUpdate}
                      onCheckedChange={() =>
                        update({
                          accounts: config.accounts.filter((item) => item.id !== target.id),
                        })
                      }
                    >
                      {t('accounts.removed', 'An account that is no longer in PostFast')}
                    </Checkbox>
                    <Badge variant="warning">{t('accounts.removedBadge', 'Removed')}</Badge>
                  </Flex>
                ))}
              </Flex>
            )}
          </Section>

          <Section
            title={t('content.title', 'Post')}
            description={t(
              'content.description',
              'Fields go in braces. Each network decides what it accepts (length, links, media): PostFast shows its own message when it refuses a post.'
            )}
          >
            <Field.Root
              name="textTemplate"
              error={errors.textTemplate}
              hint={t('text.hint', 'Fields you can use: {fields}', { fields: fieldList })}
            >
              <Field.Label>{t('text.label', 'Post text')}</Field.Label>
              <Textarea
                value={config.textTemplate}
                disabled={!canUpdate}
                onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) =>
                  update({ textTemplate: event.target.value })
                }
              />
              <Field.Hint />
              <Field.Error />
            </Field.Root>

            <Field.Root
              name="urlTemplate"
              error={errors.urlTemplate}
              hint={t(
                'url.hint',
                'The address of the entry on your site, for {url}. For example https://example.com/blog/{slug}',
                { url: '{url}', slug: '{slug}' }
              )}
            >
              <Field.Label>{t('url.label', 'Public URL')}</Field.Label>
              <TextInput
                value={config.urlTemplate}
                disabled={!canUpdate}
                placeholder="https://example.com/blog/{slug}"
                onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                  update({ urlTemplate: event.target.value })
                }
              />
              <Field.Hint />
              <Field.Error />
            </Field.Root>

            <Field.Root
              name="mediaField"
              error={errors.mediaField}
              hint={t('media.hint', 'The first image or video of this field goes with every post.')}
            >
              <Field.Label>{t('media.label', 'Media field')}</Field.Label>
              <SingleSelect
                value={config.mediaField ?? ''}
                disabled={!canUpdate}
                onChange={(value: string | number) =>
                  update({ mediaField: value ? String(value) : null })
                }
              >
                <SingleSelectOption value="">{t('media.none', 'No media')}</SingleSelectOption>
                {contentType.mediaFields.map((field) => (
                  <SingleSelectOption key={field} value={field}>
                    {field}
                  </SingleSelectOption>
                ))}
              </SingleSelect>
              <Field.Hint />
              <Field.Error />
            </Field.Root>
          </Section>
        </Flex>
      </Layouts.Content>
    </Page.Main>
  );
};

type T = (id: string, defaultMessage: string, values?: Record<string, string | number>) => string;

const BackLink = ({ t }: { t: T }) => (
  <Link tag={NavLink} to=".." startIcon={<ArrowLeft />}>
    {t('back', 'Back')}
  </Link>
);

const ChoiceSelect = ({
  label,
  choices,
  value,
  disabled,
  onChange,
  t,
}: {
  label: string;
  choices: Choices | undefined;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  t: T;
}) => {
  if (choices === undefined || choices === 'loading') return <Loader small>{label}</Loader>;
  if (!Array.isArray(choices))
    return <Typography textColor="danger600">{choices.error}</Typography>;
  if (choices.length === 0) {
    return (
      <Typography textColor="warning600">
        {t('accounts.noChoices', 'Nothing to pick: add one in PostFast first.')}
      </Typography>
    );
  }
  return (
    <Field.Root name={label} required>
      <Field.Label>{label}</Field.Label>
      <SingleSelect
        value={value}
        disabled={disabled}
        placeholder={t('accounts.pick', 'Pick one')}
        onChange={(next: string | number) => onChange(String(next))}
      >
        {choices.map((choice) => (
          <SingleSelectOption key={choice.value} value={choice.value}>
            {choice.label}
          </SingleSelectOption>
        ))}
      </SingleSelect>
    </Field.Root>
  );
};
