/** The parts of Strapi's Koa context the controllers use. */
export type Ctx = {
  params: Record<string, string>;
  query: Record<string, unknown>;
  request: { body?: unknown };
  state: { user?: { id?: number }; userAbility?: unknown };
  status: number;
  body: unknown;
  badRequest: (message?: string, details?: unknown) => void;
  forbidden: (message?: string, details?: unknown) => void;
  notFound: (message?: string, details?: unknown) => void;
  conflict?: (message?: string, details?: unknown) => void;
};

/** An error answer in Strapi's shape, for statuses the context has no helper for. */
export const sendError = (
  ctx: Ctx,
  status: number,
  name: string,
  message: string,
  details: unknown = {}
) => {
  ctx.status = status;
  ctx.body = { data: null, error: { status, name, message, details } };
};

/** PostFast failures answer 502: a 401 or 403 would look like the admin's own session failing. */
export const sendUpstreamError = (ctx: Ctx, message: string) =>
  sendError(ctx, 502, 'PostFastError', message);
