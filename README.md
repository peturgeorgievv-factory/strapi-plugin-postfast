<p align="center">
  <img src="https://raw.githubusercontent.com/peturgeorgievv-factory/strapi-plugin-postfast/main/assets/logo.png" width="80" height="80" alt="PostFast logo" />
</p>

# PostFast for Strapi

Publish an entry in Strapi and [PostFast](https://postfa.st) gets a post for each of your social media accounts: X, LinkedIn, Instagram, Facebook, TikTok, Threads, Pinterest, Bluesky, YouTube, Telegram and Google Business Profile.

The plugin is free and open source (MIT). It works on self-hosted Strapi 5 and on Strapi Cloud.

![The PostFast panel of a published entry](https://raw.githubusercontent.com/peturgeorgievv-factory/strapi-plugin-postfast/main/docs/screenshots/entry-panel.png)

## What it does

- **Sends on publish.** When an editor publishes an entry, PostFast gets one post per account you picked for that content type: the text from your template, the entry's image or video, scheduled a few minutes after the publish.
- **Hold for approval, or publish on its own.** Posts can wait in PostFast until someone approves them there, or go out by themselves at their scheduled time. You choose per content type.
- **First publish only, or every publish.** By default an entry is shared once, when it is first published. Updating it later sends nothing, unless you ask for every publish.
- **Shows what happened.** A "Social posts" panel in the entry's edit view lists what was sent, where, and each post's state: pending approval, scheduled, published, or failed with PostFast's own explanation. Editors with the permission can send an entry again from there.
- **Never gets in the way of a publish.** The send starts after the publish is saved. If PostFast is slow, down, or refuses the key, the entry is still published and the panel shows why nothing went out.

## Prerequisites

- **Strapi 5**, self-hosted or on Strapi Cloud, with Draft & Publish on for the content types you want to share. Tested on Strapi 5.59 and 5.67, with SQLite and PostgreSQL.
- **A PostFast account.** The plugin is free; PostFast itself has a 7-day free trial, then a paid plan. [Start at app.postfa.st](https://app.postfa.st).
- **A workspace API key.** In PostFast, open **API** in the side menu and click **Generate API Key**. Only workspace admins can create keys. The key belongs to one workspace: the plugin posts to that workspace's accounts.

## Installation

```bash
npm install strapi-plugin-postfast
# or
yarn add strapi-plugin-postfast
```

Then rebuild the admin panel and restart Strapi:

```bash
npm run build
npm run develop
```

Strapi 5 finds the plugin on its own. You don't need to add anything to `config/plugins.ts`.

### Strapi Cloud

1. Add the package to your project (`npm install strapi-plugin-postfast`) and commit `package.json` and the lockfile.
2. Push to the branch your Strapi Cloud project deploys from. With **Deploy on push** on, Strapi Cloud builds and deploys it; otherwise start a deploy from the Cloud dashboard.
3. Open your project's admin panel and follow the configuration steps below.

The plugin needs no cron job, writes no files and uses only Strapi's own database, so it runs on every Strapi Cloud plan. It reads media from your project's media library, wherever Strapi Cloud stores it.

## Configuration

Everything is set up in the admin panel. No code needed.

### 1. Connect PostFast

Go to **Settings > PostFast**, paste the API key and click **Save key**. The plugin checks it right away and shows **Connected, N accounts**.

![Settings > PostFast](https://raw.githubusercontent.com/peturgeorgievv-factory/strapi-plugin-postfast/main/docs/screenshots/settings.png)

### 2. Set up a content type

Under **Content types**, click **Set up** next to the content type to share, then pick:

| Setting                                     | What it does                                                                                                                                                                                                                                  |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Send to PostFast when an entry is published | Turns sending on for this content type.                                                                                                                                                                                                       |
| How posts go out                            | **Hold for approval in PostFast**: nothing goes out until someone approves the posts in PostFast. **Publish automatically**: the posts are approved and go out at their scheduled time. You have to pick one before sending can be turned on. |
| Minutes after publishing                    | PostFast has no instant publish, so posts are scheduled this many minutes after the entry is published (5 by default).                                                                                                                        |
| Which publishes send                        | **Only the first publish of an entry** (default) or **Every publish, including updates**.                                                                                                                                                     |
| Locales that send                           | For localized content types: the locales that send. Empty means all of them.                                                                                                                                                                  |
| Accounts                                    | The accounts that get a post. Only connected accounts can be picked; a disconnected one shows why. A Pinterest account needs a board and a Google Business Profile account a location: the plugin lists them for you.                         |
| Post text                                   | The text of the posts, with fields in braces: for example `{title}` on the first line and `{url}` below it.                                                                                                                                   |
| Public URL                                  | The address of an entry on your site, for `{url}`, for example `https://example.com/blog/{slug}`. Pinterest pins and the "Learn more" button of Google Business Profile posts link to it too.                                                 |
| Media field                                 | The field whose first image or video goes with every post.                                                                                                                                                                                    |

![Setting up a content type](https://raw.githubusercontent.com/peturgeorgievv-factory/strapi-plugin-postfast/main/docs/screenshots/content-type.png)

#### Fields in templates

- Any text field of the content type: `{title}`, `{description}`, `{slug}`. Numbers, date fields, rich text and blocks work too; rich text and blocks become plain text.
- Text fields of a single component, with a dot: `{seo.metaTitle}`.
- `{url}`: the result of the Public URL template. With no Public URL template, a field called `url` holding a web address.
- `{locale}` and `{documentId}`: the entry's locale and document id.

Private fields can't be used. In the Public URL, field values are URL-encoded, keeping slashes.

Each network decides what it accepts (length, links, how many images, whether media is required). PostFast checks every post and the panel shows its message when it refuses one; the other accounts still get theirs.

### 3. Publish

Publish an entry: the **Social posts** panel on the right of the edit view shows the send a few seconds later. The states come from PostFast each time someone opens the entry.

![Sending an entry again](https://raw.githubusercontent.com/peturgeorgievv-factory/strapi-plugin-postfast/main/docs/screenshots/send-again.png)

**Send to social again** creates new posts from the entry's published version, with the content type's settings. It works even when sending on publish is off.

## Permissions

The plugin adds three actions to **Settings > Roles**:

| Where               | Action                             | Allows                                                   |
| ------------------- | ---------------------------------- | -------------------------------------------------------- |
| Settings > PostFast | Read                               | Opening Settings > PostFast and checking the connection. |
| Settings > PostFast | Edit                               | Changing the API key and the content type settings.      |
| Plugins > PostFast  | Send entries to social media again | The **Send to social again** button.                     |

Super Admins have all three. The Social posts panel shows to anyone who can read the entry in the Content Manager, with the same conditions (for example "only entries I created").

## Security and privacy

- The API key is stored on the server, in Strapi's database. When your app has an encryption key (`admin.secrets.encryptionKey` in `config/admin.ts`, read from the `ENCRYPTION_KEY` variable in new projects), the plugin encrypts the API key with it, the way Strapi encrypts its own API tokens. Without one, the settings page tells you how to add it.
- The key is never sent back to the browser and never written to the logs. Every call to PostFast goes from your server; the browser only talks to Strapi.
- Every route of the plugin needs a signed-in admin with the matching permission.
- The plugin collects no usage data. Its requests to PostFast carry an `X-PostFast-Client: strapi-plugin-postfast/<version>` header so PostFast support can tell where a request came from. Nothing is sent anywhere else.
- The plugin has no runtime dependencies.

To report a vulnerability, see [SECURITY.md](./SECURITY.md).

## How it works

- A [Document Service middleware](https://docs.strapi.io/cms/api/document-service/middlewares) sees every publish, including publishes from the REST and GraphQL APIs and bulk publishing. For content types that send, it queues the send to start once the publish is saved.
- The send reads the entry's published version, renders the text, uploads the media to PostFast (a signed upload URL, then the file), and creates the posts with one `POST /social-posts` per 15 posts.
- Each send is recorded in the `postfast_deliveries` table with a unique key per publish, so a publish is never sent twice, even with several Strapi servers. "First publish only" checks whether the entry had a published version before.
- If PostFast refuses one post of a request, the others are sent one by one, so one account's problem doesn't stop the rest.
- After a `429`, the plugin waits out PostFast's `Retry-After` before calling that endpoint again.

## Advanced configuration

There is one option in `config/plugins.ts`, for testing against a mock server:

```ts
export default ({ env }) => ({
  postfast: {
    config: {
      apiUrl: env('POSTFAST_API_URL', 'https://api.postfa.st'),
    },
  },
});
```

## Development

```bash
git clone https://github.com/peturgeorgievv-factory/strapi-plugin-postfast.git
cd strapi-plugin-postfast
npm install
npm run build      # build with @strapi/sdk-plugin
npm run verify     # check the package before publishing
npm test           # unit tests and a publish flow against a mocked PostFast API
npm run typecheck
```

To try it in a Strapi app, run `npm run watch:link` here (it needs [yalc](https://github.com/wclr/yalc)), then `npx yalc add --link strapi-plugin-postfast && npm install` in the app.

## Reporting issues

Open an issue on [GitHub](https://github.com/peturgeorgievv-factory/strapi-plugin-postfast/issues) with your Strapi version, the plugin version and what happened. For problems with your PostFast account or posts, write to [support@postfa.st](mailto:support@postfa.st).

## License

[MIT](./LICENSE)
