import * as React from 'react';

import {
  Badge,
  Box,
  Button,
  Dialog,
  Flex,
  Link,
  TextButton,
  Typography,
} from '@strapi/design-system';
import { Information } from '@strapi/icons';
import { ConfirmDialog, useFetchClient, useNotification } from '@strapi/strapi/admin';
import { useIntl } from 'react-intl';

import type { Delivery, DeliveryPost, EntryStatus } from '../types';
import { errorMessage } from '../utils/errors';
import { getTranslation } from '../utils/getTranslation';
import { platformName } from '../utils/platforms';

const POSTFAST_APP = 'https://app.postfa.st';
/** While a send is running, or just after a publish, the panel asks again this often. */
const POLL_MS = 2500;
const MAX_POLLS = 24;
/** A send starts right after the publish commits: watch for it this long. */
const WATCH_AFTER_PUBLISH_MS = 15_000;

type T = (id: string, defaultMessage: string, values?: Record<string, string | number>) => string;

type PanelProps = {
  model: string;
  documentId?: string;
  document?: {
    locale?: string | null;
    publishedAt?: string | null;
    updatedAt?: string | null;
  } | null;
};

const useT = (): { t: T; formatDate: (value: string) => string } => {
  const { formatMessage, formatDate } = useIntl();
  return {
    t: (id, defaultMessage, values) =>
      formatMessage({ id: getTranslation(id), defaultMessage }, values) as string,
    formatDate: (value) => formatDate(value, { dateStyle: 'medium', timeStyle: 'short' }),
  };
};

const randomId = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
        const random = (Math.random() * 16) | 0;
        return (char === 'x' ? random : (random & 0x3) | 0x8).toString(16);
      });

/**
 * The entry's "Social posts" panel in the Content Manager edit view: what was sent to PostFast,
 * where, and each post's state. It stays hidden for content types the plugin doesn't send.
 */
