# Telegram worker

Lumina Veyra supports Telegram personal accounts and bots for text messages.
Personal login needs an API ID and API hash from Telegram, a phone number, a login
code and, when configured, the account's two-step password. Bots use a bot token.
The worker only runs when the user connects an account. Credentials and personal
sessions are stored by the CLI supervisor in the operating system keychain;
they are not returned in the public connection event.

The `lumina` CLI (`cli/crates/application/src/telegram`) supervises this worker for the desktop app. From the CLI project root, run `npm ci` and `npm run build:telegram-worker`.
This bundles the pinned Telegram client into `workers/personal/telegram/dist/worker.cjs`.
Development builds run the bundle directly. For release installations,
copy it next to the executable as `telegram-worker.cjs`.
Running the worker requires Node.js 20.10 or later.

Personal conversations currently show the newest 100 messages; attachments are
shown as unsupported. Bot chats only include updates received while connected;
Telegram does not provide the bot's complete past history through this flow. Bot
polling cannot run together with a webhook and confirms updates as it receives
them, so do not connect the same bot to another update consumer simultaneously.
The app does not remove or modify an existing webhook.

Offline tests: from `desktop/`, `node --test scripts/check-telegram-adapters.mjs` and
`node scripts/check-telegram-ui.mjs`; neither connects to Telegram. A real
provider connection and a packaged desktop build still require separate validation.
