# Security policy

## Reporting a vulnerability

Please don't open a public issue for a security problem. Report it privately, either through
[GitHub's private vulnerability reporting](https://github.com/peturgeorgievv-factory/strapi-plugin-postfast/security/advisories/new)
or by email to [support@postfa.st](mailto:support@postfa.st), with the steps to reproduce it and
the versions of the plugin and Strapi you use.

We answer within a few working days and publish a fixed version as soon as it is ready.

## Supported versions

Only the latest release gets fixes.

## What the plugin does with your data

- The PostFast API key is stored in Strapi's database, encrypted with Strapi's encryption key
  (`admin.secrets.encryptionKey`) when the app has one. It is never sent to the browser and never
  logged.
- The plugin calls only the PostFast API (`https://api.postfa.st`) and PostFast's upload storage,
  from the server. It sends PostFast the post text, the URL and the media file of the entries it
  shares, nothing else.
- All admin routes require a signed-in admin with the plugin's permissions.
