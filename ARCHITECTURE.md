---
title: Lumina Veyra Architecture
description: Runtime boundaries, configuration ownership and command flow across the desktop app and CLI.
tags: [desktop, cli, architecture]
---

# Lumina Veyra Architecture

Lumina Veyra has two independently launched products. The Rust CLI runs the
terminal and local application services. The optional React/Tauri desktop
client connects to an existing CLI service on the same machine. Tauri hosts
windows and operating-system integrations.

## Application layers

```mermaid
flowchart LR
  View[React views] --> Feature[Feature controllers]
  Feature --> Client[Desktop transport adapters]
  Client -->|Authenticated HTTP| Commands[CLI command dispatcher]
  Client -->|Native IPC| Host[Tauri host]
  Terminal[JSONL client] --> Commands
  Commands --> Domain[Domain services]
  Domain --> Storage[Local stores and keychain]
  Domain --> Providers[Provider adapters and workers]
```

`desktop/src/main.tsx` mounts React with the Redux store. `desktop/src/App.tsx`
owns screen selection and composes the inbox, AI, shopping, publishing and
editor workspaces. Feature modules own their view state and interactions.
`desktop/src/store/` provides the shared store and saga runtime. Inbox controllers adapt
platform-specific accounts, conversations and capabilities to the shared
`ChannelController` interface in `desktop/src/features/inbox/channel.ts`.
Views can therefore render a conversation using the same interface while the
selected controller implements platform-specific actions. In `desktop/src/shared/`,
`luminaCli.ts` owns the client connection and authenticated requests,
`cliBridge.ts` exposes invoke/listen to features, and `luminaEvents.ts` distributes
events to subscribers. `ipc.ts` validates the versioned native contract.

The CLI uses a command registry in `cli/apps/daemon/src/routes/commands.rs`. HTTP and JSONL
requests pass through the same envelope validation and handler selection.
Register a command with its domain handler there. The `service_command!` adapter
maps service results to a common response envelope. Keep provider payload
conversion, validation and account-scoped writes in the owning domain module.
The Tauri host owns operations that require a native window or OS integration.
Its IPC adapter uses the command contracts in `packages/contracts`.

## Independent product configuration

The [CLI configuration](cli/configs/) belongs to the CLI executable and its
workers. It defines the service base addresses, mail servers, local API routes and
backend defaults. Provider operations supply their own endpoint paths in code. Change a CLI value there and rebuild
the CLI or the affected worker. This directory contains TOML data only. The desktop has the same layout.

Secrets and per-machine values live in `configs/local.toml` of each product.
That file is git-ignored; `local.example.toml` shows its keys. Release builds
read `cli.toml` (CLI) or `desktop.toml` (desktop) in the app data folder. The
CLI's `[database] path` overrides the location of `veyra.db`; the desktop does
not open that database. Node workers receive their values from the CLI in
`LUMINA_WORKER_CONFIG`. The two products share only the root Prettier settings,
docs and the root build and start scripts.
The CLI is a Cargo workspace with binaries and transports under `cli/apps/`
and libraries under `cli/crates/`. It embeds its typed configuration through [crates/config](cli/crates/config/).

The [desktop configuration](desktop/configs/) belongs to the React app,
Tauri host and desktop-owned workers. It defines navigation destinations,
client routes, channel polling and desktop feature defaults. Frontend modules
read the immutable `appConfig` singleton. Each JavaScript runtime initializes
its own instance. Each native executable embeds its product's configuration.

A product may choose a different value for a provider URL or feature default.
For local HTTP operations that cross the process boundary, the desktop client's
method, route, parameters and payload must match the CLI server's published
protocol. Verify both ends when changing that contract.

Account preferences stay scoped to the account or conversation. Credentials
stay in the existing vault. Each host validates navigation and access at its
trust boundary independently of the configured destination.

For an inbox integration, keep the channel, account and conversation identifiers
together through selection, lookup and storage. The channel supplies message
content and confirms provider actions. Lumina owns local labels, notes and
backgrounds. AI conversation reads pass through `desktop/src/features/chat/ai-read.ts`
with account and conversation permissions. Sending requires its own permission.

## AI chat boundary

