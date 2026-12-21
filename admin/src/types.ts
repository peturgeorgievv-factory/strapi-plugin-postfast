/** Shapes of the plugin's admin API answers (server/src/controllers). */
export type ApiKeyStatus = {
  saved: boolean;
  encrypted: boolean;
  readable: boolean;
  canEncrypt: boolean;
  savedAt: string | null;
};

export type ContentTypeSummary = {
  uid: string;
  displayName: string;
  kind: 'collectionType' | 'singleType';
  localized: boolean;
  enabled: boolean;
  ready: boolean;
  accounts: number;
  mode: Mode | null;
  trigger: Trigger;
};

export type Overview = { apiKey: ApiKeyStatus; contentTypes: ContentTypeSummary[] };

export type Mode = 'approval' | 'auto';
export type Trigger = 'first' | 'every';

export type AccountTarget = { id: string; pinterestBoardId?: string; gbpLocationId?: string };

export type ContentTypeConfig = {
  enabled: boolean;
  accounts: AccountTarget[];
  textTemplate: string;
  urlTemplate: string;
  mediaField: string | null;
  mode: Mode | null;
  delayMinutes: number;
  trigger: Trigger;
  locales: string[];
};

export type ContentTypeDetails = {
  contentType: {
    uid: string;
    displayName: string;
    kind: 'collectionType' | 'singleType';
    localized: boolean;
    templateFields: string[];
    mediaFields: string[];
  };
  locales: Array<{ code: string; name: string }> | null;
  config: ContentTypeConfig;
  saved: boolean;
};

export type Account = {
  id: string;
  platform: string;
  platformUsername: string | null;
  displayName: string | null;
  connectionStatus: string;
  disabledReason: string | null;
};

export type ConnectionCheck =
  { ok: true; accounts: number; connected: number } | { ok: false; error: string };

export type DeliveryPost = {
  accountId: string;
  platform: string | null;
  account: string;
  postId: string | null;
  error: string | null;
  status: string | null;
  approvalStatus: string | null;
  scheduledAt: string | null;
  publishedAt: string | null;
  lastError: string | null;
};

export type Delivery = {
  id: number;
  source: 'publish' | 'manual';
  state: 'sending' | 'sent' | 'partial' | 'failed' | 'interrupted';
  mode: Mode | null;
  content: string | null;
  url: string | null;
  mediaName: string | null;
  scheduledAt: string | null;
  error: string | null;
  createdAt: string;
  posts: DeliveryPost[];
};

export type EntryStatus = {
  configured: boolean;
  autoSend: boolean;
  mode: Mode | null;
  trigger: Trigger;
  accounts: number;
  published: boolean;
  canSend: boolean;
  statusError: string | null;
  deliveries: Delivery[];
};
