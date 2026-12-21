import type { CreatePostsBody, PostInput } from './postfast-client';

/** POST /social-posts takes 1 to 15 posts. */
export const MAX_POSTS_PER_REQUEST = 15;

export type ApprovalStatus = CreatePostsBody['approvalStatus'];

export type AccountTarget = {
  id: string;
  /** A board's `boardId`, for a Pinterest account. */
  pinterestBoardId?: string;
  /** A location's `locationId`, for a Google Business Profile account. */
  gbpLocationId?: string;
};

export type PlannedPost = {
  accountId: string;
  input: PostInput;
  controls?: Record<string, string>;
};

export type PlannedRequest = {
  accountIds: string[];
  body: CreatePostsBody;
};

/**
 * The per-post settings a platform needs. PostFast applies `controls` to every post of a
 * request, so posts with different controls go in different requests.
 */
export const controlsFor = (
  platform: string,
  target: AccountTarget,
  url: string
): Record<string, string> | undefined => {
  if (platform === 'PINTEREST' && target.pinterestBoardId) {
    return { pinterestBoardId: target.pinterestBoardId, ...(url ? { pinterestLink: url } : {}) };
  }
  if (platform === 'GOOGLE_BUSINESS_PROFILE' && target.gbpLocationId) {
    return {
      gbpLocationId: target.gbpLocationId,
      ...(url ? { gbpCallToActionType: 'LEARN_MORE', gbpCallToActionUrl: url } : {}),
    };
  }
  return undefined;
};

const controlsKey = (controls: Record<string, string> | undefined): string =>
  controls
    ? JSON.stringify(Object.entries(controls).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : '';

/** Groups posts that share their controls into requests of at most 15 posts, keeping their order. */
export const planRequests = (
  posts: PlannedPost[],
  approvalStatus: ApprovalStatus
): PlannedRequest[] => {
  const groups = new Map<string, PlannedPost[]>();
  for (const post of posts) {
    const key = controlsKey(post.controls);
    const group = groups.get(key);
    if (group) group.push(post);
    else groups.set(key, [post]);
  }

  const requests: PlannedRequest[] = [];
  for (const group of groups.values()) {
    for (let start = 0; start < group.length; start += MAX_POSTS_PER_REQUEST) {
      const chunk = group.slice(start, start + MAX_POSTS_PER_REQUEST);
      const controls = chunk[0].controls;
      requests.push({
        accountIds: chunk.map((post) => post.accountId),
        body: {
          posts: chunk.map((post) => post.input),
          status: 'SCHEDULED',
          approvalStatus,
          ...(controls ? { controls } : {}),
        },
      });
    }
  }
  return requests;
};