The user starts `lumina serve-http` and connects the desktop to its local
session. The service binds to `127.0.0.1`, selects an ephemeral port and
prints a session token to its terminal. The desktop receives the port and
token from the user. Requests require the bearer token and an allowed Origin.
Closing or disconnecting the client leaves the CLI process running. The CLI owns
provider/model/chat/login/key, system/resource monitoring, project/state
storage, Google/OpenAI image and video generation, and Remotion rendering. Mail, Telegram,
Messenger, Discord and cleanup also run in the CLI. The command registry routes
supported publishing commands to `cli/crates/application/src/publishing`. Native sign-in windows
and system notifications use the Tauri host.

The AI navigation item shows `AIWorkspace` inside the main window. In the
installed desktop app, the workspace can connect to the running CLI through
its authenticated loopback API.

Shopping discovery runs in the CLI independently of the selected model. Shopee
uses one persistent Playwright MCP profile. The CLI normalizes Shopee results
to product names, observed prices and same-shop HTTPS links before returning
them to the chat UI. Raw network data stays in the CLI.

TikTok and TikTok Shop each use a separate persistent profile per saved account.
The picker requires an explicit choice when multiple profiles are eligible.
Until product discovery is verified for a platform, the CLI returns a search
link and the selected account ID. Opening the link uses that account's browser
profile. The user signs in there and handles any purchase on the platform.

The CLI entry table in `cli/apps/cli/src/bootstrap.rs` selects the runtime. `lumina chat`
starts the terminal REPL with its session loop in `cli/apps/tui/src/terminal_chat.rs`.
`lumina serve` accepts JSONL on stdin and writes one response per request to
stdout. `lumina serve-http` exposes command dispatch and the event/blob routes
used by the desktop client. Domain services can therefore be exercised through
the JSONL interface independently of a desktop window.

## Mail, Telegram and cleanup boundary

`cli/crates/application/src/mail`, `cli/crates/application/src/telegram` and `cli/crates/application/src/cleanup.rs` serve the `mail_*`,
`telegram_*` and `cleanup_*` commands with the same names, argument names,
keychain services and data directory the Tauri commands used. Telegram events
arrive on the `telegram-worker` topic of `/v1/events`. The CLI owns the Telegram Node worker under
`cli/workers/personal/telegram/` and resolves its runtime assets independently.
Tauri keeps only window focus after
Google sign-in (on the `mail-google-redirect` event).

## LinkedIn boundary

LinkedIn accounts, session vault and Voyager calls live in `cli/crates/application/src/linkedin`
and are called over the loopback API (`linkedin_*`). Tauri only keeps
`linkedin_connect_browser`, the native sign-in window; it passes the cookies to
`lumina linkedin-connect` on stdin so they never reach the webview.

## Messenger and Discord boundary

`cli/crates/application/src/messenger`, `cli/crates/application/src/discord` and `cli/crates/tools/src/web_profile.rs` hold the
accounts, session vaults, personal-account browsers, Page API, webhook API and
chat cache, with the same command names, keychain entries and data directories
as before. Tauri keeps only what needs the native app: `notifications_message`
(the desktop forwards `chat-notify` events to it), `logout_messenger` for
removing a web view profile of the account manager, `open_service_profile` for
web view windows, and the in-window Messenger/Discord pages with their scripts
(`desktop/src-tauri/src/browser-scripts`). The CLI owns the Facebook Playwright
worker under `cli/workers/personal/facebook/` and its publishing configuration.
The CLI worker setup supplies its runtime dependencies.

## Local files boundary

Video export (ffmpeg), sticker PNG encoding, chat content search and app icons
live in `cli/crates/application/src/local` (icons in `cli/crates/tools/src/app_icons.rs`). Video export sends its
clips to `/v1/video-export`, the same dispatch envelope with a larger body limit.
Chat search only reads `veyra.db`; `cli/crates/application/src/messenger/chat.rs` writes the Messenger rows.

## Top-level roles

`desktop/` contains the UI, Tauri host, workers, and its domain crates under
`desktop/crates/`. `cli/` contains the standalone Lumina executable and its
independent AI/provider/keyring, system/project and media-generation backend. The two packages share this parent
Git repository but have no Cargo source dependency on each other. Root
`package.json` provides one-command pnpm entrypoints.

## Build

Build the CLI with `cargo build --locked` inside `cli/`. Run `lumina chat`
for a terminal session or `lumina serve-http` for the optional desktop
connection.
Run `pnpm run app:update` from the repository root to package the desktop client.

Detailed component and IPC decisions are documented in
[`system/architecture.md`](system/architecture.md) and
[`system/data-and-contracts.md`](system/data-and-contracts.md).
