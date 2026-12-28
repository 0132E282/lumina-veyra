# Telegram worker

Lumina Veyra supports Telegram personal accounts and bots for text messages.
Personal login needs an API ID and API hash from Telegram, a phone number, a login
code and, when configured, the account's two-step password. Bots use a bot token.
The worker only runs when the user connects an account. Credentials and personal
sessions are stored by the CLI supervisor in the operating system keychain;
they are not returned in the public connection event.

The `lumina` CLI (`cli/src/telegram`) supervises this worker for the desktop app. Run
`pnpm install` at the repository root, then `pnpm --dir desktop run build:telegram-worker`:
it bundles `teleproto` (a desktop dev dependency) into `dist/worker.cjs`, which development
builds run directly and packaged apps ship as a resource. Running Telegram also requires
Node.js 20 or later. The Node executable is not bundled with the app. Other channels do not
require starting this worker.

Personal conversations currently show the newest 100 messages; attachments are
shown as unsupported. Bot chats only include updates received while connected;
Telegram does not provide the bot's complete past history through this flow. Bot
polling cannot run together with a webhook and confirms updates as it receives
them, so do not connect the same bot to another update consumer simultaneously.
The app does not remove or modify an existing webhook.

Offline tests: from `desktop/`, `node --test scripts/check-telegram-adapters.mjs` and
`node scripts/check-telegram-ui.mjs`; neither connects to Telegram. A real
provider connection and a packaged desktop build still require separate validation.
