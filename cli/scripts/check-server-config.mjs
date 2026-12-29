import assert from 'node:assert/strict';
import test from 'node:test';

// Same shape as `lumina_config::worker_config`; the workers read it when they are loaded.
process.env.LUMINA_WORKER_CONFIG = JSON.stringify({
  facebookHome: 'https://www.facebook.com/',
  facebookComposer: 'https://www.facebook.com/post/create',
  facebookPostUtf16: 63206,
  telegramBotApi: 'https://api.telegram.org/bot',
});
const { default: facebook } = await import('../workers/personal/facebook/config.cjs');
const { TelegramBot } = await import('../workers/personal/telegram/bot.mjs');

test('Facebook worker uses the addresses the CLI passes in', () => {
  assert.equal(facebook.home, 'https://www.facebook.com/');
  assert.equal(facebook.composer, 'https://www.facebook.com/post/create');
});

test('Telegram bot requests getMe using the bot API path', async () => {
  const bot = new TelegramBot(async (url, request) => {
    assert.equal(url, 'https://api.telegram.org/bot12:synthetic_token_for_test/getMe');
    assert.equal(request.method, 'POST');
    return { ok: true, json: async () => ({ ok: true, result: { id: 12, is_bot: true } }) };
  });
  const account = await bot.connect('12:synthetic_token_for_test');
  assert.equal(account.account, '12');
});
