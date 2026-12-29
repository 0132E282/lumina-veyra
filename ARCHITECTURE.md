# Lumina Veyra Architecture

Lumina Veyra is a local desktop application built with React, Tauri, and Rust.
Tauri owns the native window and operating-system integrations. Existing inbox,
publishing, media, and editor features continue to use their current Tauri
command paths.

## AI chat boundary

Desktop AI chat starts the bundled `lumina serve-http` process through Tauri's
scoped shell capability, then uses versioned JSON over HTTP bound only to
`127.0.0.1`. The CLI selects an ephemeral port and random per-process bearer
token and returns them only through the private child stdout bootstrap. Every
API request requires that token and an allowlisted webview Origin. The CLI owns
provider/model/chat/login/key, system/resource monitoring, project/state
storage, Google/OpenAI image and video generation, and Remotion rendering. Mail, Telegram,
Messenger, Discord and cleanup also run in the CLI (see below). Other connector,
publishing command families are
still being migrated from Tauri and are not yet on this API.

The AI navigation item shows `AIWorkspace` inside the main window, in the Tauri
app and in browser mode alike. It connects to the bundled CLI's authenticated
loopback HTTP API.

Shopping discovery is app-managed through the CLI, independent of the selected
model. The Playwright MCP client uses a separate persistent browser profile for
each supported shop; sign-in stays in that profile. Network response bodies are
normalized in the CLI and only product name, observed price and same-shop HTTPS
links reach the chat UI. Raw headers, cookies and response bodies are not sent
to the model or returned to the webview.

`lumina chat` is Lumina Veyra's branded terminal REPL. `lumina serve-http` is
the authenticated loopback service used by the migrated desktop command families.
`lumina serve` remains available for JSONL compatibility during migration.

## Mail, Telegram and cleanup boundary

`cli/src/mail`, `cli/src/telegram` and `cli/src/cleanup.rs` serve the `mail_*`,
`telegram_*` and `cleanup_*` commands with the same names, argument names,
keychain services and data directory the Tauri commands used. Telegram events
arrive on the `telegram-worker` topic of `/v1/events`. The Telegram Node worker
(`cli/workers/personal/telegram`) is still shipped as a Tauri resource, which the
CLI finds relative to its own executable. Tauri keeps only window focus after
Google sign-in (on the `mail-google-redirect` event).

## LinkedIn boundary

LinkedIn accounts, session vault and Voyager calls live in `cli/src/linkedin`
and are called over the loopback API (`linkedin_*`). Tauri only keeps
`linkedin_connect_browser`, the native sign-in window; it passes the cookies to
`lumina linkedin-connect` on stdin so they never reach the webview.

## Messenger and Discord boundary

`cli/src/messenger`, `cli/src/discord` and `cli/src/web_profile.rs` hold the
accounts, session vaults, personal-account browsers, Page API, webhook API and
chat cache, with the same command names, keychain entries and data directories
as before. Tauri keeps only what needs the native app: `notifications_message`
(the desktop forwards `chat-notify` events to it), `logout_messenger` for
removing a web view profile of the account manager, `open_service_profile` for
web view windows, and the `lumina-browser` binary with its page scripts
(`desktop/src-tauri/src/browser-scripts`). The Facebook Playwright worker stays a
desktop-bundled resource that the CLI locates.

## Local files boundary

Video export (ffmpeg), sticker PNG encoding, chat content search and app icons
live in `cli/src/local` (icons in `cli/src/app_icons.rs`). Video export sends its
clips to `/v1/video-export`, the same dispatch envelope with a larger body limit.
Chat search only reads `veyra.db`; `cli/src/messenger/chat.rs` writes the Messenger rows.

## Top-level roles

`desktop/` contains the UI, Tauri host, workers, and its domain crates under
`desktop/crates/`. `cli/` contains the standalone Lumina executable and its
independent AI/provider/keyring, system/project and media-generation backend. The two packages share this parent
Git repository but have no Cargo source dependency on each other. Root
`package.json` provides one-command pnpm entrypoints.

## Build

Run `pnpm run app:update` to build the current platform's CLI sidecar and package
the desktop app together. Run `pnpm cli serve-http` to start the service
manually; it prints a one-time port/token bootstrap record to stdout. `pnpm
update` keeps pnpm's standard dependency-update meaning.

Detailed component and IPC decisions are documented in
[`system/architecture.md`](system/architecture.md) and
[`system/data-and-contracts.md`](system/data-and-contracts.md).
