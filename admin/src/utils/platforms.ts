/** How PostFast's platform values read in the admin. */
const NAMES: Record<string, string> = {
  X: 'X',
  INSTAGRAM: 'Instagram',
  FACEBOOK: 'Facebook',
  TIKTOK: 'TikTok',
  LINKEDIN: 'LinkedIn',
  YOUTUBE: 'YouTube',
  THREADS: 'Threads',
  PINTEREST: 'Pinterest',
  BLUESKY: 'Bluesky',
  TELEGRAM: 'Telegram',
  GOOGLE_BUSINESS_PROFILE: 'Google Business Profile',
};

export const platformName = (platform: string | null | undefined): string =>
  platform
    ? (NAMES[platform] ?? platform.charAt(0) + platform.slice(1).toLowerCase().replace(/_/g, ' '))
    : '';

export const accountName = (account: {
  platformUsername: string | null;
  displayName: string | null;
  platform: string;
}) =>
  account.displayName ||
  (account.platformUsername
    ? `@${account.platformUsername.replace(/^@/, '')}`
    : platformName(account.platform));
