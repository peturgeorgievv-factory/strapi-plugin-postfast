# CLAUDE.md

Public Strapi 5 plugin (npm `strapi-plugin-postfast`, Strapi plugin id `postfast`, display name
"PostFast"): when an editor publishes an entry, its posts go to their social accounts through the
PostFast REST API (`pf-api-key`).

## Constellation

- The public contract is https://postfa.st/docs.md.
- Calls used: `GET /social-media/my-social-accounts`, `GET /social-media/:id/pinterest-boards`,
  `GET /social-media/:id/gbp-locations`, `POST /file/get-signed-upload-urls` + PUT to the signed
  URL, `POST /social-posts`, `GET /social-posts?ids=`. When the backend changes one of these
  (fields, errors, limits), update `server/src/lib/postfast-client.ts` and its tests.

## Rules

- Network rules stay in PostFast (media required, character limits, boards, X links). The plugin
  sends what the editor configured and shows PostFast's own error text. The only PostFast limits
  copied here are the upload sizes (10 MB images, 250 MB videos), to avoid downloading files
  PostFast would refuse.
- A publish never waits for PostFast and never fails because of it: the Document Service
  middleware (`server/src/document-middleware.ts`) queues the send with `onCommit`
  (`server/src/lib/after-commit.ts`), because the Content Manager publishes inside its own
  transaction. Everything that can fail is recorded in a delivery, never thrown into the publish.
- No double posts: each send claims a key in `postfast_deliveries` (unique index
  `postfast_deliveries_claim_key_unique`). First publish only = no published version before this
  publish and no earlier delivery. Every publish = one claim per published row (`id:publishedAt`).
  Manual = one claim per client request id.
- The API key never leaves the server: not in a response, not in a log, not in an error. It is
  encrypted with Strapi's `admin::encryption` service when `admin.secrets.encryptionKey` is set.
  No browser call goes to PostFast.
- Every admin route needs `admin::isAuthenticatedAdmin` and, except the entry panel's read, the
  matching `plugin::postfast.*` action. The entry routes also run the Content Manager permission
  checker on the entry (conditions such as "is creator").
- PostFast failures answer 502 to the admin, never 401/403 (the admin would read those as its own
  session failing).
- Strapi 5 gives every content type a hidden `locale` attribute: a type is localized only when
  `pluginOptions.i18n.localized` is true.
- Only APIs that exist since Strapi 5.0 (peer range `^5.0.0`); anything newer is feature-detected.
  The admin uses Design System v2 and `@strapi/strapi/admin` exports only.
- Admin text: `admin/src/translations/en.json` is generated from the default messages in the code;
  keep them in step when you change a message.
- No runtime dependencies. `npm audit --omit=dev` must stay clean.

## Commands

- `npm test`: unit tests and a publish flow against a mocked PostFast API (Jest).
- `npm run typecheck`, `npm run build`, `npm run verify` (`@strapi/sdk-plugin`), `npm run format`.
- To try it in a Strapi app: `npm pack`, then `npm install <tgz>` in the app, or
  `npm run watch:link` with yalc. `node scripts/mock-postfast.mjs` stands in for PostFast (bad
  key, 429, 500 and post states on demand); `config/plugins.ts` `postfast.config.apiUrl` points
  the app at it.
- Testing an older Strapi: a fresh `create-strapi@5.x` install today resolves Strapi's own
  `@strapi/admin` peer ranges to the latest version and the admin build breaks, with or without
  this plugin. Pin the app's `@strapi/*` packages with npm `overrides` to the version under test,
  as a real project's lockfile does.

## Release

1. Update `CHANGELOG.md` and the version in `package.json`, commit.
2. `git tag vX.Y.Z && git push origin main vX.Y.Z`. `release.yml` installs, checks and packs the
   package in one job, stages the tarball on npm from a second job that runs no dependency code
   (trusted publishing, OIDC, with provenance), then creates the GitHub Release.
3. Approve the staged version on npmjs.com (Staged Packages, with 2FA). It is not public before
   that.

npm's Trusted Publisher for the package (owner `peturgeorgievv-factory`, repository
`strapi-plugin-postfast`, workflow `release.yml`) allows stage publish only, and the package
requires 2FA and disallows tokens that bypass it: no version goes live without a maintainer's 2FA.

Never commit with AI attribution or `Co-Authored-By` trailers.
