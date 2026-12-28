# Lumina Veyra CLI

`src/main.rs` contains the standalone Lumina terminal REPL, authenticated
loopback HTTP service, and backward-compatible JSONL sidecar. This Cargo
package owns AI/provider/keyring/MCP, system/resource, project/state storage,
Google/OpenAI image/video generation, and Remotion rendering services. It has no source
dependency on the desktop package. Both packages live in the same parent Git
repository but build from their own source trees.

Run `pnpm cli chat` for the branded terminal chat. `pnpm build:cli` builds the
development sidecar and `pnpm build:cli:release` builds its release binary for
the desktop package. Run `pnpm cli serve-http` to start a local service by hand;
it binds to `127.0.0.1` on an ephemeral port and prints its one-time token only
to stdout for the parent process to capture.

Mail (`src/mail`, `mail_*`), Telegram (`src/telegram`, `telegram_*`, worker in
`workers/personal/telegram`) and disk cleanup (`src/cleanup.rs`, `cleanup_*`) are
served here as well. They use the desktop app's keychain entries and data
directory.

Messenger and Discord (`src/social.rs`, `src/messenger`, `src/discord`) serve the
`messenger_*`, `discord_*`, `open_*_personal`, `facebook_publish_page` and
`events_publish` commands, the local Messenger webhook API, and the Lumina browser
profiles (`src/web_profile.rs`; the browser itself is the desktop package's
`lumina-browser` binary). Events arrive on `/v1/events`. Incoming messages are
published on `chat-notify` and shown by the desktop; `social_notify_settings`
passes the muted chats and group scopes, `social_restore` restarts signed-in
accounts.

LinkedIn (`src/linkedin`) serves the `linkedin_*` commands. `lumina
linkedin-connect` is run by the desktop sign-in window only: it reads one JSON
line of session cookies on stdin and prints the connected account.

Page comments (`src/comments`, `facebook_comments_*` / `facebook_comment_*`) list posts and comments of a connected
Page and reply, hide, like or delete through the Graph API with the Page token saved by Messenger. The token needs
`pages_read_engagement`, `pages_read_user_content` and `pages_manage_engagement`. "Handled" marks are Lumina-only and
stored per Page in `facebook-comment-marks.json` in the data directory.

`src/prompts/` holds the wording of every prompt the desktop sends to a model; the
desktop passes only a task kind and data to `ai_prompt_build`. Browser mode has no
CLI and uses the mirror in `desktop/src/prompts/browser.ts` (and `tone.ts`); both
are checked against `fixtures/ai-prompts.json`, so change them together.

App sign-in (`src/identity.rs`, `identity_*`) is "Sign in with Google" for the desktop app. It requests only
`openid email profile`, keeps no Google token, and stores the profile under the `lumina-veyra-app-identity` keychain
service (photo in the data directory). It needs `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in the environment; the
desktop app also reads them from a `.env` file in its working directory or up to two levels above, which a packaged app
launched from Finder or the Start menu does not have. The gate is enforced by the desktop UI only.

`src/local` serves video export (`video_export_*`, `reveal_export`, needs ffmpeg
on the machine), `sticker_png`, `chat_search` (read-only over the desktop's
`veyra.db`) and `app_icon`. `POST /v1/video-export` accepts only
`video_export_start`, with a body limit large enough for the clips.

Posting (`src/publishing`, `publishing_*`) takes one job with several destinations, records a result per destination in
`publishing/jobs.json` (app data folder, owner-only) and announces changes on the `publishing-update` topic. Pages go
through the Graph API (text, photos, one video; Facebook holds their schedule). Personal-session posts are text only and
their schedule is held by this service: it fires only while the service runs, and a time that passed is marked missed,
never sent later without the user. Ambiguous outcomes are never retried. Staged media lives in the `publishing-media`
blob folder until it has been sent.