export const EntryPanel = ({ model, documentId, document }: PanelProps) => {
  const { t } = useT();
  const { get } = useFetchClient();
  const [status, setStatus] = React.useState<EntryStatus | null>(null);
  const [polls, setPolls] = React.useState(0);
  const [watchUntil, setWatchUntil] = React.useState(0);
  const publishedAt = document?.publishedAt ?? null;
  const lastPublishedAt = React.useRef(publishedAt);
  const locale = document?.locale ?? '';

  const load = React.useCallback(async () => {
    if (!documentId) return;
    try {
      const { data } = await get<EntryStatus>(
        `/postfast/entries/${encodeURIComponent(model)}/${encodeURIComponent(documentId)}`,
        {
          params: locale ? { locale } : {},
        }
      );
      setStatus(data);
    } catch {
      // No access or no such entry: the panel stays hidden.
      setStatus(null);
    }
  }, [get, model, documentId, locale]);

  // A new publishedAt means the entry was just published: its send starts after the commit.
  React.useEffect(() => {
    if (publishedAt && publishedAt !== lastPublishedAt.current)
      setWatchUntil(Date.now() + WATCH_AFTER_PUBLISH_MS);
    lastPublishedAt.current = publishedAt;
    setPolls(0);
    load();
  }, [load, publishedAt, document?.updatedAt]);

  const sending = Boolean(status?.deliveries.some((delivery) => delivery.state === 'sending'));
  const watching = watchUntil > Date.now();
  React.useEffect(() => {
    if ((!sending && !watching) || polls >= MAX_POLLS) return;
    const timer = setTimeout(() => {
      setPolls((count) => count + 1);
      load();
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [sending, watching, polls, load]);

  if (!documentId || !status) return null;
  if (!status.configured && status.deliveries.length === 0) return null;

  return {
    title: t('panel.title', 'Social posts'),
    content: (
      <PanelContent
        status={status}
        model={model}
        documentId={documentId}
        locale={locale}
        onChange={load}
      />
    ),
  };
};

const STATE_BADGES: Record<
  Delivery['state'],
  'success' | 'warning' | 'danger' | 'secondary' | 'neutral'
> = {
  sending: 'secondary',
  sent: 'success',
  partial: 'warning',
  failed: 'danger',
  interrupted: 'warning',
};

const PanelContent = ({
  status,
  model,
  documentId,
  locale,
  onChange,
}: {
  status: EntryStatus;
  model: string;
  documentId: string;
  locale: string;
  onChange: () => Promise<void>;
}) => {
  const { t } = useT();
  const { post } = useFetchClient();
  const { toggleNotification } = useNotification();
  const [confirming, setConfirming] = React.useState(false);
  const [showAll, setShowAll] = React.useState(false);

  const send = async () => {
    try {
      await post(
        `/postfast/entries/${encodeURIComponent(model)}/${encodeURIComponent(documentId)}/send`,
        {
          locale: locale || undefined,
          requestId: randomId(),
        }
      );
      toggleNotification({ type: 'success', message: t('panel.sent', 'Sent to PostFast.') });
    } catch (error) {
      toggleNotification({
        type: 'danger',
        message: errorMessage(error, t('panel.sendError', 'The entry could not be sent.')),
      });
    } finally {
      setConfirming(false);
      await onChange();
    }
  };

  const deliveries = showAll ? status.deliveries : status.deliveries.slice(0, 3);

  return (
    <Flex direction="column" alignItems="stretch" gap={4} width="100%">
      {status.deliveries.length === 0 ? (
        <Typography variant="pi" textColor="neutral600">
          {status.autoSend
            ? status.mode === 'auto'
              ? t(
                  'panel.willPublish',
                  'Publishing this entry schedules a post for {count, plural, one {# account} other {# accounts}} in PostFast.',
                  { count: status.accounts }
                )
              : t(
                  'panel.willHold',
                  'Publishing this entry creates a post for {count, plural, one {# account} other {# accounts}} in PostFast, held for approval.',
                  { count: status.accounts }
                )
            : t('panel.manualOnly', 'Sending on publish is off for this content type.')}
        </Typography>
      ) : null}

      {status.statusError ? (
        <Typography variant="pi" textColor="danger600">
          {t('panel.statusError', 'Could not read the latest state from PostFast: {error}', {
            error: status.statusError,
          })}
        </Typography>
      ) : null}

      {deliveries.map((delivery) => (
        <DeliveryView key={delivery.id} delivery={delivery} />
      ))}
      {status.deliveries.length > 3 && !showAll ? (
        <TextButton onClick={() => setShowAll(true)}>
          {t('panel.showAll', 'Show all sends')}
        </TextButton>
      ) : null}

      <Flex direction="column" alignItems="stretch" gap={2}>
        {status.canSend ? (
          <Dialog.Root open={confirming} onOpenChange={setConfirming}>
            <Dialog.Trigger>
              <Button variant="secondary" fullWidth>
                {status.deliveries.length
                  ? t('panel.sendAgain', 'Send to social again')
                  : t('panel.send', 'Send to social')}
              </Button>
            </Dialog.Trigger>
            <ConfirmDialog
              title={t('panel.confirmTitle', 'Send to social?')}
              icon={<Information />}
              variant="default"
              onConfirm={send}
            >
              {t(
                'panel.confirmBody',
                'PostFast gets new posts for {count, plural, one {# account} other {# accounts}}, from the published version of this entry.',
                {
                  count: status.accounts,
                }
              )}
            </ConfirmDialog>
          </Dialog.Root>
        ) : null}
        <Link href={POSTFAST_APP} isExternal>
          {t('panel.openPostFast', 'Open PostFast')}
        </Link>
      </Flex>
    </Flex>
  );
};

const DeliveryView = ({ delivery }: { delivery: Delivery }) => {
  const { t, formatDate } = useT();
  const [showText, setShowText] = React.useState(false);
  const stateLabels: Record<Delivery['state'], string> = {
    sending: t('delivery.sending', 'Sending'),
    sent: t('delivery.sent', 'Sent'),
    partial: t('delivery.partial', 'Partly sent'),
    failed: t('delivery.failed', 'Not sent'),
    interrupted: t('delivery.interrupted', 'Interrupted'),
  };

  return (
    <Box padding={3} hasRadius borderColor="neutral200" background="neutral100">
      <Flex direction="column" alignItems="stretch" gap={2}>
        <Flex direction="column" alignItems="flex-start" gap={1}>
          <Badge variant={STATE_BADGES[delivery.state]}>{stateLabels[delivery.state]}</Badge>
          <Typography variant="pi" textColor="neutral600">
            {delivery.source === 'manual'
              ? t('delivery.manual', 'Sent by hand, {date}', {
                  date: formatDate(delivery.createdAt),
                })
              : t('delivery.onPublish', 'On publish, {date}', {
                  date: formatDate(delivery.createdAt),
                })}
          </Typography>
        </Flex>

        {delivery.state === 'interrupted' ? (
          <Typography variant="pi" textColor="warning600">
            {t(
              'delivery.interruptedHelp',
              'The server stopped during this send. Check PostFast before you send again.'
            )}
          </Typography>
        ) : null}
        {delivery.error ? (
          <Typography variant="pi" textColor="danger600">
            {delivery.error}
          </Typography>
        ) : null}

        {delivery.posts.length ? (
          <Flex direction="column" alignItems="stretch" gap={3} paddingTop={1}>
            {delivery.posts.map((post) => (
              <PostView key={post.accountId} post={post} />
            ))}
          </Flex>
        ) : null}

        {delivery.content ? (
          <Flex direction="column" alignItems="stretch" gap={1}>
            <TextButton onClick={() => setShowText((value) => !value)}>
              {showText
                ? t('delivery.hideText', 'Hide the text')
                : t('delivery.showText', 'Show the text')}
            </TextButton>
            {showText ? (
              <Box padding={2} background="neutral0" hasRadius>
                <Typography
                  variant="pi"
                  style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
                >
                  {delivery.content}
                </Typography>
                {delivery.mediaName ? (
                  <Typography variant="pi" textColor="neutral600" tag="p">
                    {t('delivery.media', 'Media: {name}', { name: delivery.mediaName })}
                  </Typography>
                ) : null}
              </Box>
            ) : null}
          </Flex>
        ) : null}
      </Flex>
    </Box>
  );
};

const PostView = ({ post }: { post: DeliveryPost }) => {
  const { t, formatDate } = useT();
  const state = postState(post, t, formatDate);
  return (
    <Flex direction="column" alignItems="flex-start" gap={1}>
      <Typography variant="omega" fontWeight="semiBold">
        {post.platform ? `${platformName(post.platform)} · ${post.account}` : post.account}
      </Typography>
      <Flex gap={2} alignItems="center" wrap="wrap">
        <Badge variant={state.variant}>{state.label}</Badge>
        {state.detail && state.variant !== 'danger' ? (
          <Typography variant="pi" textColor="neutral600">
            {state.detail}
          </Typography>
        ) : null}
      </Flex>
      {state.detail && state.variant === 'danger' ? (
        <Typography variant="pi" textColor="danger600">
          {state.detail}
        </Typography>
      ) : null}
    </Flex>
  );
};

type PostState = {
  label: string;
  variant: 'success' | 'warning' | 'danger' | 'secondary' | 'neutral' | 'primary';
  detail?: string | null;
};

/** A post's state as the editor reads it, from PostFast's status and approval status. */
const postState = (post: DeliveryPost, t: T, formatDate: (value: string) => string): PostState => {
  if (!post.postId)
    return { label: t('post.notCreated', 'Not created'), variant: 'danger', detail: post.error };
  const at = (value: string | null) => (value ? formatDate(value) : '');
  switch (post.status) {
    case 'PUBLISHED':
      return {
        label: t('post.published', 'Published'),
        variant: 'success',
        detail: at(post.publishedAt),
      };
    case 'FAILED':
      return { label: t('post.failed', 'Failed'), variant: 'danger', detail: post.lastError };
    case 'PROCESSING':
      return { label: t('post.processing', 'Publishing'), variant: 'secondary' };
    case 'DRAFT':
      return { label: t('post.draft', 'Draft'), variant: 'neutral' };
    case 'NOT_FOUND':
      return { label: t('post.notFound', 'Removed from PostFast'), variant: 'neutral' };
    default:
      break;
  }
  if (post.approvalStatus === 'REJECTED')
    return { label: t('post.rejected', 'Rejected'), variant: 'danger' };
  if (post.approvalStatus === 'NEEDS_WORK')
    return { label: t('post.needsWork', 'Needs work'), variant: 'warning' };
  if (post.approvalStatus === 'PENDING_APPROVAL' || post.approvalStatus === 'IN_PROGRESS') {
    return {
      label: t('post.pending', 'Pending approval'),
      variant: 'warning',
      detail: post.scheduledAt
        ? t('post.pendingFor', 'For {date}', { date: at(post.scheduledAt) })
        : null,
    };
  }
  return {
    label: t('post.scheduled', 'Scheduled'),
    variant: 'primary',
    detail: at(post.scheduledAt),
  };
};
