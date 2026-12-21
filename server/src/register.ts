import type { Core } from '@strapi/strapi';

import { createPublishMiddleware } from './document-middleware';
import { createAfterCommit } from './lib/after-commit';

const register = ({ strapi }: { strapi: Core.Strapi }) => {
  // Created here, at startup, so the sends it starts run outside any request's context.
  const afterCommit = createAfterCommit({
    transaction: (callback) => strapi.db.transaction(callback as never),
  });
  strapi.documents.use(createPublishMiddleware(strapi, afterCommit) as never);
};

export default register;
