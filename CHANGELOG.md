# Changelog

## 1.0.1

- No change to the plugin since 1.0.0.

## 1.0.0

First release, for Strapi 5.

- Settings > PostFast: save a workspace API key (encrypted with Strapi's encryption key when the app has one) and check the connection.
- Per content type: the accounts, the post text and public URL templates, the media field, held for approval or published automatically, the minutes after publishing, first publish only or every publish, and the locales that send.
- Publishing an entry creates its posts in PostFast after the publish is saved. A PostFast problem never stops or fails the publish, and a publish is never sent twice.
- A "Social posts" panel in the edit view with each post's state, and "Send to social again" behind its own permission.
- Pinterest boards and Google Business Profile locations to pick from.
