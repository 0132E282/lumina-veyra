# Zalo personal connector — experimental prototype

Status: unverified prototype. The desktop development build starts a local Node worker through
Rust and exchanges messages over stdio. QR, messaging and listener behavior have not been
tested with an account; release packaging is not implemented.

Gates before enabling or claiming support (all unmet):

1. Dependency/license/support review of the chosen approach, recorded in this folder.
2. A test account explicitly permitted for this spike, with a separate profile/session store per account.
3. Verified capabilities (auth, read, send, history coverage, reconnect, expiry/logout) on that account.

If a gate fails, the requirement stays pending and the UI presents the connection as experimental;
official/business APIs are never presented as a substitute for the personal connector.
Acceptance evidence goes to tests/native/zalo-acceptance.md (all rows currently Not Run).

## Preliminary dependency and desktop assessment

- The reference project's `plugins/zalo-personal-bridge/package.json` declares Node >=18
  and `zca-js` ^2.0.0. Its bridge uses an Express listener on `0.0.0.0` and forwards
  events to a Laravel webhook. It is not a drop-in desktop worker and its package is
  marked private; permission to copy its source has not been established.
- The [zca-js package](https://www.npmjs.com/package/zca-js) describes itself as an
  unofficial Zalo Web API, warns of account lock or ban, and declares an MIT license.
  Its [repository manifest](https://github.com/RFS-ADRENO/zca-js/blob/main/package.json)
  lists Node >=18. The package's license is not evidence of rights to the separate
  reference bridge. A pinned version, transitive license/security review and an
  assessment of maintenance and provider terms remain necessary.
- The current Tauri bundle configuration includes no Node runtime or connector
  sidecar. A desktop distribution needs an explicit cross-platform runtime/bundling
  choice, lifecycle management, a scoped Rust-to-worker protocol and account-isolated
  secret storage. The reference HTTP server's network exposure and webhook model do
  not satisfy the existing local IPC and isolation design as-is.
- No account, provider capability, runtime packaging or native behavior was tested
  in this assessment. The verification gates above remain unmet.

## Running the prototype in development

From the CLI directory, run `npm ci`, `npm ci --prefix workers/personal/zalo`,
and `npm run build:zalo-worker`. Start the debug CLI with `cargo run -- serve-http`.
Node.js must be on its PATH. The build creates `dist/adapter.js` from
`src/adapter.ts`. Release binaries report that the prototype is unavailable.

The prototype caches collected conversations and text messages in the application's
local SQLite store, scoped by the provider account ID; it never stores session cookies
or tokens in SQLite. Successful QR credentials are stored in the OS credential vault
when available, scoped to the authenticated account, and a restore is attempted on startup.
The account returned by the provider must match the stored identity; failures require
network recovery or a new QR login. On explicit disconnect, the app attempts to remove
the locally stored Zalo sessions and always attempts to stop the worker. This does not
revoke the provider-side session. Vault and native restart behavior are not yet verified
against a real account or on both desktop platforms.
At inbox startup it opens an existing current-version store read-only
and shows the most recently used account as potentially stale and incomplete. On explicit
connection, the existing store migration/backup flow may upgrade the local database before
enabling writes. An unverified cached conversation is not authorized for sending.
Migration 3 adds `account_profiles`, linked to the account and provider user ID. It
stores only the returned display name, Zalo name and profile status text after the
provider profile ID matches the authenticated account. The avatar is not stored in
SQLite or as an avatar URL; it is fetched through the existing restricted native image
boundary while connected and falls back to an initial when unavailable. Migration is
drafted in code and has not been run against a real database during development.
The store and backups live in the app data directory under `zalo-private`. On Unix the
private directory and backup directory are restricted to 0700 and the database to 0600;
the directory also restricts access to SQLite WAL/SHM files. On Windows the directory
inherits its parent ACL; an explicit Windows ACL has not been implemented or verified.

After connection it requests up to 500
group memberships and fetches names in batches of 50. Selecting a group paginates its
available cloud history in batches of up to 50, stopping when the provider reports no
older messages or when the cursor fails to advance. At connection and on manual refresh
the listener requests recent direct and group messages; repeated cursors and timeouts
can leave that pass partial.

The phone sync action asks the active account's phone for all history exposed by the
provider, for direct and group conversations. The user may need to approve on the phone.
Only messages with stable numeric global or client IDs are imported into that account's
SQLite cache. Existing rows are preserved and duplicates are skipped. Provider partition
errors, unresolved direct identities, or messages no longer available on the phone can
leave the imported history partial.
Recognized media are shown as labels. The phone transfer can include other conversations,
which are discarded by the worker. No provider module is redistributed. The worker verifies
the downloaded WebAssembly with a pinned SHA-256 digest before loading it. The postinstall
script adds the missing wasm-bindgen error constructor to zca-js 2.4.0. If the module changes,
verify compatibility before updating the pin. The end-to-end phone flow still requires a live test.

Sending one PNG, JPG, PDF or UTF-8 TXT up to
1 MB is an unverified prototype; the UI passes file bytes, never a local path, and the
native boundary validates the conversation, size, name and permitted file signatures.
Only sends acknowledged in the current session appear in the shared-file list. Live stickers use the message image or Zalo sticker catalogue. The native layer validates
the CDN URL and downloads the preview through the existing attachment pipeline.
Missing media retains a text placeholder. Live self-authored messages are requested
from the provider, subject to its listener behavior. Outgoing messages without a reliable provider message ID
are not cached until observed again from the provider. It does not support simultaneous
accounts or implement provider logout. Sending errors can mean an unknown remote result and must
not be retried without checking Zalo. It is not an accepted or verified integration.

Migration v4 records Zalo personal integration metadata linked to the account; it stores no credentials and does not imply a live connection. Read-only cache access supports schema v2 onward without migration; upgrades occur on the existing write path.
Migration v6 separates login metadata into `social_accounts` linked to integration
configuration. Contact `profiles` are unique per source social account and provider
contact ID; only identities observed in synchronized inbound messages are recorded.
Credentials remain in the operating system vault. Existing v5 contact links are
migrated transactionally, with an integrity guard that aborts rather than drops data.

A cached direct conversation is not send-enabled merely because it was saved. When
selected while connected, the app checks the thread belongs to the active source account
and asks the provider for a uniquely matching user profile and rejects explicit invalid or
blocked flags when supplied. A failed or
incomplete response keeps sending disabled and allows retry. This is identity checking,
not a guarantee that the provider will accept a later send; it has not been verified
against a live account.
